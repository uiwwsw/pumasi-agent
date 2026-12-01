import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const run = (...a) => execFileSync(process.execPath, ["bin/count.js", ...a], { encoding: "utf8" }).trim();
test("lines", () => {
  writeFileSync("__check__/a.txt", "a\nb\nc\n");
  writeFileSync("__check__/b.txt", "a\nb");
  assert.equal(run("__check__/a.txt", "--lines"), "lines: 3");
  assert.equal(run("__check__/b.txt", "--lines"), "lines: 2");
  assert.equal(run("--lines", "__check__/a.txt"), "lines: 3");
});
test("chars unchanged", () => assert.equal(run("__check__/a.txt"), "chars: 6"));
