import { COUPONS } from "./coupons.js";

export function subtotal(items) {
  return items.reduce((sum, i) => sum + i.price * i.qty, 0);
}

export function total(items, couponCode) {
  let sum = subtotal(items);
  if (couponCode !== undefined && couponCode !== null) {
    const c = COUPONS[couponCode];
    if (!c) throw new Error("unknown coupon");
    sum = c.type === "percent" ? sum * (1 - c.value / 100) : Math.max(0, sum - c.value);
  }
  return Math.round(sum * 100) / 100;
}
