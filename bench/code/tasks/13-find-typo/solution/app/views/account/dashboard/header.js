// Dashboard header
export function greeting(name) {
  return `Welcome back, ${name}!`;
}

export function subtitle(count) {
  return count === 1 ? "1 new message" : `${count} new messages`;
}
