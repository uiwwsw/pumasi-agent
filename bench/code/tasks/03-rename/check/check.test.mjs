import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as users from "../src/users.js";
import { greet } from "../src/greet.js";
import { emailOf, count } from "../src/report.js";
test("renamed", () => {
  assert.equal(typeof users.getUser, "function");
  assert.equal(users.getUsr, undefined);
  assert.equal(users.getUser(2).name, "Joon");
});
test("callers work", () => {
  assert.equal(greet(1), "Hello, Mina!");
  assert.equal(greet(9), "Hello, guest!");
  assert.equal(emailOf(2), "joon@example.com");
  assert.equal(count(), 2);
});
test("old name is gone everywhere", () => {
  for (const f of ["src/users.js", "src/greet.js", "src/report.js", "test/users.test.js"])
    assert.ok(!readFileSync(f, "utf8").includes("getUsr"), f);
});
