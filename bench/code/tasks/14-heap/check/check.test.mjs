import test from "node:test";
import assert from "node:assert/strict";
import { PriorityQueue } from "../src/queue.js";
test("pops in order", () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 1000;
  for (let round = 0; round < 20; round++) {
    const q = new PriorityQueue();
    const nums = Array.from({ length: 50 + round }, rnd);
    nums.forEach((x) => q.push(x));
    const out = [];
    while (q.size) out.push(q.pop());
    assert.deepEqual(out, [...nums].sort((a, b) => a - b));
  }
});
test("empty", () => assert.equal(new PriorityQueue().pop(), undefined));
