// The web version's Pumasi: WebCrypto signing and sealing against the desktop app's node:crypto
// and the real relay. Node's WebCrypto is the same interface a browser has.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { createRelay } from "../relay/server.mjs";
import * as web from "../src/pumasi-web";
const require = createRequire(import.meta.url);
const pumasi = require("../electron/pumasi.cjs");
const core = require("../electron/pumasi-core.cjs");

const WEB = "https://pumasi-agent.vercel.app";
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "pumasi-web-test-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const quick = (ms: number) => sleep(Math.min(ms, 40));
const fakeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`enc:${s}`),
  decryptString: (b: Buffer) => b.toString().slice(4),
};
// Built from parts so the repo secret scanner does not flag this fake value.
const FAKE_KEY = ["nvapi", "fake", "web", "value", "1234"].join("-");

function memoryStore(): web.IdentityStore & { saved?: { id: string; privateKey: CryptoKey } } {
  const store: any = {
    get: async () => store.saved,
    set: async (v: any) => {
      store.saved ??= v;
    },
  };
  return store;
}

async function startRelay() {
  const relay = createRelay({ file: ":memory:", open: true, grant: 1000, origins: [WEB] });
  const server = http.createServer(relay.handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  return { relay, url, close: () => new Promise((r) => server.close(r)) };
}

/** A relay client the way the web bridge builds one; fetch sends the page's Origin like a browser. */
async function browser(url: string, origin = WEB) {
  const identity = await web.loadIdentity(memoryStore());
  const api = core.createClient({
    server: url,
    identity,
    digest: web.sha256Hex,
    fetchImpl: (input: string, init: any) => fetch(input, { ...init, headers: { ...init.headers, origin } }),
  });
  return { identity, api };
}

function desktop(url: string) {
  const dir = tmp();
  const identity = pumasi.loadIdentity(path.join(dir, "id.json"), fakeStorage);
  const settings = pumasi.createSettings(path.join(dir, "pumasi.json"));
  settings.update({ server: url, donate: { nvidia: true } });
  return { settings, api: pumasi.createClient({ server: url, identity }) };
}

test("this runtime can do what the web version needs", async () => {
  assert.equal(await web.supported(), true);
});

test("a box sealed in the browser opens in the desktop app, and the other way round", async () => {
  const long = `한글과 emoji 🙂, 그리고 긴 글 ${"가나다 abc 123 ".repeat(20000)}`;
  for (const text of ["17 × 23 = 391", "", long]) {
    const nodeKeys = pumasi.boxKeys();
    assert.equal(pumasi.open(await web.seal(text, nodeKeys.publicRaw, "slot-1|task"), nodeKeys, "slot-1|task"), text);
    const webKeys = await web.boxKeys();
    assert.equal(await web.open(pumasi.seal(text, webKeys.publicRaw, "slot-1|result"), webKeys, "slot-1|result"), text);
    assert.equal(await web.open(await web.seal(text, webKeys.publicRaw, "x"), webKeys, "x"), text);
  }
});

test("a box does not open for another slot, another key, or after it was changed", async () => {
  const keys = await web.boxKeys();
  const other = await web.boxKeys();
  const sealed = pumasi.seal("비밀", keys.publicRaw, "slot-1|result");
  await assert.rejects(web.open(sealed, keys, "slot-2|result"));
  await assert.rejects(web.open(sealed, keys, "slot-1|task"));
  await assert.rejects(web.open(sealed, other, "slot-1|result"));
  const flipped = Buffer.from(sealed.ct, "base64url");
  flipped[0] ^= 1;
  await assert.rejects(web.open({ ...sealed, ct: flipped.toString("base64url") }, keys, "slot-1|result"));
  // A shortened tag is not accepted as a weaker check.
  await assert.rejects(web.open({ ...sealed, tag: Buffer.from(sealed.tag, "base64url").subarray(0, 12).toString("base64url") }, keys, "slot-1|result"));
  // And the desktop app refuses a browser box the same way.
  const nodeKeys = pumasi.boxKeys();
  const fromWeb = await web.seal("비밀", nodeKeys.publicRaw, "slot-1|task");
  assert.throws(() => pumasi.open(fromWeb, nodeKeys, "slot-2|task"));
});

test("the browser's device key cannot be read out, and stays the same between visits", async () => {
  const store = memoryStore();
  const first = await web.loadIdentity(store);
  const again = await web.loadIdentity(store);
  assert.equal(first.id, again.id);
  assert.equal(Buffer.from(first.id, "base64url").length, 32);
  assert.equal(store.saved!.privateKey.extractable, false);
  await assert.rejects(crypto.subtle.exportKey("pkcs8", store.saved!.privateKey));
  await assert.rejects(crypto.subtle.exportKey("jwk", store.saved!.privateKey));
  // Another browser gets another id.
  assert.notEqual((await web.loadIdentity(memoryStore())).id, first.id);
});

test("the relay accepts a request signed in the browser and refuses a changed one", async () => {
  const r = await startRelay();
  try {
    const page = await browser(r.url);
    assert.equal((await page.api("POST", "/v1/join", {})).credits, 1000);
    assert.equal((await page.api("GET", "/v1/me")).credits, 1000);
    // Signed for one body, sent with another.
    const ts = String(Date.now());
    const sig = await page.identity.sign(`POST\n/v1/jobs\n${ts}\n${await web.sha256Hex("{}")}`);
    const res = await fetch(`${r.url}/v1/jobs`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: WEB, "x-pumasi-id": page.identity.id, "x-pumasi-ts": ts, "x-pumasi-sig": sig },
      body: JSON.stringify({ copies: 3 }),
    });
    assert.equal(res.status, 401);
  } finally {
    await r.close();
  }
});

test("the relay answers browsers only from the pages it lists", async () => {
  const r = await startRelay();
  try {
    const preflight = (origin: string) =>
      fetch(`${r.url}/v1/jobs`, {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type,x-pumasi-id,x-pumasi-sig,x-pumasi-ts" },
      });
    const ok = await preflight(WEB);
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get("access-control-allow-origin"), WEB);
    assert.equal(ok.headers.get("vary"), "Origin");
    const allowed = ok.headers.get("access-control-allow-headers")!.split(",").map((h) => h.trim());
    for (const h of ["content-type", "x-pumasi-id", "x-pumasi-ts", "x-pumasi-sig"]) assert.ok(allowed.includes(h), h);
    for (const m of ["GET", "POST", "DELETE"]) assert.ok(ok.headers.get("access-control-allow-methods")!.includes(m));

    // Any other page: no permission on the pre-flight, and a signed call is refused outright.
    for (const origin of ["https://evil.example", "https://pumasi-agent.vercel.app.evil.example", "http://pumasi-agent.vercel.app", "null"]) {
      const no = await preflight(origin);
      assert.equal(no.status, 403, origin);
      assert.equal(no.headers.get("access-control-allow-origin"), null);
      const elsewhere = await browser(r.url, origin);
      await assert.rejects(elsewhere.api("POST", "/v1/join", {}), (e: any) => e.status === 403 && e.code === "origin");
    }
    assert.equal(r.relay.db.prepare("SELECT COUNT(*) AS n FROM users").get().n, 0);

    // A listed page gets an answer it may read; the desktop app, which names no page, works as before.
    const page = await browser(r.url);
    const ts = String(Date.now());
    const res = await fetch(`${r.url}/v1/join`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: WEB,
        "x-pumasi-id": page.identity.id,
        "x-pumasi-ts": ts,
        "x-pumasi-sig": await page.identity.sign(`POST\n/v1/join\n${ts}\n${await web.sha256Hex("{}")}`),
      },
      body: "{}",
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), WEB);
    const app = desktop(r.url);
    assert.equal((await app.api("POST", "/v1/join", {})).credits, 1000);
    // An error is readable from a listed page too, so the app can say what went wrong.
    const bad = await fetch(`${r.url}/v1/me`, { headers: { origin: WEB } });
    assert.equal(bad.status, 401);
    assert.equal(bad.headers.get("access-control-allow-origin"), WEB);
  } finally {
    await r.close();
  }
});

test("a relay with no listed pages refuses every browser, and still serves the desktop app", async () => {
  const relay = createRelay({ file: ":memory:", open: true, grant: 1000 });
  const server = http.createServer(relay.handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    await assert.rejects((await browser(url)).api("POST", "/v1/join", {}), (e: any) => e.status === 403);
    assert.equal((await desktop(url).api("POST", "/v1/join", {})).credits, 1000);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("a web page asks, a desktop app answers, and the page opens and reviews the answer", async () => {
  const r = await startRelay();
  try {
    const page = await browser(r.url);
    const helper = desktop(r.url);
    await page.api("POST", "/v1/join", {});
    await helper.api("POST", "/v1/join", {});
    let reply = "틀린 답: 381";
    const solved: string[] = [];
    const helping = async () => {
      for (let i = 0; i < 100; i++) {
        const { slots } = await helper.api("GET", "/v1/open");
        if (slots.length)
          return pumasi.help(slots[0].slotId, {
            api: helper.api,
            env: { NVIDIA_API_KEY: FAKE_KEY },
            settings: helper.settings,
            sleep: quick,
            solve: async (text: string) => {
              solved.push(text);
              return { text: reply, inputTokens: 40, outputTokens: 60 };
            },
          });
        await sleep(30);
      }
      throw new Error("no slot appeared");
    };
    const seen: string[] = [];
    const reviewed: string[] = [];
    const asking = core.ask("17 곱하기 23은?", {
      api: page.api,
      box: { boxKeys: web.boxKeys, seal: web.seal, open: web.open },
      sleep: quick,
      onProgress: (e: any) => seen.push(e.state),
      // The same review the desktop app runs: the model reads the answer, a program works it out again.
      review: (request: string, answer: string) =>
        core.review(request, answer, {
          call: async () => {
            reviewed.push(answer);
            return JSON.stringify({ fits: true, sound: true, harmful: false, calc: true, final: answer.match(/\d+$/)?.[0] });
          },
          recompute: async () => "391",
        }),
    });
    // The first helper's answer is wrong: review turns it down, the points go back, and it is offered again.
    await helping();
    for (let i = 0; i < 100 && reviewed.length < 1; i++) await sleep(30);
    assert.deepEqual(reviewed, ["틀린 답: 381"]);
    const second = desktop(r.url);
    await second.api("POST", "/v1/join", {});
    reply = "답: 17 × 23 = 391";
    const done = await (async () => {
      for (let i = 0; i < 100; i++) {
        const { slots } = await second.api("GET", "/v1/open");
        if (slots.length)
          return pumasi.help(slots[0].slotId, {
            api: second.api,
            env: { NVIDIA_API_KEY: FAKE_KEY },
            settings: second.settings,
            sleep: quick,
            solve: async () => ({ text: reply, inputTokens: 40, outputTokens: 60 }),
          });
        await sleep(30);
      }
      throw new Error("no slot appeared");
    })();
    assert.equal(done.tokens, 100);
    const answer = await asking;
    assert.equal(answer.text, "답: 17 × 23 = 391");
    assert.deepEqual(answer.review, { ok: true, checked: true, recomputed: true });
    assert.equal(answer.tries, 2);
    assert.deepEqual(solved, ["17 곱하기 23은?"]);
    assert.ok(seen.includes("waiting") && seen.includes("working") && seen.includes("reviewing"));
    // Points: the wrong answer cost nothing, the right one 100.
    assert.equal((await page.api("GET", "/v1/me")).credits, 900);
    assert.equal((await helper.api("GET", "/v1/me")).credits, 1000);
    assert.equal((await second.api("GET", "/v1/me")).credits, 1100);
    // The relay never held the answer in the clear, and nothing of the request is left.
    assert.equal(r.relay.db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n, 0);
  } finally {
    await r.close();
  }
});

test("the web asks under the same rules: a contact is not posted, and nothing reaches the relay", async () => {
  const r = await startRelay();
  try {
    const page = await browser(r.url);
    await page.api("POST", "/v1/join", {});
    const box = { boxKeys: web.boxKeys, seal: web.seal, open: web.open };
    await assert.rejects(core.ask("연락처는 someone@example.com 입니다", { api: page.api, box, sleep: quick }), (e: any) => e.blocked === true && /이메일 주소/.test(e.message));
    await assert.rejects(core.ask("아무도 없는 질문", { api: page.api, box, sleep: quick, acceptMs: 150 }), /받아 줄 사람이 없습니다/);
    assert.equal(r.relay.db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n, 0);
  } finally {
    await r.close();
  }
});

test("a desktop app asks and a web page answers with its own keys", async () => {
  const r = await startRelay();
  try {
    const page = await browser(r.url);
    const asker = desktop(r.url);
    await page.api("POST", "/v1/join", {});
    await asker.api("POST", "/v1/join", {});
    let reply = "틀린 답: 381";
    const solved: string[] = [];
    // What a browser keeps of its helping: which keys it lends and how much it used today.
    const kept = () => {
      let used = 0;
      return { get: () => ({ donate: { groq: true }, dailyCap: 50000, usedToday: used }), addUsed: (tokens: number) => void (used += tokens), used: () => used };
    };
    const first = kept();
    const second = kept();
    const helping = async () => {
      for (let i = 0; i < 100; i++) {
        const { slots } = await page.api("GET", "/v1/open");
        if (slots.length)
          return core.help(slots[0].slotId, {
            api: page.api,
            box: { boxKeys: web.boxKeys, seal: web.seal, open: web.open },
            env: { GROQ_API_KEY: FAKE_KEY },
            settings: first,
            sleep: quick,
            solve: async (text: string) => {
              solved.push(text);
              return { text: reply, inputTokens: 40, outputTokens: 60 };
            },
          });
        await sleep(30);
      }
      throw new Error("no slot appeared");
    };
    const seen: string[] = [];
    const reviewed: string[] = [];
    const asking = core.ask("17 곱하기 23은?", {
      api: asker.api,
      box: { boxKeys: pumasi.boxKeys, seal: pumasi.seal, open: pumasi.open },
      sleep: quick,
      onProgress: (e: any) => seen.push(e.state),
      // The same review the desktop app runs: the model reads the answer, a program works it out again.
      review: (request: string, answer: string) =>
        core.review(request, answer, {
          call: async () => {
            reviewed.push(answer);
            return JSON.stringify({ fits: true, sound: true, harmful: false, calc: true, final: answer.match(/\d+$/)?.[0] });
          },
          recompute: async () => "391",
        }),
    });
    // The first helper's answer is wrong: review turns it down, the points go back, and it is offered again.
    await helping();
    for (let i = 0; i < 100 && reviewed.length < 1; i++) await sleep(30);
    assert.deepEqual(reviewed, ["틀린 답: 381"]);
    const secondPage = await browser(r.url);
    await secondPage.api("POST", "/v1/join", {});
    reply = "답: 17 × 23 = 391";
    const done = await (async () => {
      for (let i = 0; i < 100; i++) {
        const { slots } = await secondPage.api("GET", "/v1/open");
        if (slots.length)
          return core.help(slots[0].slotId, {
            api: secondPage.api,
            box: { boxKeys: web.boxKeys, seal: web.seal, open: web.open },
            env: { GROQ_API_KEY: FAKE_KEY },
            settings: second,
            sleep: quick,
            solve: async () => ({ text: reply, inputTokens: 40, outputTokens: 60 }),
          });
        await sleep(30);
      }
      throw new Error("no slot appeared");
    })();
    // core.help returns { tokens: r.tokens, slot: slotId, ... } where r.tokens is what the relay returned
    assert.equal(done.tokens, 100);
    assert.equal(second.used(), 100);
    const answer = await asking;
    assert.equal(answer.text, "답: 17 × 23 = 391");
    assert.deepEqual(answer.review, { ok: true, checked: true, recomputed: true });
    assert.equal(answer.tries, 2);
    assert.deepEqual(solved, ["17 곱하기 23은?"]);
    assert.ok(seen.includes("waiting") && seen.includes("working") && seen.includes("reviewing"));
    // Points: the wrong answer cost nothing, the right one 100.
    assert.equal((await asker.api("GET", "/v1/me")).credits, 900);
    assert.equal((await page.api("GET", "/v1/me")).credits, 1000);
    assert.equal((await secondPage.api("GET", "/v1/me")).credits, 1100);
    // The relay never held the answer in the clear, and nothing of the request is left.
    assert.equal(r.relay.db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n, 0);
  } finally {
    await r.close();
  }
});
