const USERS = [
  { id: 1, name: "Mina", email: "mina@example.com" },
  { id: 2, name: "Joon", email: "joon@example.com" },
];

export function getUser(id) {
  return USERS.find((u) => u.id === id) ?? null;
}

export function allUsers() {
  return [...USERS];
}
