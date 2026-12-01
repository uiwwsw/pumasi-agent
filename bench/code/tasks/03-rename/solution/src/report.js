import { getUser, allUsers } from "./users.js";

export function emailOf(id) {
  return getUser(id)?.email ?? "";
}

export function count() {
  return allUsers().length;
}
