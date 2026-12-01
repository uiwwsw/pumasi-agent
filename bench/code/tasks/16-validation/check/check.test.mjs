import test from "node:test";
import assert from "node:assert/strict";
import { createUser } from "../src/user.js";
test("valid", () => {
  const u = createUser({ name: "  Mina ", age: 30 });
  assert.equal(u.name, "Mina");
  assert.equal(u.age, 30);
  assert.equal(typeof u.id, "number");
  assert.equal(createUser({ name: "A", age: 0 }).age, 0);
  assert.equal(createUser({ name: "A", age: 150 }).age, 150);
});
test("name", () => {
  for (const name of [undefined, 5, "", "   "]) assert.throws(() => createUser({ name, age: 3 }), TypeError);
});
test("age", () => {
  for (const age of [undefined, "3", 1.5, NaN]) assert.throws(() => createUser({ name: "A", age }), TypeError);
  for (const age of [-1, 151]) assert.throws(() => createUser({ name: "A", age }), RangeError);
});
