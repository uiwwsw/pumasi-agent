import test from "node:test";
import assert from "node:assert/strict";
import { isLeapYear, daysInFebruary } from "../src/dates.js";
test("leap years", () => {
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(1900), false);
  assert.equal(isLeapYear(2000), true);
  assert.equal(daysInFebruary(2100), 28);
});
