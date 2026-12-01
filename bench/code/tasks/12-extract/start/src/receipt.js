function formatMoney(n) {
  return "$" + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function receiptTotal(amounts) {
  return `TOTAL ${formatMoney(amounts.reduce((a, b) => a + b, 0))}`;
}
