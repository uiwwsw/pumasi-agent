import test from "node:test";
import assert from "node:assert/strict";
import { isEmail } from "../src/validate.js";
test("valid", () => {
  for (const e of ["a@b.co", "mina.kim@mail.example.com", "x+y@d-1.io"]) assert.equal(isEmail(e), true, e);
});
test("invalid", () => {
  for (const e of ["", "abc", "@b.co", "a@b", "a@@b.co", "a@b@c.co", "a b@c.co", "a@b .co", "a@.co", "a@b..co", "a@b.c", "a@b.c0m", "a@b.", " a@b.co"])
    assert.equal(isEmail(e), false, JSON.stringify(e));
  assert.equal(isEmail(null), false);
  assert.equal(isEmail(42), false);
});
