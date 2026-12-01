import test from "node:test";
import assert from "node:assert/strict";
import { capitalize, initials } from "../src/text.js";
import { isLeapYear, daysInFebruary } from "../src/dates.js";
test("text", () => {
  assert.equal(capitalize(""), "");
  assert.equal(capitalize("a"), "A");
  assert.equal(capitalize("word"), "Word");
  assert.equal(initials("lee  joon ho"), "LJH");
});
test("dates", () => {
  for (const [y, v] of [[2023, false], [2024, true], [1900, false], [2000, true], [2100, false], [2400, true]]) assert.equal(isLeapYear(y), v, String(y));
  assert.equal(daysInFebruary(2024), 29);
  assert.equal(daysInFebruary(1900), 28);
});
