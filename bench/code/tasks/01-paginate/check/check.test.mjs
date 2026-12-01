import test from "node:test";
import assert from "node:assert/strict";
import { paginate, totalPages } from "../src/paginate.js";
test("pages", () => {
  const a = [1, 2, 3, 4, 5, 6, 7];
  assert.deepEqual(paginate(a, 1, 3), [1, 2, 3]);
  assert.deepEqual(paginate(a, 2, 3), [4, 5, 6]);
  assert.deepEqual(paginate(a, 3, 3), [7]);
  assert.deepEqual(paginate(a, 4, 3), []);
});
test("total", () => {
  assert.equal(totalPages(7, 3), 3);
  assert.equal(totalPages(6, 3), 2);
  assert.equal(totalPages(0, 3), 0);
  assert.equal(totalPages(1, 10), 1);
});
