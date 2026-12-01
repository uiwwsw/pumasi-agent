import test from "node:test";
import assert from "node:assert/strict";
import { loadAll } from "../src/loader.js";
const read = (name) => new Promise((r) => setTimeout(() => r("x".repeat(name.length * 2)), name === "slow" ? 40 : 5));
test("returns every result in order", async () => {
  const out = await loadAll(["slow", "a", "bbb"], read);
  assert.deepEqual(out, [
    { name: "slow", length: 8 },
    { name: "a", length: 2 },
    { name: "bbb", length: 6 },
  ]);
});
test("empty", async () => assert.deepEqual(await loadAll([], read), []));
