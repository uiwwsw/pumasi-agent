import test from "node:test";
import assert from "node:assert/strict";
import { total, subtotal } from "../src/cart.js";
const items = [{ price: 9.99, qty: 3 }, { price: 0.5, qty: 1 }];
test("no coupon", () => assert.equal(total(items), 30.47));
test("percent", () => {
  assert.equal(total(items, "SAVE10"), 27.42);
  assert.equal(total(items, "HALF"), 15.24);
});
test("fixed", () => {
  assert.equal(total(items, "MINUS5"), 25.47);
  assert.equal(total([{ price: 2, qty: 1 }], "MINUS5"), 0);
});
test("unknown", () => assert.throws(() => total(items, "NOPE"), /unknown coupon/));
test("subtotal kept", () => assert.ok(Math.abs(subtotal(items) - 30.47) < 1e-9));
