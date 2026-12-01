// Dashboard header
export function greeting(name) {
  return `Welcom back, ${name}!`;
}

export function subtitle(count) {
  return count === 1 ? "1 new message" : `${count} new messages`;
}
