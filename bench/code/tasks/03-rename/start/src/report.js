import { getUsr, allUsers } from "./users.js";

export function emailOf(id) {
  return getUsr(id)?.email ?? "";
}

export function count() {
  return allUsers().length;
}
