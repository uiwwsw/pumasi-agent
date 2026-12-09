import test from "node:test";
import assert from "node:assert/strict";
import { applyProgress, emptyRun, howLine, modeName } from "../src/ask-progress";

test("a single answer keeps its model and reasoning; a new try starts with none", () => {
  let run = emptyRun();
  run = applyProgress(run, { stage: "plan", mode: "direct", effort: "mid" });
  run = applyProgress(run, { stage: "think", id: "answer", text: "너무 이른 생각" });
  assert.equal(run.answer, undefined);
  run = applyProgress(run, { stage: "part", id: "answer", title: "", state: "running", model: "m1" });
  run = applyProgress(run, { stage: "think", id: "answer", text: "식을 세운다" });
  assert.equal(run.answer?.model, "m1");
  assert.equal(run.answer?.thinking, "식을 세운다");
  assert.equal(run.parts.length, 0);
  run = applyProgress(run, { stage: "part", id: "answer", title: "", state: "running", model: "m2" });
  assert.equal(run.answer?.thinking, undefined);
});

test("reasoning goes to the part it belongs to", () => {
  let run = emptyRun();
  run = applyProgress(run, { stage: "plan", mode: "split", effort: "mid" });
  run = applyProgress(run, { stage: "part", id: "p1", title: "A", state: "running" });
  run = applyProgress(run, { stage: "part", id: "p2", title: "B", state: "running" });
  run = applyProgress(run, { stage: "think", id: "p2", text: "B 생각" });
  assert.deepEqual(run.parts.map((p) => p.thinking), [undefined, "B 생각"]);
});

test("the line under an answer names Pumasi mode only when several models worked on it", () => {
  const usage = { route: { in: 0, out: 0 }, work: { in: 0, out: 0 }, check: { in: 0, out: 0 } };
  const split = howLine({ mode: "split", text: "", usage, parts: [{}, {}] } as never);
  assert.ok(split.startsWith(modeName()));
  const direct = howLine({ mode: "direct", text: "", usage, model: "x" } as never);
  assert.ok(!direct.includes(modeName()));
});

test("the line under a Focus answer says whether anything was compared", () => {
  const usage = { route: { in: 0, out: 0 }, work: { in: 0, out: 0 }, check: { in: 0, out: 0 } };
  const base = { text: "a", mode: "direct" as const, effort: "high" as const, depth: "deep" as const, model: "x", usage };
  const deepNotComputed = howLine({ ...base, computed: false });
  assert.ok(deepNotComputed.includes("계산 문제가 아니어서 맞춰 보지 않음"));
  const deepComputedAlone = howLine({ ...base, computed: true, alone: true });
  assert.ok(deepComputedAlone.includes("맞춰 볼 다른 모델의 답이 없었음"));
  assert.ok(!deepComputedAlone.includes("계산 문제가 아니어서"));
  const deepComputedAgreed = howLine({ ...base, computed: true, agreed: 2 });
  assert.ok(!deepComputedAgreed.includes("계산 문제가 아니어서 맞춰 보지 않음"));
  assert.ok(!deepComputedAgreed.includes("맞춰 볼 다른 모델의 답이 없었음"));
  const autoDepth = howLine({ ...base, depth: "auto", computed: false });
  assert.ok(!autoDepth.includes("계산 문제가 아니어서 맞춰 보지 않음"));
});

test("waiting for the other model's result is a step in the log", () => {
  const run = applyProgress(emptyRun(), { stage: "part", id: "answer", title: "", state: "comparing", model: "x" });
  assert.equal(run.log.length, 1);
  assert.equal(run.log[0].text, "다른 모델이 따로 푼 답과 맞춰 봄");
});
