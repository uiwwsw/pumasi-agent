// Pumasi relay: passes tasks and results between apps and keeps the points ledger.
// It never sees keys or answers: every task and result arrives encrypted for one device. The one
// thing it can read is the short public request an asker chose to show everyone (`preview`).
import http from "node:http";
import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");
const SPKI_X25519 = Buffer.from("302a300506032b656e032100", "hex");
const CLOCK_SKEW_MS = 120_000;
const CLAIM_TTL_MS = 120_000; // claimed but the poster never sent the task
const WORK_TTL_MS = 600_000; // task sent but no result
const JOB_TTL_MS = 3_600_000;
const POSTER_GONE_MS = 30_000; // the poster's app stopped checking in: hide its slots
const POSTER_DEAD_MS = 120_000; // and then drop the job
const MAX_BODY = 512 * 1024;
const MAX_SEALED = 400_000;
const MAX_TOKENS = 32_000;
const RATE_PER_MIN = 240;
const READY_MS = 60_000; // an app that helps by itself asks for work at least this often
const WATCH_MS = 20_000; // an app that shows requests to its user looks every few seconds
const DAY_MS = 86_400_000;
const MAX_PREVIEW = 1500; // a public request is a short summary, not the whole conversation
const REJECTS_PER_DAY = 5; // how often one asker may turn an answer down and get the points back

// A public request is shown to every member, so text that looks like a contact, an id number or a
// key is refused here too, whatever the asker's app let through.
const PRIVATE = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
  /(?<!\d)(?:\+?82[- ]?)?0?1[016789][- ]?\d{3,4}[- ]?\d{4}(?!\d)/,
  /(?<!\d)\d{6}[- ]?[1-4]\d{6}(?!\d)/,
  /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{8,}|\bAIza[0-9A-Za-z_-]{20,}|\bnvapi-[A-Za-z0-9_-]{8,}|\b(?:gsk|xai)_[A-Za-z0-9]{8,}/,
];

const b64 = /^[A-Za-z0-9_-]+$/;
/** An address that names no one: this machine, a private network, or none at all. */
const LOCAL = /^(?:unknown$|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i;
const local = (address) => LOCAL.test(String(address).replace(/^::ffff:/i, ""));
const fail = (status, message) => Object.assign(new Error(message), { status });

/** A 32-byte public key sent as base64url, or an error. */
function rawKey(value, prefix, what) {
  if (typeof value !== "string" || !b64.test(value)) throw fail(400, `bad ${what}`);
  const raw = Buffer.from(value, "base64url");
  if (raw.length !== 32) throw fail(400, `bad ${what}`);
  createPublicKey({ key: Buffer.concat([prefix, raw]), format: "der", type: "spki" });
  return value;
}

function sealedOk(s) {
  if (!s || typeof s !== "object") return false;
  return ["epk", "iv", "ct", "tag"].every(
    (k) => typeof s[k] === "string" && b64.test(s[k]) && s[k].length <= MAX_SEALED,
  );
}

/**
 * open: anyone may join without an invite. Each new id gets the starting points, so new ids are
 * limited per network address and in total per day (an invite is not counted).
 */
// A rating can be given or changed for this long after the answer arrived.
const RATE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const clip = (v, n) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
/** Only GitHub's own picture host: a profile picture is shown in other people's apps. */
const safeAvatar = (v) => (typeof v === "string" && /^https:\/\/avatars\.githubusercontent\.com\/[\w/?=&.-]+$/.test(v) ? v.slice(0, 300) : null);

export function createRelay({
  file = ":memory:",
  invites = [],
  grant = 20_000,
  now = Date.now,
  open = false,
  joinsPerAddress = 5,
  joinsPerDay = 500,
  trustProxy = false,
  log = () => {},
  // Signing in with GitHub: the id of the OAuth app whose tokens are accepted, and how a token is
  // looked up. Without a client id nobody can sign in.
  githubClientId = "",
  github = githubUser,
  // Posting a public request or taking one needs a GitHub sign-in. Off by default: apps before
  // 0.2.9 and the web version could not sign in.
  requireAccount = false,
  // How the relay talks to GitHub's device sign-in, replaceable in tests.
  githubDevice = postGitHub,
  // Web pages allowed to call this relay from a browser, as exact origins
  // ("https://pumasi-agent.vercel.app"). The desktop app sends no Origin and is not affected.
  origins = [],
} = {}) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, credits INTEGER NOT NULL, helped INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, owner TEXT NOT NULL, job_key TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS slots (id TEXT PRIMARY KEY, job TEXT NOT NULL, task INTEGER NOT NULL, copy INTEGER NOT NULL, size INTEGER NOT NULL,
      state TEXT NOT NULL, helper TEXT, helper_key TEXT, sealed_task TEXT, sealed_result TEXT, tokens INTEGER, updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS slots_state ON slots(state);
    CREATE INDEX IF NOT EXISTS slots_job ON slots(job);
  `);
  // Added after 0.2.5. preview: the public request text. avoid: helpers whose answer the asker
  // turned down, as a JSON list; they are not offered the same request again.
  const columns = db.prepare(`PRAGMA table_info(jobs)`).all().map((c) => c.name);
  if (!columns.includes("preview")) db.exec(`ALTER TABLE jobs ADD COLUMN preview TEXT`);
  if (!columns.includes("avoid")) db.exec(`ALTER TABLE jobs ADD COLUMN avoid TEXT`);
  // Added after 0.2.8. A device that signed in points at an account row ("gh:<number>") in the
  // same table, which holds the points for every device of that person and their GitHub name.
  // An account row cannot sign a request: its id is not a key.
  if (!columns.includes("anonymous")) db.exec(`ALTER TABLE jobs ADD COLUMN anonymous INTEGER`);
  const userColumns = db.prepare(`PRAGMA table_info(users)`).all().map((c) => c.name);
  if (!userColumns.includes("account")) db.exec(`ALTER TABLE users ADD COLUMN account TEXT`);
  if (!userColumns.includes("login")) db.exec(`ALTER TABLE users ADD COLUMN login TEXT`);
  // Added after 0.2.8. An account's public GitHub profile, copied at sign-in, and how the answers
  // it gave were rated. answers: one row per answer that reached its asker, so the asker can rate
  // it once (and change their mind); nothing of the question or the answer is kept.
  for (const [col, type] of [["name", "TEXT"], ["avatar", "TEXT"], ["bio", "TEXT"], ["repos", "INTEGER"], ["likes", "INTEGER NOT NULL DEFAULT 0"], ["dislikes", "INTEGER NOT NULL DEFAULT 0"]])
    if (!userColumns.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} ${type}`);
  db.exec(`CREATE TABLE IF NOT EXISTS answers (slot TEXT PRIMARY KEY, helper TEXT NOT NULL, asker TEXT NOT NULL, created INTEGER NOT NULL, rating INTEGER)`);
  const q = (sql) => db.prepare(sql);
  const seen = new Map(); // recent signatures, to refuse replays inside the clock window
  const hits = new Map(); // requests per id per minute
  const ready = new Map(); // id -> when it last asked for work to do by itself
  const watching = new Map(); // id -> when it last looked for requests to show its user
  const joins = { day: 0, total: 0, by: new Map() }; // joins without an invite, today
  const rejects = { day: 0, by: new Map() }; // answers turned down per asker, today
  function countJoin(address) {
    const day = Math.floor(now() / DAY_MS);
    if (joins.day !== day) Object.assign(joins, { day, total: 0, by: new Map() });
    // When the proxy in front passes no real address, every caller looks the same: counting per
    // address would then shut everyone out after a few joins, so only the day's total applies.
    const shared = local(address);
    const n = joins.by.get(address) ?? 0;
    if ((!shared && n >= joinsPerAddress) || joins.total >= joinsPerDay) throw fail(429, "too many joins");
    if (!shared) joins.by.set(address, n + 1);
    joins.total++;
    // Says only which kind of address it was, so the setup can be checked; no address is kept.
    log(`join without invite from a ${shared ? "local" : "public"} address (${joins.total} today)`);
  }

  function sweep() {
    const t = now();
    q(`UPDATE slots SET state='open', helper=NULL, helper_key=NULL, updated=? WHERE state='claimed' AND updated<?`).run(t, t - CLAIM_TTL_MS);
    q(`UPDATE slots SET state='open', helper=NULL, helper_key=NULL, sealed_task=NULL, updated=? WHERE state='sent' AND updated<?`).run(t, t - WORK_TTL_MS);
    for (const { id } of q(`SELECT id FROM jobs WHERE created<? OR seen<?`).all(t - JOB_TTL_MS, t - POSTER_DEAD_MS)) dropJob(id);
    for (const [sig, at] of seen) if (at < t - CLOCK_SKEW_MS * 2) seen.delete(sig);
    for (const [id, h] of hits) if (h.minute !== Math.floor(t / 60000)) hits.delete(id);
    for (const [id, at] of ready) if (at < t - READY_MS) ready.delete(id);
    for (const [id, at] of watching) if (at < t - WATCH_MS) watching.delete(id);
    for (const [ticket, x] of signins) if (x.until < t) signins.delete(ticket);
    // An answer can be rated for a month; after that only the counts remain.
    q(`DELETE FROM answers WHERE created<?`).run(t - RATE_WINDOW_MS);
  }
  // A preference expires with its job. A restart simply restores normal matching.
  const preferences = new Map();
  function dropJob(id) {
    preferences.delete(id);
    q(`DELETE FROM slots WHERE job=?`).run(id);
    q(`DELETE FROM jobs WHERE id=?`).run(id);
  }

  /** Who signed this request. Throws on a bad, stale or replayed signature. */
  function authenticate(req, body) {
    const id = req.headers["x-pumasi-id"];
    const ts = Number(req.headers["x-pumasi-ts"]);
    const sig = req.headers["x-pumasi-sig"];
    if (typeof id !== "string" || typeof sig !== "string" || !b64.test(sig)) throw fail(401, "unsigned");
    rawKey(id, SPKI_ED25519, "id");
    if (!Number.isFinite(ts) || Math.abs(now() - ts) > CLOCK_SKEW_MS) throw fail(401, "clock");
    const digest = createHash("sha256").update(body).digest("hex");
    const message = Buffer.from(`${req.method}\n${req.url}\n${ts}\n${digest}`);
    const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(id, "base64url")]), format: "der", type: "spki" });
    if (!verify(null, message, key, Buffer.from(sig, "base64url"))) throw fail(401, "signature");
    if (seen.has(sig)) throw fail(401, "replay");
    seen.set(sig, now());
    const minute = Math.floor(now() / 60000);
    const h = hits.get(id) ?? { minute, n: 0 };
    if (h.minute !== minute) Object.assign(h, { minute, n: 0 });
    if (++h.n > RATE_PER_MIN) throw fail(429, "slow down");
    hits.set(id, h);
    return id;
  }

  const user = (id) => q(`SELECT * FROM users WHERE id=?`).get(id);
  const member = (id) => user(id) ?? (() => { throw fail(403, "join first"); })();
  /** The row that holds this device's points: its account when signed in, else itself. */
  const ledger = (id) => user(id)?.account ?? id;
  /** The GitHub name behind a device, or undefined. */
  const nameOf = (id) => {
    const account = user(id)?.account;
    return (account && user(account)?.login) || undefined;
  };
  const slotOf = (id) => {
    if (typeof id !== "string" || !b64.test(id)) throw fail(404, "no slot");
    return q(`SELECT slots.*, jobs.owner, jobs.job_key, jobs.avoid, jobs.preview FROM slots JOIN jobs ON jobs.id=slots.job WHERE slots.id=?`).get(id) ?? (() => { throw fail(404, "no slot"); })();
  };
  const avoided = (s) => {
    try {
      return JSON.parse(s.avoid ?? "[]");
    } catch {
      return [];
    }
  };
  const jobOf = (id, owner) => {
    const job = typeof id === "string" && q(`SELECT * FROM jobs WHERE id=?`).get(id);
    if (!job || job.owner !== owner) throw fail(404, "no job");
    return job;
  };
  // helpers: other apps that are taking requests by themselves right now.
  const me = (device) => {
    const u = device.account ? (user(device.account) ?? device) : device;
    return view(device, u);
  };
  const view = (device, u) => ({
    credits: u.credits,
    helped: u.helped,
    used: u.used,
    // The GitHub name this device is signed in under, if it is.
    account: device.account ? (u.login ?? undefined) : undefined,
    // How the answers this person gave were rated.
    likes: u.likes ?? 0,
    dislikes: u.dislikes ?? 0,
    helpers: [...ready].filter(([id, at]) => id !== device.id && at >= now() - READY_MS).length,
    // watching: other apps that would show a request to their user right now.
    watching: [...watching].filter(([id, at]) => id !== device.id && at >= now() - WATCH_MS).length,
  });

  /** Tie a device to the GitHub account behind `who`, moving its points the way sign-in does. */
  function link(id, device, who) {
      const account = `gh:${who.id}`;
      db.exec("BEGIN");
      try {
        if (!user(account)) q(`INSERT INTO users (id, credits, created, login) VALUES (?, 0, ?, ?)`).run(account, now(), who.login);
        else q(`UPDATE users SET login=? WHERE id=?`).run(who.login, account);
        // What GitHub shows anyone about this person, refreshed at each sign-in.
        q(`UPDATE users SET name=?, avatar=?, bio=?, repos=? WHERE id=?`).run(
          clip(who.name, 100), safeAvatar(who.avatar), clip(who.bio, 300), Number.isInteger(who.repos) ? who.repos : null, account,
        );
        if (device.account !== account) {
          // The first device brings all its points. A later one brings what it earned beyond the
          // starting grant, so signing in more devices does not multiply the grant.
          const first = !q(`SELECT 1 FROM users WHERE account=?`).get(account);
          const bring = device.account ? 0 : first ? device.credits : Math.max(0, device.credits - grant);
          q(`UPDATE users SET credits=credits+?, helped=helped+?, used=used+? WHERE id=?`).run(bring, device.account ? 0 : device.helped, device.account ? 0 : device.used, account);
          q(`UPDATE users SET account=?, credits=0, helped=0, used=0 WHERE id=?`).run(account, id);
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return me(user(id));
  }
  // Web sign-ins under way: ticket -> {device, code, until}. Kept in memory; a restart only means
  // signing in again.
  const signins = new Map();

  const routes = [
    ["POST", /^\/v1\/join$/, (id, body, _m, address) => {
      const existing = user(id);
      if (existing) return me(existing);
      if (!invites.includes(body.invite)) {
        if (!open) throw fail(403, "invite");
        countJoin(address);
      }
      q(`INSERT INTO users (id, credits, created) VALUES (?, ?, ?)`).run(id, grant, now());
      return me(user(id));
    }],
    ["GET", /^\/v1\/me$/, (id) => me(member(id))],
    // Sign this device in with GitHub. The token is used once, to ask GitHub whose it is and which
    // app it was issued to, and is not kept. Points move to the account, which every device of
    // that person then shares.
    ["POST", /^\/v1\/account\/github$/, async (id, body) => {
      const device = member(id);
      if (!githubClientId) throw fail(501, "no sign-in");
      if (typeof body.token !== "string" || body.token.length < 20 || body.token.length > 400) throw fail(400, "token");
      let who;
      try {
        who = await github(body.token);
      } catch {
        throw fail(502, "github");
      }
      // A token issued to some other app proves nothing here.
      if (!who || who.clientId !== githubClientId || !Number.isInteger(who.id) || typeof who.login !== "string") throw fail(403, "not ours");
      return link(id, device, who);
    }],
    // Signing in from a web page. GitHub does not let a page call its sign-in endpoints, so the relay
    // asks for the code and then for the result on the page's behalf. The token GitHub returns is
    // used here once, as above, and never reaches the page.
    ["POST", /^\/v1\/account\/github\/code$/, async (id) => {
      member(id);
      if (!githubClientId) throw fail(501, "no sign-in");
      let start;
      try {
        start = await githubDevice("https://github.com/login/device/code", { client_id: githubClientId });
      } catch {
        throw fail(502, "github");
      }
      if (typeof start.device_code !== "string" || typeof start.user_code !== "string") throw fail(502, "github");
      const ticket = randomUUID();
      signins.set(ticket, { device: id, code: start.device_code, until: now() + Math.min(900, Number(start.expires_in) || 900) * 1000 });
      return { ticket, userCode: start.user_code, uri: "https://github.com/login/device", interval: Math.max(5, Number(start.interval) || 5) };
    }],
    ["POST", /^\/v1\/account\/github\/wait$/, async (id, body) => {
      const device = member(id);
      const pending = typeof body.ticket === "string" && signins.get(body.ticket);
      if (!pending || pending.device !== id || pending.until < now()) throw fail(404, "no sign-in");
      let r;
      try {
        r = await githubDevice("https://github.com/login/oauth/access_token", {
          client_id: githubClientId,
          device_code: pending.code,
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        });
      } catch {
        throw fail(502, "github");
      }
      if (r.error === "authorization_pending" || r.error === "slow_down") return { waiting: true, slower: r.error === "slow_down" };
      signins.delete(body.ticket);
      if (r.error === "access_denied") throw fail(403, "denied");
      if (typeof r.access_token !== "string" || !r.access_token) throw fail(502, "github");
      let who;
      try {
        who = await github(r.access_token);
      } catch {
        throw fail(502, "github");
      }
      if (!who || who.clientId !== githubClientId || !Number.isInteger(who.id) || typeof who.login !== "string") throw fail(403, "not ours");
      return link(id, device, who);
    }],
    // Sign this device out. The points stay with the account; the device starts again from none.
    ["POST", /^\/v1\/account\/signout$/, (id) => {
      member(id);
      q(`UPDATE users SET account=NULL WHERE id=?`).run(id);
      return me(user(id));
    }],
    ["POST", /^\/v1\/jobs$/, (id, body) => {
      member(id);
      if (requireAccount && body.preview !== undefined && !user(id).account) throw fail(403, "sign in");
      if (user(ledger(id)).credits <= 0) throw fail(402, "no points");
      const copies = body.copies;
      const tasks = body.tasks;
      if (!Number.isInteger(copies) || copies < 1 || copies > 3) throw fail(400, "copies");
      if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > 6 || tasks.some((s) => !Number.isInteger(s) || s < 1 || s > 200_000)) throw fail(400, "tasks");
      const jobKey = rawKey(body.jobKey, SPKI_X25519, "jobKey");
      // A public request: one question for one helper, shown to every member who could take it.
      let preview = null;
      if (body.preview !== undefined) {
        if (typeof body.preview !== "string" || !body.preview.trim() || body.preview.length > MAX_PREVIEW) throw fail(400, "preview");
        if (copies !== 1 || tasks.length !== 1) throw fail(400, "preview");
        if (PRIVATE.some((p) => p.test(body.preview))) throw fail(400, "private");
        preview = body.preview;
      }
      if (q(`SELECT COUNT(*) AS n FROM jobs WHERE owner=?`).get(id).n >= 3) throw fail(429, "too many jobs");
      const host = body.preferredHost;
      if (host !== undefined && (!preview || !["nvidia", "google", "groq", "openrouter"].includes(host)))
        throw fail(400, "preferredHost");
      const job = randomUUID();
      // anonymous: a signed-in asker who does not want their name on this request.
      q(`INSERT INTO jobs (id, owner, job_key, created, seen, preview, anonymous) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(job, id, jobKey, now(), now(), preview, body.anonymous === true ? 1 : 0);
      if (host) preferences.set(job, host);
      const slots = [];
      tasks.forEach((size, task) => {
        for (let copy = 0; copy < copies; copy++) {
          const slot = randomUUID();
          q(`INSERT INTO slots (id, job, task, copy, size, state, updated) VALUES (?, ?, ?, ?, ?, 'open', ?)`).run(slot, job, task, copy, size, now());
          slots.push({ slotId: slot, task, copy });
        }
      });
      return { jobId: job, slots };
    }],
    ["GET", /^\/v1\/jobs\/([\w-]+)$/, (id, _b, [job]) => {
      jobOf(job, id);
      q(`UPDATE jobs SET seen=? WHERE id=?`).run(now(), job);
      return {
        slots: q(`SELECT id, task, copy, state, helper_key, tokens FROM slots WHERE job=? ORDER BY task, copy`).all(job).map((s) => ({
          slotId: s.id, task: s.task, copy: s.copy, state: s.state, helperKey: s.state === "claimed" ? s.helper_key : undefined, tokens: s.tokens ?? undefined,
        })),
      };
    }],
    ["DELETE", /^\/v1\/jobs\/([\w-]+)$/, (id, _b, [job]) => {
      jobOf(job, id);
      dropJob(job);
      return { ok: true };
    }],
    ["POST", /^\/v1\/slots\/([\w-]+)\/task$/, (id, body, [slot]) => {
      const s = slotOf(slot);
      if (s.owner !== id) throw fail(404, "no slot");
      if (s.state !== "claimed") throw fail(409, "not claimed");
      if (!sealedOk(body.sealed)) throw fail(400, "sealed");
      q(`UPDATE slots SET state='sent', sealed_task=?, updated=? WHERE id=?`).run(JSON.stringify(body.sealed), now(), slot);
      return { ok: true };
    }],
    ["GET", /^\/v1\/slots\/([\w-]+)\/result$/, (id, _b, [slot]) => {
      const s = slotOf(slot);
      if (s.owner !== id) throw fail(404, "no slot");
      if (s.state !== "done") return { state: s.state };
      return { state: "done", sealed: JSON.parse(s.sealed_result), tokens: s.tokens, by: nameOf(s.helper) };
    }],
    // ?ready=1: this app takes requests by itself, so askers can be told someone is there.
    // ?watch=1: this app shows requests to its user, who may accept one.
    ["GET", /^\/v1\/open(\?(?:ready|watch)=1)?$/, (id, _b, [flag]) => {
      member(id);
      if (flag === "?ready=1") ready.set(id, now());
      if (flag === "?watch=1") watching.set(id, now());
      // Never offer your own work, or a second copy of a task you already took.
      return {
        slots: q(`SELECT slots.id, slots.job, slots.size, slots.updated, jobs.preview, jobs.avoid, jobs.owner, jobs.anonymous FROM slots JOIN jobs ON jobs.id=slots.job
          WHERE slots.state='open' AND jobs.owner<>? AND jobs.seen>=?
          AND NOT EXISTS (SELECT 1 FROM slots o WHERE o.job=slots.job AND o.task=slots.task AND o.helper=?)
          ORDER BY slots.updated LIMIT 50`).all(id, now() - POSTER_GONE_MS, id)
          // Not a request from another device of the same person either.
          .filter((s) => !avoided(s).includes(id) && ledger(s.owner) !== ledger(id))
          .map((s) => ({ slotId: s.id, size: s.size, postedAt: s.updated, preferredHost: preferences.get(s.job), preview: s.preview ?? undefined, by: s.anonymous ? undefined : nameOf(s.owner) })),
      };
    }],
    ["POST", /^\/v1\/slots\/([\w-]+)\/claim$/, (id, body, [slot]) => {
      member(id);
      const helperKey = rawKey(body.helperKey, SPKI_X25519, "helperKey");
      const s = slotOf(slot);
      if (requireAccount && s.preview != null && !user(id).account) throw fail(403, "sign in");
      if (s.owner === id || ledger(s.owner) === ledger(id)) throw fail(409, "own job");
      if (s.state !== "open" || avoided(s).includes(id)) throw fail(409, "taken");
      if (q(`SELECT COUNT(*) AS n FROM slots WHERE helper=? AND state IN ('claimed','sent')`).get(id).n) throw fail(409, "one at a time");
      if (q(`SELECT 1 FROM slots WHERE job=? AND task=? AND helper=?`).get(s.job, s.task, id)) throw fail(409, "taken");
      const r = q(`UPDATE slots SET state='claimed', helper=?, helper_key=?, updated=? WHERE id=? AND state='open'`).run(id, helperKey, now(), slot);
      if (!r.changes) throw fail(409, "taken");
      return { ok: true };
    }],
    ["GET", /^\/v1\/slots\/([\w-]+)\/task$/, (id, _b, [slot]) => {
      const s = slotOf(slot);
      if (s.helper !== id) throw fail(404, "no slot");
      if (s.state !== "sent") return { state: s.state };
      return { state: "sent", preferredHost: preferences.get(s.job), sealed: JSON.parse(s.sealed_task), jobKey: s.job_key };
    }],
    ["POST", /^\/v1\/slots\/([\w-]+)\/result$/, (id, body, [slot]) => {
      const s = slotOf(slot);
      if (s.helper !== id || s.state !== "sent") throw fail(409, "not yours");
      if (!sealedOk(body.sealed)) throw fail(400, "sealed");
      const tokens = Math.max(0, Math.min(MAX_TOKENS, Math.floor(Number(body.tokens) || 0)));
      db.exec("BEGIN");
      try {
        q(`UPDATE slots SET state='done', sealed_result=?, sealed_task=NULL, tokens=?, updated=? WHERE id=?`).run(JSON.stringify(body.sealed), tokens, now(), slot);
        q(`UPDATE users SET credits=credits+?, helped=helped+1 WHERE id=?`).run(tokens, ledger(id));
        q(`UPDATE users SET credits=credits-?, used=used+? WHERE id=?`).run(tokens, tokens, ledger(s.owner));
        q(`INSERT OR REPLACE INTO answers (slot, helper, asker, created, rating) VALUES (?, ?, ?, ?, NULL)`).run(slot, ledger(id), s.owner, now());
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return { ok: true, tokens };
    }],
    // The asker's app checked the answer and turned it down: the points go back, the helper is
    // not offered this request again, and the request waits for someone else.
    ["POST", /^\/v1\/slots\/([\w-]+)\/reject$/, (id, _b, [slot]) => {
      const s = slotOf(slot);
      if (s.owner !== id) throw fail(404, "no slot");
      if (s.state !== "done") throw fail(409, "not done");
      const day = Math.floor(now() / DAY_MS);
      if (rejects.day !== day) Object.assign(rejects, { day, by: new Map() });
      const n = rejects.by.get(id) ?? 0;
      if (n >= REJECTS_PER_DAY) throw fail(429, "too many rejects");
      rejects.by.set(id, n + 1);
      const tokens = s.tokens ?? 0;
      db.exec("BEGIN");
      try {
        q(`UPDATE users SET credits=credits-?, helped=MAX(0, helped-1) WHERE id=?`).run(tokens, ledger(s.helper));
        q(`UPDATE users SET credits=credits+?, used=MAX(0, used-?) WHERE id=?`).run(tokens, tokens, ledger(id));
        q(`UPDATE jobs SET avoid=? WHERE id=?`).run(JSON.stringify([...avoided(s), s.helper].slice(-20)), s.job);
        q(`UPDATE slots SET state='open', helper=NULL, helper_key=NULL, sealed_result=NULL, tokens=NULL, updated=? WHERE id=?`).run(now(), slot);
        q(`DELETE FROM answers WHERE slot=?`).run(slot);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return { ok: true, tokens };
    }],
    // The asker rates an answer they received: 1 (good), -1 (not good) or 0 (take it back). The
    // count goes to whoever gave it. One rating per answer; a new one replaces the old.
    ["POST", /^\/v1\/answers\/([\w-]+)\/rate$/, (id, body, [slot]) => {
      const value = body.value;
      if (![1, -1, 0].includes(value)) throw fail(400, "value");
      const a = typeof slot === "string" && q(`SELECT * FROM answers WHERE slot=?`).get(slot);
      if (!a || a.asker !== id) throw fail(404, "no answer");
      const column = (v) => (v === 1 ? "likes" : v === -1 ? "dislikes" : null);
      db.exec("BEGIN");
      try {
        const was = column(a.rating);
        if (was) q(`UPDATE users SET ${was}=MAX(0, ${was}-1) WHERE id=?`).run(a.helper);
        const now_ = column(value);
        if (now_) q(`UPDATE users SET ${now_}=${now_}+1 WHERE id=?`).run(a.helper);
        q(`UPDATE answers SET rating=? WHERE slot=?`).run(value || null, slot);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return { ok: true, rating: value };
    }],
    // How the answers this person gave were rated, one by one, for the last month. Only slot ids and
    // ratings: the helper's app already keeps what was asked and what it sent.
    ["GET", /^\/v1\/answers\/given$/, (id) => {
      member(id);
      return {
        answers: q(`SELECT slot, rating FROM answers WHERE helper=? ORDER BY created DESC LIMIT 200`)
          .all(ledger(id))
          .map((a) => ({ slot: a.slot, rating: a.rating ?? 0 })),
      };
    }],
    // A signed-in person's public card: what GitHub shows, and how their help went here. Only for
    // accounts: a device that never signed in has no name to look up.
    ["GET", /^\/v1\/profiles\/([A-Za-z0-9-]{1,39})$/, (id, _b, [login]) => {
      member(id);
      const u = q(`SELECT * FROM users WHERE id LIKE 'gh:%' AND lower(login)=lower(?)`).get(login);
      if (!u) throw fail(404, "no profile");
      return {
        login: u.login,
        name: u.name ?? undefined,
        avatar: u.avatar ?? undefined,
        bio: u.bio ?? undefined,
        repos: u.repos ?? undefined,
        helped: u.helped,
        likes: u.likes ?? 0,
        dislikes: u.dislikes ?? 0,
      };
    }],
    ["POST", /^\/v1\/slots\/([\w-]+)\/release$/, (id, _b, [slot]) => {
      const s = slotOf(slot);
      if (s.helper !== id || !["claimed", "sent"].includes(s.state)) throw fail(409, "not yours");
      q(`UPDATE slots SET state='open', helper=NULL, helper_key=NULL, sealed_task=NULL, updated=? WHERE id=?`).run(now(), slot);
      return { ok: true };
    }],
  ];

  // Behind our own proxy the caller's address is the last one the proxy appended.
  const addressOf = (req) =>
    (trustProxy && String(req.headers["x-forwarded-for"] ?? "").split(",").pop().trim()) ||
    req.socket?.remoteAddress ||
    "unknown";

  async function handle(req, res) {
    // A browser names the page a call comes from. Only listed pages get an answer they can read;
    // a call from any other page is refused before it is looked at. Signing still decides who it is.
    const origin = req.headers.origin;
    const cors = typeof origin === "string" && origins.includes(origin) ? { "access-control-allow-origin": origin, vary: "Origin" } : {};
    const send = (status, value) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...cors });
      res.end(JSON.stringify(value));
    };
    try {
      if (req.method === "GET" && req.url === "/health") return send(200, { ok: true });
      if (origin !== undefined && !cors.vary) throw fail(403, "origin");
      // The browser asks first whether the signed headers may be sent.
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          ...cors,
          "access-control-allow-methods": "GET, POST, DELETE",
          "access-control-allow-headers": "content-type, x-pumasi-id, x-pumasi-ts, x-pumasi-sig",
          "access-control-max-age": "600",
        });
        return res.end();
      }
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > MAX_BODY) throw fail(413, "too large");
        chunks.push(c);
      }
      const raw = Buffer.concat(chunks);
      sweep();
      const id = authenticate(req, raw);
      let body = {};
      if (raw.length) {
        try { body = JSON.parse(raw.toString("utf8")); } catch { throw fail(400, "json"); }
        if (!body || typeof body !== "object" || Array.isArray(body)) throw fail(400, "json");
      }
      for (const [method, pattern, fn] of routes) {
        const m = req.method === method && req.url.match(pattern);
        if (m) return send(200, await fn(id, body, m.slice(1), addressOf(req)));
      }
      throw fail(404, "not found");
    } catch (error) {
      send(error.status ?? 500, { error: error.status ? error.message : "server" });
    }
  }
  return { handle, db, sweep };
}

/** One form post to GitHub's sign-in endpoints, answered in JSON. */
async function postGitHub(url, fields) {
  const res = await fetch(url, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded", "user-agent": "pumasi-relay" },
    body: new URLSearchParams(fields).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  return res.json();
}

/** Ask GitHub whose token this is and which OAuth app it was issued to. The token is not kept. */
async function githubUser(token) {
  const res = await fetch("https://api.github.com/user", {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "pumasi-relay" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error("github");
  const data = await res.json();
  return {
    id: data.id,
    login: data.login,
    name: data.name,
    avatar: data.avatar_url,
    bio: data.bio,
    repos: data.public_repos,
    clientId: res.headers.get("x-oauth-client-id") ?? "",
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const invites = (process.env.PUMASI_INVITES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const relay = createRelay({
    file: process.env.PUMASI_DB ?? "pumasi.db",
    invites,
    grant: Number(process.env.PUMASI_GRANT ?? 20000),
    open: process.env.PUMASI_OPEN === "1",
    trustProxy: process.env.PUMASI_TRUST_PROXY === "1",
    githubClientId: process.env.PUMASI_GITHUB_CLIENT_ID ?? "",
    requireAccount: process.env.PUMASI_REQUIRE_ACCOUNT === "1",
    origins: (process.env.PUMASI_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    log: (line) => console.log(line),
  });
  http.createServer(relay.handle).listen(Number(process.env.PORT ?? 8787), () => console.log("pumasi relay ready"));
}
