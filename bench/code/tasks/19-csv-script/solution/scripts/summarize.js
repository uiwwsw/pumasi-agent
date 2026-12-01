import { readFileSync } from "node:fs";

const text = readFileSync(new URL("../data/sales.csv", import.meta.url), "utf8");
const totals = {};
for (const line of text.trim().split("\n").slice(1)) {
  const [region, amount] = line.split(",");
  totals[region] = (totals[region] ?? 0) + Number(amount);
}
console.log(JSON.stringify(Object.fromEntries(Object.keys(totals).sort().map((k) => [k, totals[k]]))));
