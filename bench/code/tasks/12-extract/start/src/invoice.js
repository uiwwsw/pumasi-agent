function formatMoney(n) {
  return "$" + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function invoiceLine(item) {
  return `${item.name} x${item.qty}: ${formatMoney(item.price * item.qty)}`;
}
