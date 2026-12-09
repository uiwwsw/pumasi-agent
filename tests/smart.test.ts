import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { run, splitByHeadings, readTriage, partPrompt, sameResult, shownOnly, EFFORT_OUTPUT } = require("../electron/smart.cjs");
const { createStatsStore } = require("../electron/worker-stats.cjs");

const env = { NVIDIA_API_KEY: "k", AURORA_OLLAMA: "0" };
const reply = (text: string, usage = { prompt_tokens: 5, completion_tokens: 7 }) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content: text }, finish_reason: "stop" }], usage }),
});
/** A fake provider: `answer(kind, userText, model)` decides each reply; every call is recorded. */
// slow: how many milliseconds a reply of that kind takes. A call stopped meanwhile never replies.
function world(answer: (kind: string, user: string, model: string) => string, slow: (kind: string) => number = () => 0) {
  const calls: { kind: string; user: string; model: string; max: number }[] = [];
  const fetchImpl = async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    const system = String(body.messages?.[0]?.content ?? "");
    const user = String(body.messages?.at(-1)?.content ?? "");
    const kind = system.includes("You decide how a request should be worked on")
      ? "triage"
      : system.includes("You check another model")
        ? "check"
        : "answer";
    calls.push({ kind, user, model: body.model, max: body.max_tokens });
    const ms = slow(kind);
    if (ms) await new Promise((r) => setTimeout(r, ms));
    if (init.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return reply(answer(kind, user, body.model));
  };
  const io = { env, fetchImpl, stats: createStatsStore(), sleep: async () => {} };
  return { calls, io };
}
const long = (s: string) => `${s} `.repeat(12);

test("numbered headings split a request with no model call; a plain list is left alone", () => {
  const s = splitByHeadings("모두 풀어 주세요. 답은 한 줄로.\n\n## 문제 1\n" + long("첫째") + "\n\n## 문제 2\n" + long("둘째"));
  assert.equal(s.shared, "모두 풀어 주세요. 답은 한 줄로.");
  assert.deepEqual(s.parts.map((p: any) => p.title), ["문제 1", "문제 2"]);
  assert.ok(s.parts[1].text.startsWith("## 문제 2\n둘째"));
  assert.equal(splitByHeadings("1. 설치한다\n2. 실행한다\n3. 확인한다"), null);
  assert.equal(splitByHeadings("## 문제 1\n" + long("하나뿐")), null);
  // Numbers out of order are not a list of parts.
  assert.equal(splitByHeadings("Question 2\n" + long("a") + "\nQuestion 5\n" + long("b")), null);
});

test("a routing reply becomes line ranges of the original; anything malformed means direct", () => {
  const text = "공통 지시\nA 첫 줄\nA 둘째 줄\nB 첫 줄";
  const ok = readTriage(
    JSON.stringify({ mode: "split", effort: "high", shared: [[1, 1]], parts: [{ title: "A", lines: [2, 3], note: "A의 답" }, { title: "B", lines: [4, 4] }] }),
    text,
  );
  assert.equal(ok.mode, "split");
  assert.equal(ok.shared, "공통 지시");
  assert.equal(ok.parts[0].text, "A 첫 줄\nA 둘째 줄");
  assert.equal(partPrompt(ok.shared, ok.parts[0]), "공통 지시\n\nA 첫 줄\nA 둘째 줄\n\n(A의 답)");
  // Overlapping or out-of-range parts, one part, or no JSON: answer directly.
  for (const bad of [
    { mode: "split", parts: [{ lines: [1, 3] }, { lines: [3, 4] }] },
    { mode: "split", parts: [{ lines: [1, 9] }, { lines: [2, 2] }] },
    { mode: "split", parts: [{ lines: [1, 4] }] },
    { mode: "weird" },
  ])
    assert.equal(readTriage(JSON.stringify(bad), text).mode, "direct");
  assert.equal(readTriage("not json", text).mode, "direct");
  // "roles" (answer, then a check by another model) is gone: it is one model answering.
  assert.equal(readTriage(JSON.stringify({ mode: "roles", effort: "high" }), text).mode, "direct");
  // One piece of work is checked by a second model only when it is worth checking.
  assert.equal(readTriage(JSON.stringify({ mode: "roles", effort: "low" }), text).mode, "direct");
});

test("split: each part goes out word for word, at once, with no routing, review or merge call", async () => {
  const text = "답은 `정답 N: X`로.\n\n## 문제 1\n" + long("사과 수를 구하라") + "\n\n## 문제 2\n" + long("배 수를 구하라");
  const w = world((_k, user) => (user.includes("사과") ? "풀이…\n정답 1: 3" : "풀이…\n정답 2: 5"));
  const events: any[] = [];
  const r = await run({ text, context: [], model: "nvidia/nemotron-3.5-super-vl-120b-a12b" }, { ...w.io, onProgress: (e: any) => events.push(e) });
  assert.equal(r.mode, "split");
  assert.equal(r.routedBy, "rules");
  assert.deepEqual(w.calls.map((c) => c.kind), ["answer", "answer"]);
  // The model reads the shared line and its own problem exactly as written, and nothing of the other.
  const first = w.calls.find((c) => c.user.includes("사과"))!;
  assert.ok(first.user.startsWith("답은 `정답 N: X`로.\n\n## 문제 1\n사과 수를 구하라"));
  assert.ok(!first.user.includes("배 수"));
  assert.equal(first.max, 32000);
  assert.match(r.text, /### 문제 1\n\n풀이…\n정답 1: 3\n\n### 문제 2\n\n풀이…\n정답 2: 5/);
  // Each finished part is reported with its text, so the window can show it before the rest.
  assert.equal(events.filter((e) => e.stage === "part" && e.state === "done" && e.text).length, 2);
  assert.deepEqual(r.usage.route, { in: 0, out: 0 });
  assert.deepEqual(r.usage.work, { in: 10, out: 14 });
});

test("a short question is answered directly with no routing call, and streams", async () => {
  const w = world(() => "서울입니다.");
  const r = await run({ text: "한국의 수도는?", context: [], model: "auto-free" }, w.io);
  assert.equal(r.mode, "direct");
  assert.deepEqual(w.calls.map((c) => c.kind), ["answer"]);
  assert.equal(r.text, "서울입니다.");
});

test("a long request is looked at by a fast model while the answer is already under way", async () => {
  const text = [long("다음 두 문서를 각각 요약해 주세요."), "", long("문서 가: 봄에 대한 글"), "", long("문서 나: 겨울에 대한 글")].join("\n");
  const split = JSON.stringify({ mode: "split", effort: "low", shared: [[1, 1]], parts: [{ title: "가", lines: [3, 3], note: "요약" }, { title: "나", lines: [5, 5], note: "요약" }] });
  const answers = (kind: string, user: string) =>
    kind === "triage" ? split : user.includes("문서 가") && user.includes("문서 나") ? "둘 다 요약입니다. ".repeat(4) : user.includes("봄") ? "봄 요약입니다. ".repeat(4) : "겨울 요약입니다. ".repeat(4);

  // The look comes back first and says "several separate jobs": the answer under way is dropped,
  // what it streamed is cleared, and the parts start. A skipped part costs nothing.
  const w = world(answers, (kind) => (kind === "answer" ? 40 : 5));
  const deltas: string[] = [];
  const events: any[] = [];
  const r = await run(
    { text, context: [], model: "auto-free" },
    { ...w.io, skipped: (id: string) => id === "p2", onDelta: (t: string) => deltas.push(t), onProgress: (e: any) => events.push(e) },
  );
  // The first call is the answer itself, to the request as written: nobody waited for the look.
  assert.deepEqual(w.calls.slice(0, 2).map((c) => c.kind), ["answer", "triage"]);
  assert.equal(w.calls[0].user, text);
  assert.equal(w.calls[1].model, "nvidia/nemotron-3.5-lightning-30b-a3b");
  assert.ok(w.calls[1].user.startsWith("1| 다음 두 문서를"));
  // After the look: one call for the part that was not skipped, with the room its effort gives.
  assert.equal(w.calls.length, 3);
  assert.equal(w.calls[2].max, 4096);
  assert.ok(!w.calls[2].user.includes("문서 나"));
  assert.equal(r.mode, "split");
  assert.deepEqual(r.parts.map((p: any) => p.skipped), [false, true]);
  assert.match(r.text, /### 나\n\n\(건너뜀\)/);
  assert.ok(!r.text.includes("둘 다 요약"));
  assert.equal(deltas.at(-1), "");
  assert.deepEqual(events.filter((e) => e.stage === "plan").map((e) => e.mode), ["direct", "split"]);
  // A call the app stopped says nothing about the model: it is not counted as a failure.
  const record = Object.values(w.io.stats.snapshot()) as any[];
  assert.ok(record.length > 0 && record.every((m) => !m.fail));

  // The answer comes back before the look: it is the answer, and the look is stopped.
  const quick = world(answers, (kind) => (kind === "triage" ? 60 : 0));
  const q = await run({ text, context: [], model: "auto-free" }, quick.io);
  assert.equal(q.mode, "direct");
  assert.equal(q.routedBy, "answered");
  assert.ok(q.text.startsWith("둘 다 요약입니다."));
  assert.equal(quick.calls.filter((c) => c.kind === "answer").length, 1);
  assert.equal(q.usage.route.out, 0);

  // The look says "answer it directly": the answer under way simply carries on, asked once.
  const direct = world((kind, user) => (kind === "triage" ? JSON.stringify({ mode: "direct", effort: "low" }) : answers(kind, user)), (kind) => (kind === "answer" ? 40 : 5));
  const d = await run({ text, context: [], model: "auto-free" }, direct.io);
  assert.equal(d.mode, "direct");
  assert.equal(direct.calls.filter((c) => c.kind === "answer").length, 1);
  assert.equal(d.routedBy, "nvidia/nemotron-3.5-lightning-30b-a3b");
});

test("computation: the model hands back a program, the app runs it, and what it prints is the answer", async () => {
  const program = "```js\n// RUN\nconsole.log('정답: ' + 17 * 23)\n```";
  const w = world((kind, user) =>
    kind === "triage" ? JSON.stringify({ mode: "direct", effort: "mid" }) : user.includes("// RUN") ? program : "그냥 답",
  );
  const ran: string[] = [];
  const events: any[] = [];
  const text = [long("다음 계산 문제를 풀어 주세요."), "", long("17 곱하기 23은 얼마인가요?")].join("\n");
  const r = await run(
    { text, context: [], model: "auto-free" },
    {
      ...w.io,
      onProgress: (e: any) => events.push(e),
      runCode: async (code: string) => {
        ran.push(code);
        return { ok: true, out: "정답: 391\n" };
      },
    },
  );
  // No second model looks at the answer: one answer, and one look at the request beside it.
  assert.deepEqual(w.calls.map((c) => c.kind).sort(), ["answer", "triage"]);
  const asked = w.calls.find((c) => c.kind === "answer")!;
  assert.ok(asked.user.startsWith(text) && asked.user.includes("// RUN"));
  assert.deepEqual(ran, ["console.log('정답: ' + 17 * 23)"]);
  assert.ok(r.text.startsWith("정답: 391\n\n"));
  assert.ok(r.text.includes("```js\nconsole.log('정답: ' + 17 * 23)\n```"));
  assert.equal(r.computed, true);
  assert.equal(r.check, null);
  assert.ok(events.some((e) => e.stage === "part" && e.id === "answer" && e.state === "computing"));
});

test("computation: a failed program gets one fix, then the model answers by itself", async () => {
  const text = [long("다음 계산 문제를 풀어 주세요."), "", long("17 곱하기 23은 얼마인가요?")].join("\n");
  const make = (results: any[]) => {
    const w = world((kind, user) =>
      kind === "triage"
        ? JSON.stringify({ mode: "direct", effort: "mid" })
        : !user.includes("// RUN")
          ? "혼자 푼 답: 391"
          : user.includes("did not produce an answer")
            ? "```js\n// RUN\nconsole.log(391)\n```"
            : "```js\n// RUN\nconsole.log(nope)\n```",
    );
    let n = 0;
    const runs: string[] = [];
    const runCode = async (code: string) => {
      runs.push(code);
      return results[n++];
    };
    return { w, runs, runCode };
  };
  // The first program fails, the fixed one runs.
  const fixed = make([{ ok: false, out: "", error: "nope is not defined" }, { ok: true, out: "391" }]);
  const a = await run({ text, context: [], model: "auto-free" }, { ...fixed.w.io, runCode: fixed.runCode });
  assert.deepEqual(fixed.runs, ["console.log(nope)", "console.log(391)"]);
  assert.ok(fixed.w.calls[2].user.includes("nope is not defined"));
  assert.ok(a.text.startsWith("391\n\n") && a.computed);
  // Both fail (the second prints nothing): the model is asked again without the offer.
  const failed = make([{ ok: false, out: "", error: "timeout" }, { ok: true, out: "  " }]);
  const b = await run({ text, context: [], model: "auto-free" }, { ...failed.w.io, runCode: failed.runCode });
  assert.equal(b.text, "혼자 푼 답: 391");
  assert.equal(b.computed, false);
  assert.equal(failed.w.calls.at(-1)!.user, text);
});

test("computation is offered only where a program can run, and code the user asked to read is not run", async () => {
  const text = [long("다음 계산 문제를 풀어 주세요."), "", long("17 곱하기 23은 얼마인가요?")].join("\n");
  // Nowhere to run a program: the request goes out as written.
  const plain = world((kind) => (kind === "triage" ? JSON.stringify({ mode: "direct", effort: "mid" }) : "391"));
  await run({ text, context: [], model: "auto-free" }, plain.io);
  assert.equal(plain.calls.find((c) => c.kind === "answer")!.user, text);
  // Light is not offered it either.
  const easy = world(() => "안녕하세요");
  let ran = 0;
  const runCode = async () => (ran++, { ok: true, out: "x" });
  await run({ text, context: [], model: "auto-free", depth: "light" }, { ...easy.io, runCode });
  assert.equal(easy.calls.find((c) => c.kind === "answer")!.user, text);
  // A code block without the marker, or with words around it, is an answer to read.
  for (const reply of ["```js\nfunction add(a, b) { return a + b }\n```", "이렇게 하면 됩니다.\n```js\n// RUN\nconsole.log(1)\n```"]) {
    const w = world((kind) => (kind === "triage" ? JSON.stringify({ mode: "direct", effort: "mid" }) : reply));
    const r = await run({ text, context: [], model: "auto-free" }, { ...w.io, runCode });
    assert.equal(r.text, reply);
    assert.equal(r.computed, false);
  }
  assert.equal(ran, 0);
});

test("split: each part may compute on its own", async () => {
  const text = "## 문제 1\n" + long("17 곱하기 23을 계산") + "\n\n## 문제 2\n" + long("인사말을 영어로");
  const w = world((_kind, user) => (user.includes("곱하기") ? "```js\n// RUN\nconsole.log(17*23)\n```" : "Hello."));
  const r = await run(
    { text, context: [], model: "auto-free" },
    { ...w.io, runCode: async () => ({ ok: true, out: "391" }) },
  );
  assert.equal(r.mode, "split");
  assert.deepEqual(r.parts.map((p: any) => p.computed), [true, false]);
  assert.match(r.text, /### 문제 1\n\n391\n/);
  assert.match(r.text, /### 문제 2\n\nHello\./);
});

test("depth: light is one short answer from a fast model; deep gives every part the most room", async () => {
  const many = "## 문제 1\n" + long("첫째 문제") + "\n\n## 문제 2\n" + long("둘째 문제");
  // Light: no routing, no split, no program, the small output cap, fast models first.
  const light = world(() => "짧은 답");
  let ran = 0;
  const a = await run(
    { text: many, context: [], model: "auto-free", depth: "light" },
    { ...light.io, runCode: async () => (ran++, { ok: true, out: "x" }) },
  );
  assert.deepEqual(light.calls.map((c) => c.kind), ["answer"]);
  assert.equal(light.calls[0].user, many);
  assert.equal(light.calls[0].max, EFFORT_OUTPUT.low);
  assert.equal(light.calls[0].model, "nvidia/nemotron-3.5-lightning-30b-a3b");
  assert.deepEqual([a.mode, a.depth, a.effort, ran], ["direct", "light", "low", 0]);
  // Deep: a short question that would get the middle cap gets the high one.
  const deep = world(() => "긴 답");
  const b = await run({ text: "한국의 수도는?", context: [], model: "auto-free", depth: "deep" }, deep.io);
  assert.equal(deep.calls[0].max, EFFORT_OUTPUT.high);
  assert.deepEqual([b.depth, b.effort], ["deep", "high"]);
  // Left alone, the same question gets the middle cap.
  const auto = world(() => "답");
  const c = await run({ text: "한국의 수도는?", context: [], model: "auto-free" }, auto.io);
  assert.equal(auto.calls[0].max, EFFORT_OUTPUT.mid);
  assert.equal(c.depth, "auto");
});

test("team: a computed answer is worked out again by a different model and the two are compared", async () => {
  assert.ok(sameResult("정답 3: 1,174", "1174"));
  assert.ok(sameResult("정답: 민수, 지아", "지아,민수"));
  assert.ok(!sameResult("193", "177"));
  assert.ok(!sameResult("", ""));
  const text = [long("다음 계산 문제를 풀어 주세요."), "", long("17 곱하기 23은 얼마인가요?")].join("\n");
  const SUPER = "nvidia/nemotron-3.5-super-vl-120b-a12b";
  // Each model writes a program that prints its own name; the fake runner turns that into a value.
  const make = (value: (model: string) => string) => {
    const w = world((kind, _user, model) =>
      kind === "triage" ? JSON.stringify({ mode: "direct", effort: "mid" }) : "```js\n// RUN\nconsole.log('" + model + "')\n```",
    );
    const runCode = async (code: string) => ({ ok: true, out: value(/'([^']+)'/.exec(code)![1]) });
    return { w, runCode };
  };
  // The first two agree: two answers, no third.
  const agree = make(() => "391");
  const a = await run({ text, context: [], model: "auto-free", depth: "deep" }, { ...agree.w.io, runCode: agree.runCode });
  const solvers = agree.w.calls.filter((c) => c.kind === "answer").map((c) => c.model);
  assert.equal(solvers.length, 2);
  assert.notEqual(solvers[0], solvers[1]);
  assert.deepEqual([a.agreed, a.disputed, a.computed], [2, undefined, true]);
  assert.ok(a.text.startsWith("391\n"));
  // They differ: each is shown the other's program once. Here the first sees its slip and both
  // end on the same value, so no third model is asked.
  const SEEN = "Two programs written for this request printed different results.";
  const mended = world((kind, user, model) =>
    kind === "triage"
      ? JSON.stringify({ mode: "direct", effort: "mid" })
      : "```js\n// RUN\nconsole.log('" + (user.includes(SEEN) ? "fixed" : model) + "')\n```",
  );
  const mendedRun = async (code: string) => ({ ok: true, out: code.includes("'fixed'") ? "391" : code.includes(SUPER) ? "381" : "391" });
  const m = await run({ text, context: [], model: "auto-free", depth: "deep" }, { ...mended.io, runCode: mendedRun });
  const asked = mended.calls.filter((c) => c.kind === "answer");
  assert.equal(asked.length, 4);
  // What each one reads the second time: the request, its own program and the other's, with results.
  const again = asked.filter((c) => c.user.includes(SEEN));
  assert.equal(again.length, 2);
  assert.ok(again.every((c) => c.user.startsWith(text) && c.user.includes("It printed:\n381") && c.user.includes("It printed:\n391")));
  assert.deepEqual([m.agreed, m.reconciled, m.disputed], [2, true, undefined]);
  assert.ok(m.text.startsWith("391\n"));
  // Still apart after that: a third model settles it, and the majority's answer is used.
  const split = make((model) => (model === SUPER ? "381" : "정답: 391"));
  const b = await run({ text, context: [], model: "auto-free", depth: "deep" }, { ...split.w.io, runCode: split.runCode });
  assert.equal(split.w.calls.filter((c) => c.kind === "answer").length, 5);
  assert.deepEqual([b.agreed, b.reconciled], [2, undefined]);
  assert.ok(b.text.startsWith("정답: 391\n"));
  assert.notEqual(b.model, SUPER);
  // Three different values: the first answer stays, marked as not confirmed, with the others shown.
  const apart = make((model) => `값-${model.length}-${model.slice(-4)}`);
  const c = await run({ text, context: [], model: "auto-free", depth: "deep" }, { ...apart.w.io, runCode: apart.runCode });
  assert.equal(c.disputed, true);
  assert.equal(c.agreed, undefined);
  assert.match(c.text, /확인되지 않았습니다/);
  // Left to Pumasi mode, the same question is computed once.
  const once = make(() => "391");
  const d = await run({ text, context: [], model: "auto-free" }, { ...once.w.io, runCode: once.runCode });
  assert.equal(once.w.calls.filter((c) => c.kind === "answer").length, 1);
  assert.equal(d.agreed, undefined);
  assert.equal(d.alone, undefined);
  // An answer that was not computed is not asked twice.
  const plain = world((kind) => (kind === "triage" ? JSON.stringify({ mode: "direct", effort: "mid" }) : "설명입니다."));
  await run({ text, context: [], model: "auto-free", depth: "deep" }, { ...plain.io, runCode: once.runCode });
  assert.equal(plain.calls.filter((c) => c.kind === "answer").length, 1);
  // Plain non-computed deep case: alone is undefined.
  const plainDeep = await run({ text, context: [], model: "auto-free", depth: "deep" }, { ...plain.io, runCode: once.runCode });
  assert.equal(plainDeep.alone, undefined);
});

test("what shows while an answer is written never includes the lines meant for the app", () => {
  const shown: string[] = [];
  const push = shownOnly((text: string) => shown.push(text));
  // Text arrives a letter at a time, each time as everything written so far.
  const write = (text: string) => {
    shown.length = 0;
    for (let i = 1; i <= text.length; i++) push(text.slice(0, i));
    return shown.at(-1) ?? null;
  };
  // A request for a search and a program to run: nothing shows.
  assert.equal(write("// SEARCH: vite 8.4.1 changelog"), null);
  assert.equal(write("`// OPEN: https://example.com/a`"), null);
  assert.equal(write("```js\n// RUN\nconsole.log(1 + 1);\n```"), null);
  // An ordinary answer shows whole, comments in its code included.
  const code = "이렇게 씁니다.\n\n```js\n// 더하기\nconst a = 1 + 1;\n```\n\n/usr/bin 에 둡니다.";
  assert.equal(write(code), code);
  assert.ok(shown.some((text) => text.endsWith("// 더하기")));
  assert.equal(write("서울입니다."), "서울입니다.");
  // A few words and then a request: the words show, the request line never does.
  assert.equal(write("최신 정보가 필요합니다.\n// SEARCH: node lts"), "최신 정보가 필요합니다.");
  assert.ok(shown.every((text) => !text.includes("/")));
  // Clearing what was shown passes through.
  push("");
  assert.equal(shown.at(-1), "");
  assert.equal(shownOnly(undefined), undefined);
});

test("a question with a picture is one piece of work answered by a model that reads pictures", async () => {
  const catalog = require("../src/catalog.json");
  const calls: { model: string; content: any }[] = [];
  const fetchImpl = async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ model: body.model, content: body.messages.at(-1).content });
    return reply("고양이입니다.");
  };
  const r = await run(
    { text: "이 사진에 뭐가 있나요?", context: [], model: "auto-free", images: ["data:image/png;base64,AAAA"] },
    { env, fetchImpl, stats: createStatsStore(), sleep: async () => {} },
  );
  assert.equal(r.mode, "direct");
  assert.equal(calls.length, 1);
  const content = calls[0].content;
  assert.ok(Array.isArray(content));
  const imageItem = content.find((item: any) => item.type === "image_url");
  assert.ok(imageItem, "last message should contain an image_url item");
  assert.equal(imageItem.image_url.url, "data:image/png;base64,AAAA");
  const calledModel = calls[0].model;
  const modelEntry = catalog.find((m: any) => m.id === calledModel);
  const hostMatch = modelEntry
    ? modelEntry.images === true
    : catalog.some((m: any) => m.images === true && Object.values(m.hosts ?? {}).includes(calledModel));
  assert.ok(modelEntry?.images === true || hostMatch, `model ${calledModel} should have images: true in catalog`);
});

test("focus says so when no other model gave a result to compare with", async () => {
  const text = [
    "다음 계산 문제를 풀어 주세요. ",
    "",
    "17 곱하기 23은 얼마인가요? ",
  ].join("\n");
  const LEAD = "nvidia/nemotron-3.5-super-vl-120b-a12b";
  const w = world((kind, user, model) => {
    if (kind === "triage") return JSON.stringify({ mode: "direct", effort: "mid" });
    if (kind === "answer") {
      // Lead model (first) returns a program; other models return plain text (not a program)
      if (model === LEAD) return "```js\n// RUN\nconsole.log('391')\n```";
      return "설명입니다.";
    }
    return "설명입니다.";
  });
  const events: any[] = [];
  const r = await run(
    { text, context: [], model: "auto-free", depth: "deep" },
    {
      ...w.io,
      onProgress: (e: any) => events.push(e),
      runCode: async () => ({ ok: true, out: "391" }),
    },
  );
  assert.equal(r.computed, true);
  assert.equal(r.alone, true);
  assert.equal(r.agreed, undefined);
  const comparingEvent = events.find((e) => e.stage === "part" && e.state === "comparing");
  assert.ok(comparingEvent, "should have a comparing event");
});

test("a korean question answered in another language is asked once more, in korean", async () => {
  const question = "Electron 45.6.0에 들어간 Node 버전은?";
  const japanese = "Electron 45.6.0に含まれるNode.jsのバージョンは v24.23.0 です。リリースノートには「Updated Node.js to v24.23.0」と記載されています。";
  const korean = "Electron 45.6.0에는 Node.js 24.23.0이 들어 있습니다.";
  const w = world((_kind, user) => (user.includes("Write the whole answer in Korean") ? korean : japanese));
  const events: any[] = [];
  const r = await run({ text: question, context: [], model: "auto-free" }, { ...w.io, onProgress: (e: any) => events.push(e) });
  assert.equal(r.text, korean);
  assert.equal(w.calls.length, 2);
  assert.ok(w.calls[1].user.startsWith(question));
  assert.ok(events.some((e) => e.state === "retry" && e.reason === "language"));
  // Still not korean the second time: the first answer stands and nobody is asked a third time.
  const stubborn = world(() => japanese);
  const kept = await run({ text: question, context: [], model: "auto-free" }, stubborn.io);
  assert.equal(kept.text, japanese);
  assert.equal(stubborn.calls.length, 2);
  // An answer in the language asked for is never asked twice.
  const fine = world(() => korean);
  await run({ text: question, context: [], model: "auto-free" }, fine.io);
  assert.equal(fine.calls.length, 1);
});

test("a long question and a long conversation both go out, cut to what one request carries", async () => {
  const seen: any[][] = [];
  const fetchImpl = async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    if (!String(body.messages[0].content).includes("You decide how a request should be worked on")) seen.push(body.messages);
    return reply("요약입니다.");
  };
  const io = { env, fetchImpl, stats: createStatsStore(), sleep: async () => {} };
  // A question with a file of 25,000 characters attached.
  const asked = `이 파일 요약해 줘\n\n<file name="a.txt">\n${"가나다라마바사 ".repeat(3125)}\n</file>`;
  const r = await run({ text: asked, context: [], model: "auto-free" }, io);
  assert.equal(r.text, "요약입니다.");
  assert.equal(seen[0].at(-1).content, asked);
  // 252,000 characters of earlier conversation: the newest messages go, the oldest are left out.
  seen.length = 0;
  const context = Array.from({ length: 84 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `${i}번 ${"글".repeat(2996)}` }));
  await run({ text: "방금 한 말을 한 줄로", context, model: "auto-free" }, io);
  const before = seen[0].slice(1, -1);
  const chars = before.reduce((n: number, m: any) => n + m.content.length, 0);
  assert.ok(chars > 40000 && chars <= 48000, String(chars));
  assert.equal(before.at(-1).content, context.at(-1)!.text);
  assert.equal(before[0].role, "user");
  // More than one request carries: said plainly, before any model is called.
  seen.length = 0;
  await assert.rejects(run({ text: "가".repeat(180001), context: [], model: "auto-free" }, io), /180,000자까지 보낼 수 있습니다\. 지금은 180,001자/);
  assert.equal(seen.length, 0);
});

test("when routing fails, the question is still answered", async () => {
  const text = [long("긴 요청입니다."), "", long("둘째 문단")].join("\n");
  const w = world((kind) => (kind === "triage" ? "죄송합니다, JSON이 아닙니다" : "답입니다. " + long("내용")));
  const r = await run({ text, context: [], model: "auto-free" }, w.io);
  assert.equal(r.mode, "direct");
  assert.match(r.text, /답입니다/);
});

test("controls: skipping a running part stops only that request; finish keeps what is done", async () => {
  const { createControl } = require("../electron/smart.cjs");
  const text = "## 문제 1\n" + long("빠른 문제") + "\n\n## 문제 2\n" + long("느린 문제");
  const control = createControl();
  const fetchImpl = (_url: string, init: any) => {
    const user = String(JSON.parse(init.body).messages.at(-1).content);
    if (user.includes("빠른")) return Promise.resolve(reply("빠른 답"));
    // The slow part never answers; it only ends when its request is aborted.
    return new Promise((_ok, fail) =>
      init.signal.addEventListener("abort", () => fail(Object.assign(new Error("aborted"), { name: "AbortError" }))),
    );
  };
  const events: any[] = [];
  const running = run(
    { text, context: [], model: "nvidia/nemotron-3.5-super-vl-120b-a12b" },
    {
      env, fetchImpl, stats: createStatsStore(), sleep: async () => {},
      signal: control.signal, signalFor: control.signalFor, skipped: control.skipped,
      onProgress: (e: any) => {
        events.push(e);
        if (e.stage === "part" && e.id === "p1" && e.state === "done") control.finish();
      },
    },
  );
  const r = await running;
  assert.match(r.text, /### 문제 1\n\n빠른 답/);
  assert.match(r.text, /### 문제 2\n\n\(건너뜀\)/);
  assert.deepEqual(r.parts.map((p: any) => p.skipped), [false, true]);
  // Stop ends the whole run as stopped, not as a failure.
  const c2 = createControl();
  const stopped = run(
    { text: "한국의 수도는?", context: [], model: "auto-free" },
    { env, fetchImpl: (_u: string, init: any) => new Promise((_ok, fail) => init.signal.addEventListener("abort", () => fail(Object.assign(new Error("aborted"), { name: "AbortError" })))), stats: createStatsStore(), sleep: async () => {}, signal: c2.signal, signalFor: c2.signalFor, skipped: c2.skipped },
  );
  setTimeout(() => c2.stop(), 10);
  await assert.rejects(stopped, (e: any) => e.stopped === true);
});

test("standing preferences reach the model that writes the answer, not the one that looks at the request", async () => {
  const systems: { kind: string; system: string }[] = [];
  const fetchImpl = async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    const system = String(body.messages?.[0]?.content ?? "");
    const kind = system.includes("You decide how a request should be worked on") ? "triage" : "answer";
    systems.push({ kind, system });
    return reply(kind === "triage" ? JSON.stringify({ mode: "direct", effort: "mid" }) : "네, 알겠습니다.");
  };
  const text = [long("회의록을 정리해 주세요."), "", long("참석자는 세 명입니다.")].join("\n");
  await run(
    { text, context: [], model: "auto-free", instructions: "존댓말로 짧게" },
    { env, fetchImpl, stats: createStatsStore(), sleep: async () => {} },
  );
  const answers = systems.filter((s) => s.kind === "answer");
  assert.ok(answers.length >= 1);
  assert.ok(answers.every((s) => s.system.includes("<preferences>\n존댓말로 짧게\n</preferences>")));
  assert.ok(systems.filter((s) => s.kind === "triage").every((s) => !s.system.includes("존댓말")));
});
