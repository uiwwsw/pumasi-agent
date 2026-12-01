import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { invoiceLine } from "../src/invoice.js";
import { receiptTotal } from "../src/receipt.js";
test("moved", async () => {
  const { formatMoney } = await import("../src/util/format.js");
  assert.equal(formatMoney(1234567.5), "$1,234,567.50");
});
test("behaviour kept", () => {
  assert.equal(invoiceLine({ name: "Desk", qty: 3, price: 499.99 }), "Desk x3: $1,499.97");
  assert.equal(receiptTotal([1000, 0.5]), "TOTAL $1,000.50");
});
test("no copies left", () => {
  for (const f of ["src/invoice.js", "src/receipt.js"]) {
    const s = readFileSync(f, "utf8");
    assert.ok(!/toFixed/.test(s), f + " still formats by itself");
    assert.ok(/util\/format/.test(s), f + " does not import the shared file");
  }
});
