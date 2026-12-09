import { t } from "./i18n";
export type Tier = "light" | "standard" | "advanced";
export const tierNames: Record<Tier, string> = {
  light: t("경량"),
  standard: t("표준"),
  advanced: t("고성능"),
};
export type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  model?: string;
  live?: boolean;
  /** How the answer was produced (split into parts, checked by another model), shown under it. */
  how?: string;
  /** The steps behind an answer several models worked on: who did which part. */
  trail?: TrailStep[];
  /** Text files attached to a question. The model reads them; the conversation shows their names. */
  files?: Attachment[];
  /** Another user's app produced this answer (Pumasi mode). */
  pumasi?: boolean;
  /**
   * Who it went to or came from through Pumasi. slot: an answer received, which the user can rate.
   * gave: an answer this app sent, whose rating the asker may give later.
   */
  from?: { slot?: string; by?: string; gave?: string };
  /** The pages a search or a page read used for this answer. */
  sources?: { title: string; url: string }[];
  /** The asker's rating of an answer received through Pumasi. */
  rating?: 1 | -1;
  /** The output limit cut this answer short: the user can ask for the rest. */
  cut?: boolean;
  /**
   * Other versions of this question's turn, kept when it is asked again or reworded: each is a
   * question and everything that followed it. Only a question carries them. `pos` is where the
   * turn shown now sits among all of them, oldest first (see versions.ts).
   */
  others?: Message[][];
  pos?: number;
};
/** at: seconds after the request was sent, for a step of the work log. */
export type TrailStep = { label: string; model?: string | null; note?: string; at?: number };
/**
 * A file attached to a question. A picture has no text: `image` is what the model reads (kept
 * only while the app is open, it is too big to save) and `thumb` is the small copy shown with
 * the message and saved with it.
 */
export type Attachment = { name: string; text: string; image?: string; thumb?: string };
const isPicture = (f: Attachment) => f.image !== undefined || f.thumb !== undefined;
/** The pictures of a message that can still be sent. */
export const imagesOf = (m: { files?: Attachment[] }) => (m.files ?? []).flatMap((f) => (f.image ? [f.image] : []));
/**
 * Limits for one attached file and for all files on one question, in characters. One request
 * carries at most 200,000 characters (electron/context.cjs), so the files leave room for the
 * question itself.
 */
export const ATTACH_MAX = 180_000;
export const ATTACH_TOTAL = 180_000;
/** What the model reads for a message: its text, then each attached file. */
export function withFiles(m: { text: string; files?: Attachment[] }): string {
  if (!m.files?.length) return m.text;
  const blocks = m.files
    .filter((f) => !isPicture(f))
    .map((f) => `<file name="${f.name.replace(/"/g, "'")}">\n${f.text}\n</file>`);
  // A picture from before the app was closed is gone: the model is told, so it does not guess.
  const gone = m.files
    .filter((f) => isPicture(f) && !f.image)
    .map((f) => `[A picture "${f.name.replace(/"/g, "'")}" was attached here. It is no longer available; if you need it, ask the user to attach it again.]`);
  return [m.text, ...gone, ...blocks].filter(Boolean).join("\n\n");
}
/**
 * Read one attached file as text. Refuses files that are too big or look binary (images, PDFs,
 * archives): the models here read text only.
 */
export async function readAttachment(file: {
  name: string;
  size: number;
  text(): Promise<string>;
}): Promise<Attachment> {
  if (file.size > ATTACH_MAX * 4)
    throw new Error(t("{name}: 파일이 너무 큽니다.", { name: file.name }));
  const text = await file.text();
  if (text.slice(0, 8000).includes("\u0000"))
    throw new Error(
      t("{name}: 텍스트 파일만 붙일 수 있습니다.", { name: file.name }),
    );
  if (text.length > ATTACH_MAX)
    throw new Error(t("{name}: 파일이 너무 큽니다.", { name: file.name }));
  return { name: file.name.slice(0, 200), text };
}
export type Chat = {
  id: string;
  title: string;
  messages: Message[];
  tier: Tier;
  /** Another user's Pumasi mode request that this app answered, kept as a conversation of its own. */
  pumasi?: boolean;
  /** When it was last used, for the order of the list. Conversations from before this have none. */
  at?: number;
  /** Kept at the top of the list. */
  pinned?: boolean;
  /** A temporary conversation: never saved, not listed, gone once the user leaves it. */
  temp?: boolean;
};
export type Bundle = Chat & {
  status: "active" | "grouped" | "archived" | "trashed";
};
export type Workspace = {
  version: 2;
  mode: "auto" | "legacy";
  bundles: Bundle[];
  legacyChats: Chat[];
  save: boolean;
};
export const STORAGE_KEY = "aurora.workspace.v2";
export const LEGACY_KEY = "aurora.workspace.v1";
export function emptyWorkspace(): Workspace {
  return {
    version: 2,
    mode: "legacy",
    bundles: [],
    legacyChats: [],
    save: false,
  };
}
export function remainingPercent(used: number | null): number | null {
  return used === null || !Number.isFinite(used)
    ? null
    : Math.max(0, Math.min(100, 100 - used));
}
export function resetText(at: number | null, now: number): string {
  if (at === null) return t("초기화 시각 확인 안 됨");
  const minutes = Math.ceil((at - now) / 60000);
  if (minutes <= 0) return t("초기화 확인 필요");
  if (minutes >= 1440)
    return t("{d}일 {h}시간 후 초기화", {
      d: Math.floor(minutes / 1440),
      h: Math.floor((minutes % 1440) / 60),
    });
  return minutes >= 60
    ? t("{h}시간 {m}분 후 초기화", {
        h: Math.floor(minutes / 60),
        m: minutes % 60,
      })
    : t("{m}분 후 초기화", { m: minutes });
}
function validChat(item: unknown): item is Chat {
  if (!item || typeof item !== "object") return false;
  const c = item as Chat;
  return (
    typeof c.id === "string" &&
    typeof c.title === "string" &&
    ["light", "standard", "advanced"].includes(c.tier) &&
    Array.isArray(c.messages) &&
    c.messages.every(
      (m) =>
        m &&
        typeof m.id === "string" &&
        ["user", "assistant"].includes(m.role) &&
        typeof m.text === "string",
    )
  );
}
export function parseStoredChats(raw: string | null): Chat[] {
  try {
    const data: unknown = JSON.parse(raw ?? "null");
    return Array.isArray(data) ? data.filter(validChat) : [];
  } catch {
    return [];
  }
}
export function restoreWorkspace(
  raw: string | null,
  legacy: string | null,
): Workspace {
  if (raw) {
    try {
      const d = JSON.parse(raw);
      if (
        d.version === 2 &&
        ["auto", "legacy"].includes(d.mode) &&
        Array.isArray(d.bundles) &&
        d.bundles.every(
          (b: Bundle) =>
            validChat(b) &&
            ["active", "grouped", "archived", "trashed"].includes(b.status),
        ) &&
        Array.isArray(d.legacyChats) &&
        d.legacyChats.every(validChat) &&
        typeof d.save === "boolean"
      ) {
        // Older versions kept a planning token budget here; it is no longer used.
        const { budget: _unused, ...rest } = d;
        return separate(rest);
      }
    } catch {
      /* Keep migration source intact when storage is corrupt. */
    }
  }
  const old = parseStoredChats(legacy);
  return { ...emptyWorkspace(), legacyChats: old, save: old.length > 0 };
}
/**
 * Conversations are kept one by one (legacyChats). Older versions could also run everything as
 * one stream of "bundles": each of those becomes a conversation of its own. The bundles that
 * stay are requests this app answered for other people through Pumasi.
 */
export function separate(w: Workspace): Workspace {
  const moved = w.bundles.filter((b) => !b.pumasi && b.messages.length);
  if (w.mode === "legacy" && !moved.length && w.bundles.every((b) => b.pumasi)) return w;
  return {
    ...w,
    mode: "legacy",
    bundles: w.bundles.filter((b) => b.pumasi),
    legacyChats: [...w.legacyChats, ...moved.map(({ status: _status, ...chat }) => chat)],
  };
}
export function makePreview(): string {
  return t(
    "웹 데모라 AI에 보내지 않았습니다. 데스크톱 앱에 키를 넣으면 실제 모델이 답합니다.",
  );
}
