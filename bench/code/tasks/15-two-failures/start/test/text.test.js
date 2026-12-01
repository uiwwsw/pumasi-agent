import test from "node:test";
import assert from "node:assert/strict";
import { capitalize, initials } from "../src/text.js";
test("capitalize", () => {
  assert.equal(capitalize("hello"), "Hello");
  assert.equal(capitalize(""), "");
});
test("initials", () => assert.equal(initials("kim mina"), "KM"));
