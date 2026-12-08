// Pumasi: your app works as one worker on someone else's team, with your own keys, and hands back
// only the result. Tasks and results are sealed for one device: the relay cannot read them, and on
// the helper's machine they stay in the main process (never sent to the window).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { tr } = require("./i18n.cjs");
const { redact } = require("./redact.cjs");
// What is the same in a browser (the rules, the request, the review, the asking loop) lives in
// pumasi-core.cjs. This file adds what needs node:crypto and the file system.
const core = require("./pumasi-core.cjs");
const { DEFAULT_SERVER, MAX_REQUEST, DONATABLE, donatedEnv, autoOnce, privateReason, leakReason, prepare, screen, review } = core;

const SPKI_X25519 = Buffer.from("302a300506032b656e032100", "hex");
// The GitHub OAuth app people sign in through. A client id is public; this flow has no secret.
const GITHUB_CLIENT_ID = "Ov23liimwA6vExJmHR1V";

// ---------- sealing ----------

const rawPublic = (keyObject) =>
  keyObject.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
const publicFromRaw = (raw) =>
  crypto.createPublicKey({
    key: Buffer.concat([SPKI_X25519, Buffer.from(raw, "base64url")]),
    format: "der",
    type: "spki",
  });

/** A one-time X25519 key pair: {privateKey, publicRaw}. Lives in memory only. */
function boxKeys() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("x25519");
  return { privateKey, publicRaw: rawPublic(publicKey) };
}

function derive(shared, epkRaw, recipientRaw, label) {
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      shared,
      Buffer.concat([Buffer.from(epkRaw, "base64url"), Buffer.from(recipientRaw, "base64url")]),
      `pumasi-v1|${label}`,
      32,
    ),
  );
}

/** Encrypt text so only the holder of recipientRaw's private key can read it. label binds it to one slot and direction. */
function seal(text, recipientRaw, label) {
  const eph = crypto.generateKeyPairSync("x25519");
  const epk = rawPublic(eph.publicKey);
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: publicFromRaw(recipientRaw) });
  const key = derive(shared, epk, recipientRaw, label);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(label));
  const ct = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
  return {
    epk,
    iv: iv.toString("base64url"),
    ct: ct.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
  };
}

function open(sealed, keys, label) {
  const shared = crypto.diffieHellman({ privateKey: keys.privateKey, publicKey: publicFromRaw(sealed.epk) });
  const key = derive(shared, sealed.epk, keys.publicRaw, label);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64url"));
  decipher.setAAD(Buffer.from(label));
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(sealed.ct, "base64url")), decipher.final()]).toString("utf8");
}

// ---------- device identity and settings ----------

/**
 * The device's signing key (Ed25519), encrypted with the OS keychain. Its public half is the
 * anonymous id the relay knows. Refuses to store it in plain text.
 */
function loadIdentity(file, safeStorage) {
  if (!safeStorage.isEncryptionAvailable())
    throw new Error(tr("이 기기에서는 운영체제 암호화를 쓸 수 없어 푸마시를 켤 수 없습니다."));
  if (fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    const der = Buffer.from(safeStorage.decryptString(Buffer.from(saved.key, "base64")), "base64");
    const privateKey = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
    return { privateKey, id: saved.id };
  }
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const id = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
  const der = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ id, key: safeStorage.encryptString(der).toString("base64") }), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { privateKey, id };
}

// auto: take other users' requests without being asked, while the app is open.
// notify: show other users' requests as they arrive, for the user to accept or let pass.
const DEFAULTS = { server: DEFAULT_SERVER, joined: false, account: "", auto: false, notify: true, donate: {}, dailyCap: 50000, day: "", usedToday: 0 };

function createSettings(file, now = () => Date.now()) {
  const read = () => {
    try {
      return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, "utf8")) };
    } catch {
      return { ...DEFAULTS };
    }
  };
  const write = (s) => {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
    fs.renameSync(tmp, file);
    return s;
  };
  const today = () => new Date(now()).toISOString().slice(0, 10);
  return {
    get() {
      const s = read();
      if (s.day !== today()) Object.assign(s, { day: today(), usedToday: 0 });
      return s;
    },
    update(patch) {
      const s = this.get();
      if ("server" in patch) {
        const url = new URL(String(patch.server));
        const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
        if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
          throw new Error(tr("푸마시 서버 주소는 https여야 합니다."));
        if (url.origin !== new URL(s.server).origin) s.joined = false;
        s.server = url.origin;
      }
      if ("donate" in patch)
        s.donate = Object.fromEntries(Object.keys(DONATABLE).map((h) => [h, patch.donate?.[h] === true]));
      if ("dailyCap" in patch) {
        const cap = Math.floor(Number(patch.dailyCap));
        if (!Number.isFinite(cap) || cap < 0 || cap > 10_000_000) throw new Error(tr("하루 한도가 올바르지 않습니다."));
        s.dailyCap = cap;
      }
      if ("joined" in patch) s.joined = patch.joined === true;
      if ("auto" in patch) s.auto = patch.auto === true;
      if ("account" in patch) s.account = String(patch.account ?? "").slice(0, 60);
      if ("notify" in patch) s.notify = patch.notify === true;
      return write(s);
    },
    addUsed(tokens) {
      const s = this.get();
      s.usedToday += tokens;
      return write(s);
    },
  };
}


// ---------- relay client and asking, with node:crypto ----------

const createClient = ({ identity, ...rest }) =>
  core.createClient({
    ...rest,
    identity: {
      id: identity.id,
      sign: (message) => crypto.sign(null, Buffer.from(message), identity.privateKey).toString("base64url"),
    },
    digest: (text) => crypto.createHash("sha256").update(text).digest("hex"),
  });

const ask = (text, options) => core.ask(text, { box: { boxKeys, seal, open }, ...options });

// ---------- helping ----------

// The helping itself is in pumasi-core.cjs (the web version helps the same way); here it gets
// node:crypto for the sealing.
const help = (slotId, options) => core.help(slotId, { box: { boxKeys, seal, open }, ...options });

// ---------- signing in with GitHub ----------

/**
 * GitHub's device flow: the user types a short code on github.com, and this waits for the token.
 * The token asks for no permissions, so it can only read what is already public about the
 * account. It is handed to the relay once and never stored. onCode gets {userCode, uri}.
 */
async function githubToken({ fetchImpl = fetch, onCode, sleep, now = () => Date.now(), signal, clientId = GITHUB_CLIENT_ID }) {
  const post = async (url, fields) => {
    let res;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields).toString(),
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new Error(tr("GitHub에 연결하지 못했습니다. 잠시 뒤 다시 해 보세요."));
    }
    return res.json().catch(() => ({}));
  };
  const start = await post("https://github.com/login/device/code", { client_id: clientId });
  if (!start.device_code || !start.user_code) throw new Error(tr("GitHub에 연결하지 못했습니다. 잠시 뒤 다시 해 보세요."));
  onCode({ userCode: String(start.user_code), uri: "https://github.com/login/device" });
  let wait = Math.max(5, Number(start.interval) || 5) * 1000;
  const until = now() + Math.min(900, Number(start.expires_in) || 900) * 1000;
  while (now() < until && !signal?.aborted) {
    await sleep(wait);
    if (signal?.aborted) break;
    const r = await post("https://github.com/login/oauth/access_token", {
      client_id: clientId,
      device_code: start.device_code,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
    if (typeof r.access_token === "string" && r.access_token) return r.access_token;
    if (r.error === "slow_down") wait += 5000;
    else if (r.error === "access_denied") throw new Error(tr("GitHub에서 로그인을 취소했습니다."));
    else if (r.error && r.error !== "authorization_pending") break;
  }
  if (signal?.aborted) throw Object.assign(new Error(tr("로그인을 그만두었습니다.")), { stopped: true });
  throw new Error(tr("시간 안에 코드가 입력되지 않았습니다. 다시 로그인해 보세요."));
}


// ---------- posting: the remote worker for team mode ----------

/**
 * Post tasks, seal each one for whoever claims it, and collect the results.
 * Returns Map(taskIndex -> [text, ...]) with every result that arrived before the deadline.
 */
async function runRemote(prompts, { api, copies = 2, onProgress = () => {}, sleep, now = () => Date.now(), waitMs = 300_000, signal }) {
  for (const p of prompts) {
    const why = privateReason(p);
    if (why) throw new Error(tr("작업에 {what}이(가) 있어 Pitch in에 올리지 않았습니다. 지우고 다시 하세요.", { what: why }));
  }
  const keys = boxKeys();
  const job = await api("POST", "/v1/jobs", { copies, tasks: prompts.map((p) => Math.max(1, p.length)), jobKey: keys.publicRaw });
  const results = new Map(prompts.map((_, i) => [i, []]));
  const sent = new Set();
  const got = new Set();
  const total = prompts.length * copies;
  const deadline = now() + waitMs;
  try {
    while (now() < deadline && got.size < total && !signal?.aborted) {
      const { slots } = await api("GET", `/v1/jobs/${job.jobId}`);
      for (const s of slots) {
        if (s.state === "claimed" && !sent.has(`${s.slotId}|${s.helperKey}`)) {
          await api("POST", `/v1/slots/${s.slotId}/task`, { sealed: seal(prompts[s.task], s.helperKey, `${s.slotId}|task`) });
          sent.add(`${s.slotId}|${s.helperKey}`);
        }
        if (s.state === "done" && !got.has(s.slotId)) {
          const r = await api("GET", `/v1/slots/${s.slotId}/result`);
          got.add(s.slotId);
          try {
            results.get(s.task).push(open(r.sealed, keys, `${s.slotId}|result`));
          } catch {
            // A result that does not open is dropped, like a wrong answer.
          }
        }
      }
      onProgress({
        stage: "pumasi",
        open: slots.filter((s) => s.state === "open").length,
        working: slots.filter((s) => s.state === "claimed" || s.state === "sent").length,
        done: got.size,
        total,
      });
      // Enough when every task has at least one result and nobody is still working.
      const busy = slots.some((s) => s.state === "claimed" || s.state === "sent");
      if ([...results.values()].every((r) => r.length) && !busy) break;
      await sleep(1500);
    }
  } finally {
    await api("DELETE", `/v1/jobs/${job.jobId}`).catch(() => {});
  }
  return results;
}

module.exports = {
  DONATABLE,
  DEFAULT_SERVER,
  seal,
  open,
  boxKeys,
  loadIdentity,
  createSettings,
  createClient,
  privateReason,
  leakReason,
  prepare,
  screen,
  review,
  MAX_REQUEST,
  GITHUB_CLIENT_ID,
  githubToken,
  donatedEnv,
  help,
  autoOnce,
  ask,
  runRemote,
};
