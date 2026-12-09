/**
 * Conversation version handling.
 *
 * A "turn" is a user question and everything after it. When the user asks again
 * or rewords the question, earlier versions are kept in `others` on the user
 * message at the head of the turn. `pos` tells which version is currently shown.
 * All functions are pure and never mutate their arguments.
 */

import type { Message } from "./domain";

export const MAX_VERSIONS = 8;

/**
 * Returns { count, pos } for the versions at index q, or null if not applicable.
 * count = others.length + 1 (current + stored versions)
 * pos = index of the currently shown version among all versions (0 = oldest)
 */
export function versionsAt(
  list: Message[],
  q: number
): { count: number; pos: number } | null {
  const msg = list[q];
  if (!msg || msg.role !== "user") return null;

  const others = msg.others;
  if (!Array.isArray(others) || others.length === 0) return null;

  // Every entry must be a non-empty array whose first item is a user message
  for (const version of others) {
    if (!Array.isArray(version) || version.length === 0) return null;
    const first = version[0];
    if (!first || first.role !== "user") return null;
  }

  const count = others.length + 1;
  const posValue = msg.pos;
  let pos: number;
  if (
    typeof posValue === "number" &&
    Number.isInteger(posValue) &&
    posValue >= 0 &&
    posValue < count
  ) {
    pos = posValue;
  } else {
    pos = others.length; // newest by default
  }

  return { count, pos };
}

/**
 * Strips `others` and `pos` from a user message head.
 */
function stripVersionFields(msg: Message): Message {
  const { others, pos, ...rest } = msg;
  return rest;
}

/**
 * Returns all versions of the turn at q, oldest first.
 * Each version is a Message[] whose first message is a user message without
 * others/pos at that level (nested others/pos inside are left untouched).
 */
export function allVersions(list: Message[], q: number): Message[][] {
  const va = versionsAt(list, q);
  if (!va) {
    // No versions: return the current turn with head stripped of others/pos
    if (q >= list.length) return [];
    const current = list.slice(q);
    if (current.length === 0) return [];
    const [head, ...tail] = current;
    return [[stripVersionFields(head), ...tail]];
  }

  const others = list[q].others as Message[][];
  const [head, ...tail] = list.slice(q);

  // The stored versions, with the one shown now put back at its place (a missing or bad pos
  // counts as "newest", as versionsAt reads it).
  const all = [...others];
  all.splice(va.pos, 0, [stripVersionFields(head), ...tail]);

  return all;
}

/**
 * Adds a new version when the user asks the question at q again.
 * `turn` is the new question + its answer (turn[0] is the user message).
 * Returns a new message list with the new version as the current one.
 */
export function withNewVersion(
  list: Message[],
  q: number,
  turn: Message[]
): Message[] {
  if (q >= list.length || list[q].role !== "user" || turn.length === 0 || turn[0].role !== "user") {
    return [...list.slice(0, q), ...turn];
  }

  const all = allVersions(list, q);
  // Drop oldest if we would exceed MAX_VERSIONS
  const versionsToKeep = all.slice(-(MAX_VERSIONS - 1));
  const newOthers = versionsToKeep;
  const newPos = newOthers.length; // new one is the newest

  const [newHead, ...newTail] = turn;
  const headWithVersions: Message = {
    ...stripVersionFields(newHead),
    others: newOthers,
    pos: newPos,
  };

  return [...list.slice(0, q), headWithVersions, ...newTail];
}

/**
 * Switches to version number `to` (0-based, oldest first).
 * Returns the same list object if no change needed or invalid input.
 */
export function switchVersion(
  list: Message[],
  q: number,
  to: number
): Message[] {
  const va = versionsAt(list, q);
  if (!va) return list;

  if (
    typeof to !== "number" ||
    !Number.isInteger(to) ||
    to < 0 ||
    to >= va.count ||
    to === va.pos
  ) {
    return list;
  }

  const all = allVersions(list, q);
  const chosen = all[to];
  // others = all versions except the chosen one
  const newOthers = all.filter((_, i) => i !== to);

  const [chosenHead, ...chosenTail] = chosen;
  const headWithVersions: Message = {
    ...stripVersionFields(chosenHead),
    others: newOthers,
    pos: to,
  };

  return [...list.slice(0, q), headWithVersions, ...chosenTail];
}

/**
 * Returns true if versionsAt is not null and every version's first message
 * has the same `text` as list[q].text.
 */
export function sameQuestion(list: Message[], q: number): boolean {
  const va = versionsAt(list, q);
  if (!va) return false;

  const all = allVersions(list, q);
  const originalText = list[q].text;

  for (const version of all) {
    if (version[0].text !== originalText) return false;
  }

  return true;
}