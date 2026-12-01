import { formatMoney } from "./util/format.js";

export function receiptTotal(amounts) {
  return `TOTAL ${formatMoney(amounts.reduce((a, b) => a + b, 0))}`;
}
