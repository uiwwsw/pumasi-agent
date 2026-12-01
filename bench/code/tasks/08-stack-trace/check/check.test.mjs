import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { render, line } from "../src/report.js";
test("anonymous", () => {
  assert.equal(line({ title: "공지" }), "공지 — 익명");
  assert.equal(line({ title: "A", author: { name: "B" } }), "A — B");
  assert.equal(render([{ title: "x" }, { title: "y", author: { name: "z" } }]), "x — 익명\ny — z");
});
test("main runs", () => {
  const out = execFileSync(process.execPath, ["src/main.js"], { encoding: "utf8" }).trim();
  assert.equal(out, "첫 글 — 민아\n공지 — 익명\n후기 — 준");
});
