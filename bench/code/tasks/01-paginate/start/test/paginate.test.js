import test from "node:test";
import assert from "node:assert/strict";
import { paginate, totalPages } from "../src/paginate.js";

test("first page", () => {
  assert.deepEqual(paginate([1, 2, 3, 4, 5], 1, 2), [1, 2]);
});
test("total pages counts a partial last page", () => {
  assert.equal(totalPages(5, 2), 3);
});
