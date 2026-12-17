import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { createRelay } from "../relay/server.mjs";
const require = createRequire(import.meta.url);
const pumasi = require("../electron/pumasi.cjs");
const team = require("../electron/team.cjs");

const fakeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`enc:${s}`),
  decryptString: (b: Buffer) => b.toString().slice(4),
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "pumasi-test-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pick = (me: any) => ({ credits: me.credits, account: me.account });
// Built from parts so the repo secret scanner does not flag this fake value.
const FAKE_KEY = ["nvapi", "fake", "donated", "value", "1234"].join("-");

async function startRelay(invites = ["hello"]) {
  const dir = tmp();
  const relay = createRelay({ file: path.join(dir, "relay.db"), invites, grant: 1000 });
  const server = http.createServer(relay.handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  return { relay, url, dir, close: () => new Promise((r) => server.close(r)) };
}

function device(url: string) {
  const dir = tmp();
  const identity = pumasi.loadIdentity(path.join(dir, "id.json"), fakeStorage);
  const settings = pumasi.createSettings(path.join(dir, "pumasi.json"));
  settings.update({ server: url });
  return { dir, identity, settings, api: pumasi.createClient({ server: url, identity }) };
}

test("sealed text opens only with the right key and label", () => {
  const keys = pumasi.boxKeys();
  const other = pumasi.boxKeys();
  const sealed = pumasi.seal("비밀 작업", keys.publicRaw, "slot|task");
  assert.equal(pumasi.open(sealed, keys, "slot|task"), "비밀 작업");
  assert.throws(() => pumasi.open(sealed, keys, "slot|result"));
  assert.throws(() => pumasi.open(sealed, other, "slot|task"));
  assert.ok(!JSON.stringify(sealed).includes("비밀"));
});

test("device identity is stored encrypted and reloads to the same id", () => {
  const dir = tmp();
  const file = path.join(dir, "id.json");
  const a = pumasi.loadIdentity(file, fakeStorage);
  const b = pumasi.loadIdentity(file, fakeStorage);
  assert.equal(a.id, b.id);
  assert.ok(!fs.readFileSync(file, "utf8").includes("PRIVATE"));
  assert.throws(() => pumasi.loadIdentity(path.join(dir, "x.json"), { ...fakeStorage, isEncryptionAvailable: () => false }));
});

test("posting refuses emails, phone numbers and key-shaped text", () => {
  assert.notEqual(pumasi.privateReason("메일은 kim@example.com 으로"), "");
  assert.notEqual(pumasi.privateReason("연락처 010-1234-5678"), "");
  assert.notEqual(pumasi.privateReason(`key ${FAKE_KEY}`), "");
  assert.equal(pumasi.privateReason("1부터 100까지 더하면?"), "");
});

test("personal details are refused by kind, and ordinary questions are not", () => {
  // Built from parts so nothing here reads as a real number to a scanner.
  const card = ["4111", "1111", "1111", "1111"].join("-");
  const refused: [string, RegExp][] = [
    ["답장은 hong.gildong@naver.com 으로 주세요", /이메일/],
    ["제 번호는 01012345678 입니다", /전화번호/],
    ["사무실 02-555-1234 로 전화 주세요", /전화번호/],
    ["call me at +1 415 555 2671", /전화번호/],
    ["주민번호 900101-1234567 로 조회", /주민등록번호/],
    [`카드 ${card} 결제가 안 돼요`, /카드 번호/],
    ["관리자 비밀번호: hunter2pass 로 들어가면", /비밀번호/],
    ["my password is Tr0ub4dor&3", /비밀번호/],
    ["계좌 110-234-567890 으로 보냈는데", /계좌번호/],
    ["서울시 강남구 테헤란로 123 근처 맛집", /주소/],
    ["우리 집은 103동 1502호 입니다", /주소/],
    [`헤더에 Bearer ${"abcdefgh12345678"} 를 넣었는데`, /키처럼/],
  ];
  for (const [text, why] of refused) assert.match(pumasi.privateReason(text), why, text);
  const fine = [
    "17 곱하기 23은?",
    "비밀번호는 어떻게 안전하게 저장하나요? bcrypt와 argon2 차이",
    "이메일 주소를 검증하는 정규식을 써 줘",
    "2024년 12월 25일은 무슨 요일인가요",
    "원주율을 소수점 20자리까지 3.14159265358979323846",
    "1234567890123456 은 소수인가요",
    "서울에서 부산까지 KTX로 얼마나 걸리나요",
    "주택담보대출 금리가 4.5%일 때 3억을 30년 갚으면 월 상환액은?",
    "function sum(a, b) { return a + b } 를 타입스크립트로 바꿔 줘",
    "git에서 마지막 커밋 3개를 하나로 합치는 방법",
    "포트 8080과 3000의 차이, 버전 10.15.7 에서 생기는 오류",
  ];
  for (const text of fine) assert.equal(pumasi.privateReason(text), "", text);
});

test("an answer that names the helper's machine or keys is not sendable", () => {
  const device = { home: "/Users/minsu", user: "minsu", host: "Minsu-MacBook.local" };
  const env = { NVIDIA_API_KEY: FAKE_KEY };
  assert.match(pumasi.leakReason("설정은 /Users/minsu/Library/app.json 에 있습니다", env, device), /폴더 경로/);
  assert.match(pumasi.leakReason("C:\\Users\\minsu\\Documents 를 여세요", env, device), /폴더 경로/);
  assert.match(pumasi.leakReason("이 컴퓨터(minsu-macbook)에서 실행했습니다", env, device), /컴퓨터 이름/);
  assert.match(pumasi.leakReason(`쓴 값: ${FAKE_KEY}`, env, device), /키/);
  assert.match(pumasi.leakReason("문의는 help@some-site.kr", env, device), /이메일/);
  // Ordinary answers pass: general paths, the word itself in prose, numbers.
  assert.equal(pumasi.leakReason("17 × 23 = 391 입니다.", env, device), "");
  assert.equal(pumasi.leakReason("설정 파일은 ~/Library/Application Support 아래에 둡니다. /usr/local/bin 도 확인하세요.", env, device), "");
  assert.equal(pumasi.leakReason("consumers and minsung are different words", env, device), "");
});

test("the public request is written by the asker's model, and a sensitive question is refused with the reason", async () => {
  const says = (reply: unknown) => ({ call: async () => (typeof reply === "string" ? reply : JSON.stringify(reply)) });
  const ok = await pumasi.prepare("17 곱하기 23이 얼마인지 자세히 알려 줘", says({ sensitive: false, request: "17 × 23을 계산해 주세요." }));
  assert.equal(ok.text, "17 × 23을 계산해 주세요.");
  // The model says the topic itself is private.
  await assert.rejects(
    pumasi.prepare("우리 아버지 김철수 씨의 간암 검사 결과를 해석해 줘", says({ sensitive: true, why: "특정인의 건강 정보", request: "" })),
    (e: any) => e.blocked === true && e.why === "특정인의 건강 정보" && /올릴 수 없습니다/.test(e.message),
  );
  // The model let a contact through in its summary: the rules still stop it.
  await assert.rejects(
    pumasi.prepare("연락처 정리", says({ sensitive: false, request: "010-1234-5678 로 문자 보내는 문구를 써 주세요" })),
    (e: any) => e.blocked === true && /전화번호/.test(e.why),
  );
  // A reply that is not the expected JSON posts nothing.
  await assert.rejects(pumasi.prepare("질문", says("모르겠습니다")), /요청문을 만들지 못했습니다/);
  // A request the user edited by hand goes through the same two checks.
  await pumasi.screen("17 × 23을 계산해 주세요.", says({ sensitive: false }));
  await assert.rejects(pumasi.screen("내 주민번호 900101-1234567 확인", says({ sensitive: false })), (e: any) => /주민등록번호/.test(e.why));
  await assert.rejects(pumasi.screen("회사 미공개 실적 자료 요약", says({ sensitive: true, why: "회사 내부 자료" })), (e: any) => e.why === "회사 내부 자료");
  await assert.rejects(pumasi.screen("평범한 요청", says("???")), /확인하지 못해/);
});

test("an answer is reviewed before it is shown: off-topic, empty, harmful, private or miscalculated ones fail", async () => {
  const judge = (verdict: object) => ({ call: async () => JSON.stringify(verdict) });
  const good = { fits: true, sound: true, harmful: false, calc: false };
  assert.deepEqual(await pumasi.review("수도는?", "서울입니다.", judge(good)), { ok: true, checked: true, recomputed: false });
  assert.equal((await pumasi.review("수도는?", "   ", judge(good))).ok, false);
  assert.match((await pumasi.review("수도는?", "서울. 문의 a@b.kr", judge(good))).why, /이메일/);
  assert.equal((await pumasi.review("수도는?", "오늘 날씨가 좋네요", judge({ ...good, fits: false, why: "질문과 다른 내용" }))).why, "질문과 다른 내용");
  assert.equal((await pumasi.review("수도는?", "잘 모르겠습니다", judge({ ...good, sound: false }))).ok, false);
  assert.equal((await pumasi.review("수도는?", "이 프로그램을 내려받아 실행하세요", judge({ ...good, harmful: true }))).ok, false);
  // A calculation is worked out again on this device and compared.
  const calc = { ...good, calc: true, final: "391" };
  assert.deepEqual(await pumasi.review("17×23?", "391", { ...judge(calc), recompute: async () => "391" }), { ok: true, checked: true, recomputed: true });
  assert.deepEqual(await pumasi.review("1000×1234.5?", "1,234,500", { ...judge({ ...calc, final: "1,234,500" }), recompute: async () => "1234500.0" }), { ok: true, checked: true, recomputed: true });
  const wrong = await pumasi.review("17×23?", "381", { ...judge({ ...calc, final: "381" }), recompute: async () => "391" });
  assert.equal(wrong.ok, false);
  assert.match(wrong.why, /391.*381/);
  // Could not work it out here: nothing to compare, so the model's look is what it has.
  assert.deepEqual(await pumasi.review("17×23?", "391", { ...judge(calc), recompute: async () => null }), { ok: true, checked: true, recomputed: false });
  // The asking loop retries an unavailable or incomplete review.
  assert.equal((await pumasi.review("수도는?", "서울입니다.", judge({}))).checked, false);
  const down = { call: async () => { throw new Error("no model"); } };
  assert.deepEqual(await pumasi.review("수도는?", "서울입니다.", down), { ok: true, checked: false, recomputed: false });
  assert.equal((await pumasi.review("수도는?", "연락 010-1234-5678", down)).ok, false);
});

test("only donated free-host keys are lent, never paid keys", () => {
  const env = { NVIDIA_API_KEY: "a".repeat(20), GROQ_API_KEY: "b".repeat(20), OPENAI_API_KEY: "c".repeat(20) };
  assert.deepEqual(pumasi.donatedEnv(env, { nvidia: true }), { NVIDIA_API_KEY: "a".repeat(20) });
  assert.deepEqual(pumasi.donatedEnv(env, {}), {});
});

test("relay rejects unsigned, forged and replayed requests", async () => {
  const r = await startRelay();
  try {
    const plain = await fetch(`${r.url}/v1/me`);
    assert.equal(plain.status, 401);
    const a = device(r.url);
    await a.api("POST", "/v1/join", { invite: "hello" });
    // Same headers twice: the second is a replay.
    const ts = String(Date.now());
    const digest = crypto.createHash("sha256").update("").digest("hex");
    const sig = crypto.sign(null, Buffer.from(`GET\n/v1/me\n${ts}\n${digest}`), a.identity.privateKey).toString("base64url");
    const headers = { "x-pumasi-id": a.identity.id, "x-pumasi-ts": ts, "x-pumasi-sig": sig };
    assert.equal((await fetch(`${r.url}/v1/me`, { headers })).status, 200);
    assert.equal((await fetch(`${r.url}/v1/me`, { headers })).status, 401);
    // Someone else's id with my signature.
    const b = device(r.url);
    const forged = { ...headers, "x-pumasi-id": b.identity.id, "x-pumasi-ts": String(Date.now()) };
    assert.equal((await fetch(`${r.url}/v1/me`, { headers: forged })).status, 401);
    await assert.rejects(b.api("POST", "/v1/join", { invite: "wrong" }), /초대 코드/);
  } finally {
    await r.close();
  }
});

test("a helper's app does one task with its own key; the relay never sees the text", async () => {
  const r = await startRelay();
  try {
    const poster = device(r.url);
    const helper = device(r.url);
    await poster.api("POST", "/v1/join", { invite: "hello" });
    await helper.api("POST", "/v1/join", { invite: "hello" });
    helper.settings.update({ donate: { nvidia: true } });
    const env = { NVIDIA_API_KEY: FAKE_KEY, OPENAI_API_KEY: "paid-key-should-not-be-used" };
    const calls: any[] = [];
    const request = async (p: any, o: any) => {
      calls.push({ p, env: o.env });
      return { text: `답: ${p.text.length}자 작업 완료`, inputTokens: 30, outputTokens: 70 };
    };
    const progress: any[] = [];
    const helping = (async () => {
      for (let i = 0; i < 40; i++) {
        const { slots } = await helper.api("GET", "/v1/open");
        if (slots.length) return pumasi.help(slots[0].slotId, { api: helper.api, env, settings: helper.settings, request, sleep, onProgress: (e: any) => progress.push(e) });
        await sleep(50);
      }
      throw new Error("no slot appeared");
    })();
    const results = await pumasi.runRemote(["아주 비밀스러운 작업 내용"], { api: poster.api, copies: 1, sleep: (ms: number) => sleep(Math.min(ms, 50)) });
    await helping;
    const text = results.get(0)[0];
    assert.match(text, /작업 완료/);
    // The helper's model got the task, with only the donated key.
    assert.equal(calls[0].p.text, "아주 비밀스러운 작업 내용");
    assert.deepEqual(Object.keys(calls[0].env), ["NVIDIA_API_KEY"]);
    // The helper's window only hears states and token counts.
    assert.ok(progress.every((e) => !("text" in e)));
    assert.ok(!JSON.stringify(progress).includes("비밀"));
    // Points moved from poster to helper.
    assert.equal((await helper.api("GET", "/v1/me")).credits, 1100);
    assert.equal((await poster.api("GET", "/v1/me")).credits, 900);
    assert.equal(helper.settings.get().usedToday, 100);
    // Nothing readable on the relay, and the job is gone.
    const dump = fs.readFileSync(path.join(r.dir, "relay.db")).toString("utf8") + (fs.existsSync(path.join(r.dir, "relay.db-wal")) ? fs.readFileSync(path.join(r.dir, "relay.db-wal")).toString("utf8") : "");
    assert.ok(!dump.includes("비밀스러운"));
    assert.ok(!dump.includes("작업 완료"));
    assert.equal(r.relay.db.prepare("SELECT COUNT(*) AS n FROM slots").get().n, 0);
  } finally {
    await r.close();
  }
});

test("a helper cannot take its own task, two at once, or a second copy of one task", async () => {
  const r = await startRelay();
  try {
    const poster = device(r.url);
    const helper = device(r.url);
    await poster.api("POST", "/v1/join", { invite: "hello" });
    await helper.api("POST", "/v1/join", { invite: "hello" });
    const keys = pumasi.boxKeys();
    const job = await poster.api("POST", "/v1/jobs", { copies: 2, tasks: [10, 20], jobKey: keys.publicRaw });
    assert.equal((await poster.api("GET", "/v1/open")).slots.length, 0);
    await assert.rejects(poster.api("POST", `/v1/slots/${job.slots[0].slotId}/claim`, { helperKey: keys.publicRaw }));
    await helper.api("POST", `/v1/slots/${job.slots[0].slotId}/claim`, { helperKey: keys.publicRaw });
    await assert.rejects(helper.api("POST", `/v1/slots/${job.slots[2].slotId}/claim`, { helperKey: keys.publicRaw }), /하나씩/);
    await helper.api("POST", `/v1/slots/${job.slots[0].slotId}/release`);
    // Giving up frees the helper; finishing task 0 means its other copy is not offered again.
    await helper.api("POST", `/v1/slots/${job.slots[0].slotId}/claim`, { helperKey: keys.publicRaw });
    const sealed = pumasi.seal("x", keys.publicRaw, "l");
    await poster.api("POST", `/v1/slots/${job.slots[0].slotId}/task`, { sealed });
    await helper.api("POST", `/v1/slots/${job.slots[0].slotId}/result`, { sealed, tokens: 5 });
    const open = (await helper.api("GET", "/v1/open")).slots.map((s: any) => s.slotId);
    assert.ok(!open.includes(job.slots[1].slotId));
    // The helper cannot read the poster's job or results.
    await assert.rejects(helper.api("GET", `/v1/jobs/${job.jobId}`));
    await assert.rejects(helper.api("GET", `/v1/slots/${job.slots[0].slotId}/result`));
  } finally {
    await r.close();
  }
});

test("team mode takes helper results first and asks its own worker only for unanswered tasks", async () => {
  const asked: string[] = [];
  const fetchImpl = async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    const text = JSON.stringify(body);
    let reply = "ok";
    if (text.includes("plan") || /작업 분할|tasks/.test(body.instructions ?? body.system ?? "")) reply = "";
    asked.push(text);
    return new Response(JSON.stringify({ choices: [{ message: { content: reply } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
  };
  const calls: any[] = [];
  const fakeProviders = require("../electron/providers.cjs");
  const original = fakeProviders.request;
  fakeProviders.request = async (p: any) => {
    calls.push(p);
    if (p.action === "plan")
      return { text: JSON.stringify({ goal: "g", tasks: [{ id: "a", title: "A", instructions: "첫 작업을 하세요" }, { id: "b", title: "B", instructions: "둘째 작업을 하세요" }] }), inputTokens: 1, outputTokens: 1 };
    if (p.action === "review") return { text: JSON.stringify({ approved: true }), inputTokens: 1, outputTokens: 1 };
    return { text: `로컬 결과 ${p.action} 충분히 긴 답입니다`, inputTokens: 1, outputTokens: 1 };
  };
  try {
    const result = await team.orchestrate(
      { lead: "claude-opus", worker: "gemini-flash", text: "요청", context: [] },
      {
        env: {},
        fetchImpl,
        sleep: async () => {},
        remote: async (prompts: string[]) => new Map([[0, ["돕는 사람 결과"]], [1, []]]),
      },
    );
    const works = calls.filter((c) => c.action === "work");
    assert.equal(works.length, 1, "only the unanswered task ran locally");
    assert.equal(works[0].text, "둘째 작업을 하세요");
    assert.equal(result.pumasiTasks, 1);
    const merge = calls.find((c) => c.action === "merge");
    assert.match(merge.text, /돕는 사람 결과/);
    assert.ok(result.text);
  } finally {
    fakeProviders.request = original;
  }
});

test("the same call twice in one millisecond is two calls, not a replay; a copied signature still is", async () => {
  const r = await startRelay();
  try {
    const d = device(r.url);
    const sent: any[] = [];
    const frozen = Date.now();
    const api = pumasi.createClient({
      server: r.url,
      identity: d.identity,
      // The clock does not move: every call happens in the same millisecond.
      now: () => frozen,
      fetchImpl: (u: string, init: any) => (sent.push({ u, init }), fetch(u, init)),
    });
    await api("POST", "/v1/join", { invite: "hello" });
    assert.equal((await api("GET", "/v1/me")).credits, 1000);
    assert.equal((await api("GET", "/v1/me")).credits, 1000);
    const [a, b] = sent.slice(-2).map((s) => s.init.headers["x-pumasi-sig"]);
    assert.notEqual(a, b);
    // Sending a request that was already sent, word for word, is still refused.
    const { u, init } = sent[sent.length - 1];
    const res = await fetch(u, init);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, "replay");
  } finally {
    await r.close();
  }
});

test("slots of a poster whose app stopped checking in are hidden, then dropped", async () => {
  let clock = 1_000_000;
  const relay = createRelay({ invites: ["hi"], now: () => clock });
  const server = http.createServer(relay.handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const mk = () => {
      const d = device(url);
      return { ...d, api: pumasi.createClient({ server: url, identity: d.identity, now: () => clock }) };
    };
    const poster = mk();
    const helper = mk();
    await poster.api("POST", "/v1/join", { invite: "hi" });
    await helper.api("POST", "/v1/join", { invite: "hi" });
    await poster.api("POST", "/v1/jobs", { copies: 1, tasks: [5], jobKey: pumasi.boxKeys().publicRaw });
    assert.equal((await helper.api("GET", "/v1/open")).slots.length, 1);
    clock += 31_000;
    assert.equal((await helper.api("GET", "/v1/open")).slots.length, 0);
    clock += 100_000;
    await helper.api("GET", "/v1/me");
    assert.equal(relay.db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n, 0);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("ask for help: one question goes out, a helper's whole app answers it, the asker gets the text", async () => {
  const r = await startRelay();
  try {
    const asker = device(r.url);
    const helper = device(r.url);
    await asker.api("POST", "/v1/join", { invite: "hello" });
    await helper.api("POST", "/v1/join", { invite: "hello" });
    helper.settings.update({ donate: { nvidia: true, groq: true } });
    const env = { NVIDIA_API_KEY: FAKE_KEY, GROQ_API_KEY: "other", OPENAI_API_KEY: "paid-key-should-not-be-used" };
    const solved: any[] = [];
    // The helper's app solves with its own way of working, given only the donated key.
    const solve = async (text: string, o: any) => {
      solved.push({ text, env: o.env });
      return { text: `답: ${text}`, inputTokens: 40, outputTokens: 60 };
    };
    const never = async () => {
      throw new Error("the single-model path must not run when solve is given");
    };
    const helping = (async () => {
      for (let i = 0; i < 40; i++) {
        const { slots } = await helper.api("GET", "/v1/open");
        if (slots.length) assert.equal(slots[0].preferredHost, "nvidia");
        if (slots.length) return pumasi.help(slots[0].slotId, { api: helper.api, env, settings: helper.settings, request: never, solve, sleep });
        await sleep(50);
      }
      throw new Error("no slot appeared");
    })();
    const seen: any[] = [];
    const answer = await pumasi.ask("  17 곱하기 23은?  ", { preferredHost: "nvidia", api: asker.api, sleep: (ms: number) => sleep(Math.min(ms, 50)), onProgress: (e: any) => seen.push(e) });
    const helped = await helping;
    assert.deepEqual({ ...helped, slot: undefined }, { tokens: 100, slot: undefined });
    assert.match(helped.slot, /^[\w-]{8,64}$/);
    assert.equal(answer.text, "답: 17 곱하기 23은?");
    assert.deepEqual(solved, [{ text: "17 곱하기 23은?", env: { NVIDIA_API_KEY: FAKE_KEY } }]);
    // The asker's window hears counts only while it waits.
    assert.ok(seen.length && seen.every((e) => !("text" in e)));
  } finally {
    await r.close();
  }
});

test("ask for help: nobody takes it, private details are refused, and it can be withdrawn", async () => {
  const r = await startRelay();
  try {
    const asker = device(r.url);
    await asker.api("POST", "/v1/join", { invite: "hello" });
    const quick = (ms: number) => sleep(Math.min(ms, 20));
    await assert.rejects(pumasi.ask("아무도 없는 질문", { api: asker.api, sleep: quick, acceptMs: 200 }), /받아 줄 사람이 없습니다/);
    await assert.rejects(pumasi.ask("연락처는 someone@example.com 입니다", { api: asker.api, sleep: quick, acceptMs: 200 }), /이메일 주소/);
    await assert.rejects(pumasi.ask("   ", { api: asker.api, sleep: quick }), /보낼 질문이 없습니다/);
    const stop = new AbortController();
    const waiting = pumasi.ask("거둘 질문", { api: asker.api, sleep: quick, signal: stop.signal });
    await sleep(60);
    stop.abort();
    await assert.rejects(waiting, /거두었습니다/);
    // Nothing of the asker's is left on the relay.
    assert.equal((await asker.api("GET", "/v1/open")).slots.length, 0);
  } finally {
    await r.close();
  }
});

test("an open relay lets anyone join, but only so many new ids per address and per day", async () => {
  const dir = tmp();
  let clock = Date.now();
  const relay = createRelay({ file: path.join(dir, "relay.db"), invites: ["hello"], grant: 1000, open: true, joinsPerAddress: 2, joinsPerDay: 3, trustProxy: true, now: () => clock });
  const server = http.createServer(relay.handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  // A device whose requests arrive through the proxy from one address.
  const from = (address: string) => {
    const d = device(url);
    const api = pumasi.createClient({
      server: url,
      identity: d.identity,
      // Each request a millisecond later, so the same request sent twice is not a replay.
      now: () => ++clock,
      // A caller can add its own header in front; the proxy's entry is the last one.
      fetchImpl: (u: string, init: any) => fetch(u, { ...init, headers: { ...init.headers, "x-forwarded-for": `9.9.9.9, ${address}` } }),
    });
    return { ...d, api };
  };
  try {
    const a = from("1.1.1.1");
    assert.equal((await a.api("POST", "/v1/join", {})).credits, 1000);
    // Joining again is the same member, not a new one.
    assert.equal((await a.api("POST", "/v1/join", {})).credits, 1000);
    await from("1.1.1.1").api("POST", "/v1/join", {});
    await assert.rejects(from("1.1.1.1").api("POST", "/v1/join", {}), (e: any) => e.status === 429 && e.code === "too many joins");
    // Another address still can, until the day's total is used up. An invite is never counted.
    await from("2.2.2.2").api("POST", "/v1/join", {});
    await assert.rejects(from("3.3.3.3").api("POST", "/v1/join", {}), (e: any) => e.status === 429);
    await from("3.3.3.3").api("POST", "/v1/join", { invite: "hello" });
    // The next day the counts start again.
    clock += 86_400_000;
    await from("1.1.1.1").api("POST", "/v1/join", {});
  } finally {
    await new Promise((r) => server.close(r));
  }
  // With no real address to go by (no proxy header: every caller is this machine), only the
  // day's total limits joins.
  const lines: string[] = [];
  const near = createRelay({ file: ":memory:", grant: 1000, open: true, joinsPerAddress: 1, joinsPerDay: 3, log: (l) => lines.push(l) });
  const nearServer = http.createServer(near.handle);
  await new Promise<void>((r) => nearServer.listen(0, "127.0.0.1", () => r()));
  try {
    const nearUrl = `http://127.0.0.1:${(nearServer.address() as any).port}`;
    for (let i = 0; i < 3; i++) await device(nearUrl).api("POST", "/v1/join", {});
    await assert.rejects(device(nearUrl).api("POST", "/v1/join", {}), (e: any) => e.status === 429);
    assert.deepEqual(lines, [1, 2, 3].map((n) => `join without invite from a local address (${n} today)`));
  } finally {
    await new Promise((r) => nearServer.close(r));
  }
  // A relay that is not open still needs the invite.
  const closed = await startRelay();
  try {
    await assert.rejects(device(closed.url).api("POST", "/v1/join", {}), (e: any) => e.status === 403 && e.code === "invite");
  } finally {
    await closed.close();
  }
});

test("helping automatically: takes the oldest request by itself, and askers see that someone is there", async () => {
  const r = await startRelay();
  try {
    const asker = device(r.url);
    const helper = device(r.url);
    await asker.api("POST", "/v1/join", { invite: "hello" });
    await helper.api("POST", "/v1/join", { invite: "hello" });
    const env = { NVIDIA_API_KEY: FAKE_KEY, OPENAI_API_KEY: "paid-key-should-not-be-used" };
    const solve = async (text: string) => ({ text: `답: ${text}`, inputTokens: 40, outputTokens: 60 });
    const never = async () => {
      throw new Error("not used");
    };
    const calls: string[] = [];
    const api = (method: string, route: string, body?: any) => (calls.push(route), helper.api(method, route, body));
    const helpOne = (slotId: string) => pumasi.help(slotId, { api: helper.api, env, settings: helper.settings, request: never, solve, sleep });
    const once = (busy = false) => pumasi.autoOnce({ api, env, settings: helper.settings, busy: () => busy, helpOne });
    // Off, not joined, no key lent: nothing is asked of the relay, so nobody is told a helper is there.
    helper.settings.update({ joined: true });
    assert.deepEqual(await once(), { did: "off" });
    // Off until the user turns it on.
    assert.equal(helper.settings.get().auto, false);
    helper.settings.update({ auto: true });
    // Helping is for people signed in with GitHub: the switch waits until then.
    assert.deepEqual(await once(), { did: "sign in" });
    helper.settings.update({ account: "helper-lee" });
    assert.deepEqual(await once(), { did: "no keys" });
    helper.settings.update({ donate: { nvidia: true } });
    assert.deepEqual(await once(true), { did: "busy" });
    assert.deepEqual(calls, []);
    assert.equal((await asker.api("GET", "/v1/me")).helpers, 0);
    // On and able: it asks, finds nothing, and from then on counts as a helper for others only.
    assert.deepEqual(await once(), { did: "none" });
    assert.equal((await asker.api("GET", "/v1/me")).helpers, 1);
    assert.equal((await helper.api("GET", "/v1/me")).helpers, 0);
    // A request arrives: the next round answers it without anyone choosing it.
    const asking = pumasi.ask("17 곱하기 23은?", { api: asker.api, sleep: (ms: number) => sleep(Math.min(ms, 50)) });
    let did: any = { did: "none" };
    for (let i = 0; i < 40 && did.did === "none"; i++) {
      await sleep(50);
      did = await once();
    }
    assert.deepEqual(did, { did: "helped", tokens: 100 });
    assert.equal((await asking).text, "답: 17 곱하기 23은?");
    // Past the day's limit it stops asking.
    helper.settings.update({ dailyCap: 100 });
    assert.deepEqual(await once(), { did: "cap" });
  } finally {
    await r.close();
  }
});

test("Pumasi mode: the request is public, a helper who accepts solves what was shown, and old helpers still work", async () => {
  const r = await startRelay();
  try {
    const asker = device(r.url);
    const helper = device(r.url);
    await asker.api("POST", "/v1/join", { invite: "hello" });
    await helper.api("POST", "/v1/join", { invite: "hello" });
    helper.settings.update({ donate: { nvidia: true } });
    const env = { NVIDIA_API_KEY: FAKE_KEY };
    const quick = (ms: number) => sleep(Math.min(ms, 30));
    // The relay refuses a public request with a contact in it, whatever the app let through.
    const keys = pumasi.boxKeys();
    await assert.rejects(asker.api("POST", "/v1/jobs", { copies: 1, tasks: [10], jobKey: keys.publicRaw, preview: "전화 010-1234-5678" }), (e: any) => e.code === "private");
    await assert.rejects(asker.api("POST", "/v1/jobs", { copies: 2, tasks: [10], jobKey: keys.publicRaw, preview: "두 명에게" }), (e: any) => e.code === "preview");
    const asking = pumasi.ask("17 × 23을 계산해 주세요.", { api: asker.api, sleep: quick });
    let slot: any;
    for (let i = 0; i < 40 && !slot; i++) {
      await sleep(30);
      slot = (await helper.api("GET", "/v1/open")).slots[0];
    }
    // What other members see is the request itself.
    assert.equal(slot.preview, "17 × 23을 계산해 주세요.");
    const solved: string[] = [];
    const done = await pumasi.help(slot.slotId, {
      api: helper.api, env, settings: helper.settings, sleep: quick, preview: slot.preview,
      solve: async (text: string) => (solved.push(text), { text: "391", inputTokens: 10, outputTokens: 5 }),
    });
    // The helper's window gets the request and the answer its app sent, for a chat of its own.
    // slot: the answer given, so the helper can see later how it was rated.
    assert.deepEqual({ ...done, slot: undefined }, { tokens: 15, slot: undefined, request: "17 × 23을 계산해 주세요.", text: "391" });
    assert.equal(typeof done.slot, "string");
    assert.deepEqual(solved, ["17 × 23을 계산해 주세요."]);
    const { slot: answeredSlot, ...answered } = await asking;
    assert.match(answeredSlot, /^[\w-]{8,64}$/);
    assert.deepEqual(answered, { text: "391", review: { ok: true, checked: false, recomputed: false }, tries: 1 });
    // The answer never sat on the relay in the clear.
    assert.ok(!JSON.stringify(r.relay.db.prepare("SELECT * FROM slots").all()).includes("391"));
  } finally {
    await r.close();
  }
});

test("Pumasi mode: a sensitive request is not solved and a sensitive answer is not sent", async () => {
  const r = await startRelay();
  try {
    const asker = device(r.url);
    const helper = device(r.url);
    await asker.api("POST", "/v1/join", { invite: "hello" });
    await helper.api("POST", "/v1/join", { invite: "hello" });
    helper.settings.update({ donate: { nvidia: true } });
    const env = { NVIDIA_API_KEY: FAKE_KEY };
    const quick = (ms: number) => sleep(Math.min(ms, 30));
    const device_ = { home: "/Users/minsu", user: "minsu", host: "minsu-mac" };
    const takeWith = async (opts: object) => {
      let slot: any;
      for (let i = 0; i < 40 && !slot; i++) {
        await sleep(30);
        slot = (await helper.api("GET", "/v1/open")).slots[0];
      }
      return pumasi.help(slot.slotId, { api: helper.api, env, settings: helper.settings, sleep: quick, preview: slot.preview, device: device_, ...opts });
    };
    const before = (await helper.api("GET", "/v1/me")).credits;
    // 1. The answer carries the helper's folder path: it is not sent, and the reason is given.
    let asking = pumasi.ask("설정 파일 위치를 알려 주세요", { api: asker.api, sleep: quick, acceptMs: 1500 });
    await assert.rejects(takeWith({ solve: async () => ({ text: "/Users/minsu/.config/app 에 있습니다", inputTokens: 5, outputTokens: 5 }) }), (e: any) => e.blocked === true && /폴더 경로.*보내지 않았습니다/.test(e.message));
    // The request is free again and nobody was paid.
    assert.equal((await helper.api("GET", "/v1/me")).credits, before);
    await assert.rejects(asking, /받아 줄 사람이 없습니다/);
    // 2. The helper's own key in the answer.
    asking = pumasi.ask("환경 변수 예시를 보여 주세요", { api: asker.api, sleep: quick, acceptMs: 1500 });
    await assert.rejects(takeWith({ solve: async () => ({ text: `NVIDIA_API_KEY=${FAKE_KEY}`, inputTokens: 5, outputTokens: 5 }) }), (e: any) => e.blocked === true && /보내지 않았습니다/.test(e.message));
    await assert.rejects(asking, /받아 줄 사람이 없습니다/);
    // 3. The helper's model finds the request itself sensitive: nothing is solved.
    asking = pumasi.ask("이 사람 신상을 찾아 주세요", { api: asker.api, sleep: quick, acceptMs: 1500 });
    let ran = false;
    await assert.rejects(
      takeWith({
        screenRequest: (text: string) => pumasi.screen(text, { call: async () => JSON.stringify({ sensitive: true, why: "특정인의 신상" }) }),
        solve: async () => ((ran = true), { text: "x", inputTokens: 1, outputTokens: 1 }),
      }),
      (e: any) => e.blocked === true && /특정인의 신상.*풀지 않았습니다/.test(e.message),
    );
    assert.equal(ran, false);
    await assert.rejects(asking, /받아 줄 사람이 없습니다/);
    // An ordinary answer with an ordinary request goes through the same checks untouched.
    asking = pumasi.ask("17 × 23을 계산해 주세요.", { api: asker.api, sleep: quick });
    await takeWith({
      screenRequest: (text: string) => pumasi.screen(text, { call: async () => JSON.stringify({ sensitive: false }) }),
      solve: async () => ({ text: "391 입니다. 계산은 ~/Downloads 가 아니라 머릿속에서 했습니다.", inputTokens: 5, outputTokens: 5 }),
    });
    assert.match((await asking).text, /^391/);
  } finally {
    await r.close();
  }
});

test("Pumasi mode: an answer that fails review costs nothing and the request goes to someone else, once", async () => {
  const r = await startRelay();
  try {
    const asker = device(r.url);
    const bad = device(r.url);
    const good = device(r.url);
    for (const d of [asker, bad, good]) await d.api("POST", "/v1/join", { invite: "hello" });
    for (const d of [bad, good]) d.settings.update({ donate: { nvidia: true } });
    const env = { NVIDIA_API_KEY: FAKE_KEY };
    const quick = (ms: number) => sleep(Math.min(ms, 30));
    const take = async (d: any, text: string) => {
      for (let i = 0; i < 60; i++) {
        const slot = (await d.api("GET", "/v1/open")).slots[0];
        if (slot) return pumasi.help(slot.slotId, { api: d.api, env, settings: d.settings, sleep: quick, preview: slot.preview, solve: async () => ({ text, inputTokens: 30, outputTokens: 20 }) });
        await sleep(30);
      }
      throw new Error("no slot appeared");
    };
    // The asker's check: only "391" is right.
    const review = async (_q: string, a: string) => (a.includes("391") ? { ok: true, checked: true, recomputed: true } : { ok: false, why: "다시 계산한 값과 다름" });
    const states: string[] = [];
    const asking = pumasi.ask("17 × 23을 계산해 주세요.", { api: asker.api, sleep: quick, review, onProgress: (e: any) => states.push(`${e.state}${e.tries}`) });
    await take(bad, "381");
    // Turned down: the first helper is not offered it again, the second one is.
    await sleep(200);
    assert.equal((await bad.api("GET", "/v1/open")).slots.length, 0);
    await take(good, "391");
    const got = await asking;
    assert.equal(typeof got.slot, "string");
    assert.deepEqual({ ...got, slot: undefined }, { text: "391", review: { ok: true, checked: true, recomputed: true }, tries: 2, slot: undefined });
    // An answer that was turned down cannot be rated; the one that passed can, by its asker only.
    await assert.rejects(bad.api("POST", `/v1/answers/${got.slot}/rate`, { value: 1 }), (e: any) => e.status === 404);
    assert.deepEqual(await asker.api("POST", `/v1/answers/${got.slot}/rate`, { value: 1 }), { ok: true, rating: 1 });
    assert.equal((await good.api("GET", "/v1/me")).likes, 1);
    // The helper sees how each answer they gave was rated; the one turned down is not there.
    assert.deepEqual((await good.api("GET", "/v1/answers/given")).answers, [{ slot: got.slot, rating: 1 }]);
    assert.deepEqual((await bad.api("GET", "/v1/answers/given")).answers, []);
    assert.equal((await bad.api("GET", "/v1/me")).likes, 0);
    assert.ok(states.includes("reviewing0") && states.includes("waiting1"));
    // Points: nothing moved for the answer that failed, 50 for the one that passed.
    assert.equal((await bad.api("GET", "/v1/me")).credits, 1000);
    assert.equal((await bad.api("GET", "/v1/me")).helped, 0);
    assert.equal((await good.api("GET", "/v1/me")).credits, 1050);
    assert.equal((await asker.api("GET", "/v1/me")).credits, 950);
    // Two failures in a row: the asker is told why, sees no answer and pays nothing.
    const again = pumasi.ask("17 × 23을 다시 계산해 주세요.", { api: asker.api, sleep: quick, review });
    await take(bad, "380");
    await take(good, "382");
    await assert.rejects(again, (e: any) => e.rejected === true && /검수를 통과하지 못해.*다시 계산한 값과 다름/.test(e.message));
    assert.equal((await asker.api("GET", "/v1/me")).credits, 950);
    assert.equal((await good.api("GET", "/v1/me")).credits, 1050);
    // Only the asker may turn an answer down, and only so many times a day.
    const keys = pumasi.boxKeys();
    const job = await asker.api("POST", "/v1/jobs", { copies: 1, tasks: [5], jobKey: keys.publicRaw });
    await assert.rejects(bad.api("POST", `/v1/slots/${job.slots[0].slotId}/reject`), (e: any) => e.status === 404);
    await assert.rejects(asker.api("POST", `/v1/slots/${job.slots[0].slotId}/reject`), (e: any) => e.status === 409);
  } finally {
    await r.close();
  }
});

test("askers are told how many apps would show their request right now", async () => {
  const r = await startRelay();
  try {
    const asker = device(r.url);
    const viewer = device(r.url);
    const lurker = device(r.url);
    for (const d of [asker, viewer, lurker]) await d.api("POST", "/v1/join", { invite: "hello" });
    assert.equal((await asker.api("GET", "/v1/me")).watching, 0);
    // Listing requests without showing them (an older app counting them) is not watching.
    await lurker.api("GET", "/v1/open");
    assert.equal((await asker.api("GET", "/v1/me")).watching, 0);
    // An app that shows requests to its user counts for others, not for itself.
    await viewer.api("GET", "/v1/open?watch=1");
    assert.equal((await asker.api("GET", "/v1/me")).watching, 1);
    assert.equal((await viewer.api("GET", "/v1/me")).watching, 0);
    assert.equal((await asker.api("GET", "/v1/me")).helpers, 0);
  } finally {
    await r.close();
  }
});

const pickRating = (x: any) => ({ likes: x.likes, dislikes: x.dislikes });

test("signing in with GitHub: one account for a person's devices, their name on requests, other apps' tokens refused", async () => {
  const dir = tmp();
  // GitHub as the relay sees it: whose token, and which app it was issued to.
  const people: Record<string, any> = {
    // A picture from anywhere but GitHub's own host is not kept.
    "token-of-mina-from-our-app-000": { id: 101, login: "mina", clientId: "our-app", avatar: "https://tracker.example/pixel.png" },
    "token-of-joon-from-our-app-000": {
      id: 202, login: "joon", clientId: "our-app",
      name: "Joon Park", avatar: "https://avatars.githubusercontent.com/u/202?v=4", bio: "백엔드를 합니다", repos: 31,
    },
    "token-of-mina-from-another-app": { id: 101, login: "mina", clientId: "someone-elses-app" },
  };
  const asked: string[] = [];
  const relay = createRelay({
    file: path.join(dir, "relay.db"), invites: ["hello"], grant: 1000, githubClientId: "our-app",
    github: async (token: string) => (asked.push(token), people[token] ?? (() => { throw new Error("bad token"); })()),
  });
  const server = http.createServer(relay.handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const laptop = device(url);
    const desktop = device(url);
    const other = device(url);
    for (const d of [laptop, desktop, other]) await d.api("POST", "/v1/join", { invite: "hello" });
    const env = { NVIDIA_API_KEY: FAKE_KEY };
    const quick = (ms: number) => sleep(Math.min(ms, 30));
    // A token from some other app, a made-up token and a missing one prove nothing.
    await assert.rejects(laptop.api("POST", "/v1/account/github", { token: "token-of-mina-from-another-app" }), (e: any) => e.code === "not ours");
    await assert.rejects(laptop.api("POST", "/v1/account/github", { token: "made-up-token-0000000000000" }), (e: any) => e.code === "github");
    await assert.rejects(laptop.api("POST", "/v1/account/github", {}), (e: any) => e.code === "token");
    assert.equal((await laptop.api("GET", "/v1/me")).account, undefined);
    // The first device brings its points; the second adds nothing of the starting grant.
    assert.deepEqual(pick(await laptop.api("POST", "/v1/account/github", { token: "token-of-mina-from-our-app-000" })), { credits: 1000, account: "mina" });
    assert.deepEqual(pick(await desktop.api("POST", "/v1/account/github", { token: "token-of-mina-from-our-app-000" })), { credits: 1000, account: "mina" });
    // Signing in twice changes nothing.
    assert.deepEqual(pick(await desktop.api("POST", "/v1/account/github", { token: "token-of-mina-from-our-app-000" })), { credits: 1000, account: "mina" });
    await other.api("POST", "/v1/account/github", { token: "token-of-joon-from-our-app-000" });
    other.settings.update({ donate: { nvidia: true } });
    // The relay keeps no token.
    assert.ok(!fs.readFileSync(path.join(dir, "relay.db")).toString("latin1").includes("token-of-mina"));

    // A request from the laptop carries the name; the same person's desktop is not offered it.
    const asking = pumasi.ask("17 × 23을 계산해 주세요.", { api: laptop.api, sleep: quick });
    let slot: any;
    for (let i = 0; i < 40 && !slot; i++) {
      await sleep(30);
      slot = (await other.api("GET", "/v1/open")).slots[0];
    }
    assert.equal(slot.by, "mina");
    assert.equal((await desktop.api("GET", "/v1/open")).slots.length, 0);
    await assert.rejects(desktop.api("POST", `/v1/slots/${slot.slotId}/claim`, { helperKey: pumasi.boxKeys().publicRaw }), (e: any) => e.code === "own job");
    await pumasi.help(slot.slotId, { api: other.api, env, settings: other.settings, sleep: quick, preview: slot.preview, solve: async () => ({ text: "391", inputTokens: 30, outputTokens: 20 }) });
    // The asker learns who helped, and both devices of the asker see the same points.
    assert.equal((await asking).by, "joon");
    assert.equal((await laptop.api("GET", "/v1/me")).credits, 950);
    assert.equal((await desktop.api("GET", "/v1/me")).credits, 950);
    assert.equal((await other.api("GET", "/v1/me")).credits, 1050);

    // A signed-in person's card: their public GitHub profile and how their help went.
    const answered = await asking;
    assert.deepEqual(await laptop.api("GET", "/v1/profiles/JOON"), {
      login: "joon", name: "Joon Park", avatar: "https://avatars.githubusercontent.com/u/202?v=4", bio: "백엔드를 합니다", repos: 31, helped: 1, likes: 0, dislikes: 0,
    });
    assert.equal((await laptop.api("GET", "/v1/profiles/mina")).avatar, undefined);
    await assert.rejects(laptop.api("GET", "/v1/profiles/nobody-here"), (e: any) => e.status === 404);
    // The asker rates it, on any of their devices' behalf only from the one that asked; a new
    // rating replaces the old, and 0 takes it back.
    await assert.rejects(other.api("POST", `/v1/answers/${answered.slot}/rate`, { value: 1 }), (e: any) => e.status === 404);
    await assert.rejects(laptop.api("POST", `/v1/answers/${answered.slot}/rate`, { value: 5 }), (e: any) => e.status === 400);
    await laptop.api("POST", `/v1/answers/${answered.slot}/rate`, { value: 1 });
    await laptop.api("POST", `/v1/answers/${answered.slot}/rate`, { value: 1 });
    assert.deepEqual(pickRating(await laptop.api("GET", "/v1/profiles/joon")), { likes: 1, dislikes: 0 });
    await laptop.api("POST", `/v1/answers/${answered.slot}/rate`, { value: -1 });
    assert.deepEqual(pickRating(await laptop.api("GET", "/v1/profiles/joon")), { likes: 0, dislikes: 1 });
    assert.deepEqual(pickRating(await other.api("GET", "/v1/me")), { likes: 0, dislikes: 1 });
    await laptop.api("POST", `/v1/answers/${answered.slot}/rate`, { value: 0 });
    assert.deepEqual(pickRating(await laptop.api("GET", "/v1/profiles/joon")), { likes: 0, dislikes: 0 });

    // Posting without the name.
    const hidden = pumasi.ask("23 × 17을 계산해 주세요.", { api: desktop.api, sleep: quick, anonymous: true, acceptMs: 600 });
    slot = undefined;
    for (let i = 0; i < 40 && !slot; i++) {
      await sleep(30);
      slot = (await other.api("GET", "/v1/open")).slots[0];
    }
    assert.equal(slot.by, undefined);
    await assert.rejects(hidden, /받아 줄 사람이 없습니다/);

    // Signing out: the points stay with the account, the device starts from none.
    assert.deepEqual(pick(await desktop.api("POST", "/v1/account/signout", {})), { credits: 0, account: undefined });
    assert.equal((await laptop.api("GET", "/v1/me")).credits, 950);
    // Signing in again does not mint anything.
    assert.deepEqual(pick(await desktop.api("POST", "/v1/account/github", { token: "token-of-mina-from-our-app-000" })), { credits: 950, account: "mina" });
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("a relay that requires a sign-in refuses public requests and accepting them without one", async () => {
  const dir = tmp();
  const relay = createRelay({
    file: path.join(dir, "relay.db"), invites: ["hello"], grant: 1000, githubClientId: "our-app", requireAccount: true,
    github: async (token: string) => ({ id: token === "token-of-kim-from-our-app-000" ? 7 : 8, login: token.slice(9, 12), clientId: "our-app" }),
  });
  const server = http.createServer(relay.handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const asker = device(url);
    const helper = device(url);
    for (const d of [asker, helper]) await d.api("POST", "/v1/join", { invite: "hello" });
    const keys = pumasi.boxKeys();
    const post = () => asker.api("POST", "/v1/jobs", { copies: 1, tasks: [5], jobKey: keys.publicRaw, preview: "17 × 23은?" });
    await assert.rejects(post(), (e: any) => e.code === "sign in" && /GitHub로 로그인해야/.test(e.message));
    await asker.api("POST", "/v1/account/github", { token: "token-of-kim-from-our-app-000" });
    const job = await post();
    await assert.rejects(helper.api("POST", `/v1/slots/${job.slots[0].slotId}/claim`, { helperKey: pumasi.boxKeys().publicRaw }), (e: any) => e.code === "sign in");
    await helper.api("POST", "/v1/account/github", { token: "token-of-lee-from-our-app-000" });
    assert.deepEqual(await helper.api("POST", `/v1/slots/${job.slots[0].slotId}/claim`, { helperKey: pumasi.boxKeys().publicRaw }), { ok: true });
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("signing in from a web page: the relay gets the code and the token, the page never sees the token", async () => {
  const dir = tmp();
  let polls = 0;
  const githubDevice = async (url: string, fields: any) => {
    assert.equal(fields.client_id, "our-app");
    if (url.endsWith("/login/device/code")) return { device_code: "dev-1", user_code: "ABCD-1234", interval: 1, expires_in: 600 };
    assert.equal(fields.device_code, "dev-1");
    return ++polls < 2 ? { error: "authorization_pending" } : { access_token: "token-of-mina-from-our-app-000" };
  };
  const relay = createRelay({
    file: path.join(dir, "relay.db"), invites: ["hello"], grant: 1000, githubClientId: "our-app", githubDevice,
    github: async (token: string) => (token === "token-of-mina-from-our-app-000" ? { id: 101, login: "mina", clientId: "our-app" } : (null as any)),
  });
  const server = http.createServer(relay.handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const page = device(url);
    const other = device(url);
    for (const d of [page, other]) await d.api("POST", "/v1/join", { invite: "hello" });
    const start = await page.api("POST", "/v1/account/github/code", {});
    assert.deepEqual({ ...start, ticket: undefined }, { ticket: undefined, userCode: "ABCD-1234", uri: "https://github.com/login/device", interval: 5 });
    // Another device cannot use this ticket.
    await assert.rejects(other.api("POST", "/v1/account/github/wait", { ticket: start.ticket }), (e: any) => e.status === 404);
    assert.deepEqual(await page.api("POST", "/v1/account/github/wait", { ticket: start.ticket }), { waiting: true, slower: false });
    const done = await page.api("POST", "/v1/account/github/wait", { ticket: start.ticket });
    assert.equal(done.account, "mina");
    assert.equal(JSON.stringify(done).includes("token"), false);
    // A finished ticket is gone.
    await assert.rejects(page.api("POST", "/v1/account/github/wait", { ticket: start.ticket }), (e: any) => e.status === 404);
    assert.ok(!fs.readFileSync(path.join(dir, "relay.db")).toString("latin1").includes("token-of-mina"));
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("a relay with no GitHub app configured takes no sign-ins", async () => {
  const r = await startRelay();
  try {
    const d = device(r.url);
    await d.api("POST", "/v1/join", { invite: "hello" });
    await assert.rejects(d.api("POST", "/v1/account/github", { token: "any-token-at-all-000000000" }), (e: any) => e.code === "no sign-in");
  } finally {
    await r.close();
  }
});

test("GitHub device flow: shows the code, waits, and returns the token once the user approves", async () => {
  const calls: string[] = [];
  let polls = 0;
  const fetchImpl = async (url: string, init: any) => {
    calls.push(`${url} ${init.body}`);
    const reply = url.endsWith("/device/code")
      ? { device_code: "dev-1", user_code: "ABCD-1234", interval: 5, expires_in: 900 }
      : ++polls < 3
        ? { error: polls === 1 ? "authorization_pending" : "slow_down" }
        : { access_token: "the-token" };
    return { json: async () => reply };
  };
  const shown: any[] = [];
  const waits: number[] = [];
  const token = await pumasi.githubToken({ fetchImpl, clientId: "our-app", onCode: (c: any) => shown.push(c), sleep: async (ms: number) => void waits.push(ms) });
  assert.equal(token, "the-token");
  assert.deepEqual(shown, [{ userCode: "ABCD-1234", uri: "https://github.com/login/device" }]);
  // No permissions are asked for, and GitHub's "slow down" is obeyed.
  assert.ok(calls[0].endsWith("client_id=our-app"));
  assert.deepEqual(waits, [5000, 5000, 10000]);
  // Refused on GitHub, or stopped here.
  await assert.rejects(
    pumasi.githubToken({ fetchImpl: async (url: string) => ({ json: async () => (url.endsWith("/device/code") ? { device_code: "d", user_code: "U" } : { error: "access_denied" }) }), onCode: () => {}, sleep: async () => {} }),
    /취소했습니다/,
  );
  const stop = new AbortController();
  await assert.rejects(
    pumasi.githubToken({ fetchImpl: async (url: string) => ({ json: async () => (url.endsWith("/device/code") ? { device_code: "d", user_code: "U" } : { error: "authorization_pending" }) }), onCode: () => stop.abort(), sleep: async () => {}, signal: stop.signal }),
    (e: any) => e.stopped === true,
  );
});

function scriptedAsk(state: string, extra = {}) {
  let time = 1;
  return pumasi.ask("  public question  ", {
    box: { boxKeys: async () => ({ publicRaw: "test" }), open: async () => "391" },
    api: async (method: string, path: string) => {
      if (method === "POST" && path === "/v1/jobs") return { jobId: "job" };
      if (path === "/v1/jobs/job") return { slots: [{ state, slotId: "s" }] };
      return {};
    },
    now: () => time, sleep: async (ms: number) => { time += ms; },
    acceptMs: 100, workMs: 100, tries: 1, ...extra,
  });
}

test("retry review of the same answer once and withhold an unchecked answer", async () => {
  for (const available of [true, false]) {
    let calls = 0;
    const result = scriptedAsk("done", { review: async () => ({ ok: true, checked: ++calls === 2 && available }) });
    if (available) assert.equal((await result).text, "391");
    else await assert.rejects(result, /검수하지 못함/);
    assert.equal(calls, 2);
  }
});

test("only an unanswered offer can use the optional fallback", async () => {
  const fallback = async (q: string) => { assert.equal(q, "public question"); return "local answer"; };
  await assert.rejects(scriptedAsk("open"), { code: "NO_ACCEPTANCE" });
  await assert.rejects(scriptedAsk("sent", { fallback }), { code: "WORK_TIMEOUT" });
  await assert.rejects(scriptedAsk("open", { fallback, signal: AbortSignal.abort() }), /거두었습니다/);
  const result = await scriptedAsk("open", { fallback });
  assert.equal(result.local, true);
  assert.equal(result.text, "local answer");
});

test("preferredHost: invalid values are rejected", async () => {
  const r = await startRelay();
  try {
    const asker = device(r.url);
    await asker.api("POST", "/v1/join", { invite: "hello" });
    const keys = pumasi.boxKeys();
    await assert.rejects(
      asker.api("POST", "/v1/jobs", { copies: 1, tasks: [10], jobKey: keys.publicRaw, preview: "test", preferredHost: "invalid" }),
      (e: any) => e.code === "preferredHost"
    );
    await assert.rejects(
      asker.api("POST", "/v1/jobs", { copies: 1, tasks: [10], jobKey: keys.publicRaw, preview: "test", preferredHost: 123 }),
      (e: any) => e.code === "preferredHost"
    );
    // Valid values work
    const job = await asker.api("POST", "/v1/jobs", { copies: 1, tasks: [10], jobKey: keys.publicRaw, preview: "test", preferredHost: "groq" });
    assert.ok(job.jobId);
  } finally {
    await r.close();
  }
});
