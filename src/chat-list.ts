// The conversation list in the sidebar: what a conversation is called, and the order it is shown in.

/** A short title for a conversation, made from its first question. */
export function chatTitle(text: string): string {
  const first = text.split("\n").find((line) => line.trim()) ?? "";
  const plain = first
    .replace(/^[\s#>*-]+/, "")
    .replace(/^\d+[.)]\s*/, "")
    .replace(/^\[[ xX]?\]\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= 40) return plain;
  // Cut between words when there is a space late enough to keep most of the title.
  const cut = plain.slice(0, 40);
  const space = cut.lastIndexOf(" ");
  return `${(space > 20 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export type Dated = { id: string; at?: number };
export type DayLabel = "today" | "yesterday" | "week" | "older";
export type DayGroup<T> = { label: DayLabel; items: T[] };

const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/**
 * Conversations newest first, grouped by the day they were last used. One without a time is from
 * before times were kept: it goes last, the later made first.
 */
export function groupByDay<T extends Dated>(chats: T[], now: number): DayGroup<T>[] {
  const order: DayLabel[] = ["today", "yesterday", "week", "older"];
  const groups = new Map<DayLabel, T[]>(order.map((label) => [label, []]));
  const today = dayStart(now);
  chats
    .map((chat, index) => ({ chat, at: chat.at ?? 0, index }))
    .sort((a, b) => b.at - a.at || b.index - a.index)
    .forEach(({ chat, at }) => {
      // Rounded, so a day made an hour longer or shorter by a clock change still counts as one.
      const days = Math.round((today - dayStart(at)) / 86400000);
      const label = !at ? "older" : days <= 0 ? "today" : days === 1 ? "yesterday" : days <= 7 ? "week" : "older";
      groups.get(label)!.push(chat);
    });
  return order.filter((label) => groups.get(label)!.length).map((label) => ({ label, items: groups.get(label)! }));
}
