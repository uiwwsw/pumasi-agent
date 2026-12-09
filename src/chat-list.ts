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

export type Dated = { id: string; at?: number; pinned?: boolean };
export type DayLabel = "pinned" | "today" | "yesterday" | "week" | "older";
export type DayGroup<T> = { label: DayLabel; items: T[] };

const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/**
 * Conversations newest first, grouped by the day they were last used. Pinned ones come first in
 * a group of their own. One without a time is from before times were kept: it goes last, the
 * later made first.
 */
export function groupByDay<T extends Dated>(chats: T[], now: number): DayGroup<T>[] {
  const order: DayLabel[] = ["pinned", "today", "yesterday", "week", "older"];
  const groups = new Map<DayLabel, T[]>(order.map((label) => [label, []]));
  const today = dayStart(now);
  chats
    .map((chat, index) => ({ chat, at: chat.at ?? 0, index }))
    .sort((a, b) => b.at - a.at || b.index - a.index)
    .forEach(({ chat, at }) => {
      // Rounded, so a day made an hour longer or shorter by a clock change still counts as one.
      const days = Math.round((today - dayStart(at)) / 86400000);
      const label = chat.pinned
        ? "pinned"
        : !at
          ? "older"
          : days <= 0
            ? "today"
            : days === 1
              ? "yesterday"
              : days <= 7
                ? "week"
                : "older";
      groups.get(label)!.push(chat);
    });
  return order.filter((label) => groups.get(label)!.length).map((label) => ({ label, items: groups.get(label)! }));
}

/** A file name made from a conversation's title: nothing a file system refuses, and not too long. */
export function fileName(title: string): string {
  const safe = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 60)
    .trim();
  return safe || "conversation";
}

type Kept = { role: string; text: string; model?: string; files?: { name: string }[] };
/**
 * Every conversation as one JSON text the user can keep or read with another program: titles,
 * times and the messages shown now. Pictures and earlier versions of a turn are left out.
 */
export function chatsFile(
  chats: { title: string; at?: number; pinned?: boolean; messages: Kept[] }[],
  now: Date,
): string {
  return JSON.stringify(
    {
      app: "Pumasi Agent",
      exported: now.toISOString(),
      conversations: chats.map((c) => ({
        title: c.title,
        ...(c.at ? { lastUsed: new Date(c.at).toISOString() } : {}),
        ...(c.pinned ? { pinned: true } : {}),
        messages: c.messages.map((m) => ({
          role: m.role,
          text: m.text,
          ...(m.model ? { model: m.model } : {}),
          ...(m.files?.length ? { files: m.files.map((f) => f.name) } : {}),
        })),
      })),
    },
    null,
    2,
  );
}
