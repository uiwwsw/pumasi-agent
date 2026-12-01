import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
test("summary", () => {
  const out = execFileSync(process.execPath, ["scripts/summarize.js"], { encoding: "utf8" }).trim();
  assert.equal(out.split("\n").length, 1);
  const got = JSON.parse(out);
  assert.deepEqual(got, {"central":392,"east":438,"north":434,"south":436,"west":440});
  assert.deepEqual(Object.keys(got), ["central","east","north","south","west"]);
});
