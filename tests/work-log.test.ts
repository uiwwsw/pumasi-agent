import test from "node:test";
import assert from "node:assert/strict";
import { applyProgress, emptyRun, logTrail, stamp, type AskRun } from "../src/ask-progress";
import type { AskProgress } from "../src/routing";

const part = (state: string, extra: object = {}) =>
  ({ stage: "part", id: "answer", title: "", state, model: "openai/gpt-oss-120b", ...extra }) as AskProgress;

test("the work log lists what happened, with the time, and nothing twice in a row", () => {
  let run: AskRun = { ...emptyRun(), startedAt: 1000 };
  const feed = (e: AskProgress, at: number) => (run = applyProgress(run, e, 1000 + at));
  feed({ stage: "plan", mode: "direct", effort: "mid" } as AskProgress, 0);
  feed(part("running"), 100);
  feed(part("running"), 150);
  feed(part("searching", { query: "node lts" }), 2100);
  feed(part("running"), 5200);
  feed(part("computing"), 7900);
  feed(part("switch", { model: "google/gemini-3.1-flash-lite", reason: "rate-limit" }), 9000);
  assert.deepEqual(
    run.log.map((s) => [stamp(s.at), s.text, s.note ?? ""]),
    [
      ["0:00", "GPT-OSS 120B (무료)에게 물음", ""],
      ["0:02", "인터넷에서 찾음", "“node lts”"],
      ["0:05", "찾은 내용으로 GPT-OSS 120B (무료)에게 다시 물음", ""],
      ["0:07", "GPT-OSS 120B (무료)가 쓴 프로그램을 실행함", ""],
      ["0:09", "한도에 걸려 Gemini 3.1 Flash Lite (무료)로 넘김", ""],
    ],
  );
  assert.deepEqual(logTrail(run)[1], { label: "인터넷에서 찾음 “node lts”", model: "openai/gpt-oss-120b", at: 2 });
});

test("one step alone is not kept as a list; a split logs the plan and what its parts did", () => {
  let run = applyProgress(emptyRun(), part("running"));
  assert.deepEqual(logTrail(run), []);

  run = { ...emptyRun(), startedAt: 0 };
  run = applyProgress(run, { stage: "plan", mode: "split", effort: "high", parts: ["문제 1", "문제 2"] } as AskProgress, 0);
  run = applyProgress(run, { stage: "part", id: "p1", title: "문제 1", state: "running", model: "openai/gpt-oss-120b" } as AskProgress, 10);
  run = applyProgress(run, { stage: "part", id: "p1", title: "문제 1", state: "searching", query: "x" } as AskProgress, 3000);
  assert.deepEqual(
    run.log.map((s) => s.text),
    ["2개로 나눠 풀기로 함", "문제 1 · 인터넷에서 찾음"],
  );
  assert.equal(run.parts.length, 1);
  assert.equal(stamp(92_000), "1:32");
});
