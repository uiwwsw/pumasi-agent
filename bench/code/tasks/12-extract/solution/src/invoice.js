import { formatMoney } from "./util/format.js";

export function invoiceLine(item) {
  return `${item.name} x${item.qty}: ${formatMoney(item.price * item.qty)}`;
}
