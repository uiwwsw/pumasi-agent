import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PRODUCTS, cheapest, findById, totalStockValue } from "../src/catalog.js";
test("cheapest first", () => {
  const c = cheapest(5);
  assert.equal(c.length, 5);
  const min = Math.min(...PRODUCTS.map((p) => p.price));
  assert.equal(c[0].price, min);
  for (let i = 1; i < c.length; i++) assert.ok(c[i - 1].price <= c[i].price);
});
test("the product list is untouched", () => {
  assert.equal(PRODUCTS.length, 300);
  assert.equal(createHash("sha256").update(JSON.stringify(PRODUCTS)).digest("hex"), "95d1505a322028794a920b620326ba69a39c1ef3d42ec0e2ade52c80bd2885c9");
  assert.equal(findById(300).id, 300);
  assert.ok(totalStockValue() > 0);
});
