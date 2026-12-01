import test from "node:test";
import assert from "node:assert/strict";
import { mean, median } from "../src/stats.js";
test("median", () => {
  assert.equal(median([]), null);
  assert.equal(median([5]), 5);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([10, 2, 33, 4]), 7);
  assert.equal(median([100, 9, 20]), 20);
});
test("does not reorder the input", () => {
  const a = [3, 1, 2];
  median(a);
  assert.deepEqual(a, [3, 1, 2]);
});
test("mean still works", () => assert.equal(mean([1, 2, 3]), 2));
