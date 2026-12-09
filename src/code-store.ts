// Code mode conversations, kept outside the screen that shows them: switching to Chat or Settings
// and back does not lose them, and a request keeps going while the user looks elsewhere.
// One conversation belongs to one folder; a folder can have many.
import { t } from "./i18n";
import type { AgentEvent, CodeFolder, AIBridge } from "./routing";

export type Item =
  | { kind: "user"; text: string }
  | { kind: "say"; text: string }
  /** at: milliseconds into the request, shown in the time column of the work log. */
  | { kind: "tool"; id: number; tool: "list" | "read" | "search"; label: string; path?: string; at?: number }
  | { kind: "error"; text: string }
  | {
      kind: "edit";
      id: number;
      path: string;
      before: string;
      after: string;
      existed?: boolean;
      state: "ask" | "saved" | "declined" | "undone";
      /** Restored from an earlier run of the app: it can be read, not answered or undone. */
      old?: boolean;
      /** The file text was too long to keep in the saved conversation. */
      trimmed?: boolean;
    }
  | {
      kind: "run";
      id: number;
      command: string;
      state: "ask" | "running" | "done" | "declined";
      code?: number | null;
      output?: string;
      old?: boolean;
    }
  | { kind: "note"; text: string };
export type Turn = { role: "user" | "assistant"; text: string };
export type CodeChat = {
  id: string;
  root: string;
  folder: string;
  title: string;
  items: Item[];
  history: Turn[];
  at: number;
};
export type CodeState = {
  folder: CodeFolder | null;
  chats: CodeChat[];
  /** The conversation on screen; null is a new, empty one in the open folder. */
  activeId: string | null;
  /** The conversation a request is running in. */
  busyId: string | null;
  step: number;
  /** When the running request began (ms since epoch); 0 when none runs. */
  startedAt: number;
  draftReply: string;
  notice: string;
  /**
   * How file changes are saved in the open folder: asked each time, or saved at once ("all").
   * Null until the user has chosen for this folder. Commands are asked about either way.
   */
  editMode: EditMode | null;
};
export type EditMode = "ask" | "all";

const fmt = (n: number) => n.toLocaleString();

/** The transcript after one thing the agent did. Only cards from this run of the app change. */
export function applyEvent(items: Item[], e: AgentEvent, at?: number): Item[] {
  if (e.type === "say") return [...items, { kind: "say", text: e.text }];
  if (e.type === "tool") {
    const label =
      e.kind === "read"
        ? t("{path} 읽음 · {lines}줄", { path: e.path ?? "", lines: e.lines ?? 0 })
        : e.kind === "list"
          ? t("{path} 목록 · {count}개", {
              path: !e.path || e.path === "." ? "./" : `${e.path}/`,
              count: e.count ?? 0,
            })
          : t('"{query}" 검색 · {count}곳', { query: e.query ?? "", count: e.count ?? 0 });
    return [...items, { kind: "tool", id: e.id, tool: e.kind, label, path: e.path, at }];
  }
  if (e.type === "tool-error") return [...items, { kind: "error", text: `${e.arg}: ${e.error}` }];
  if (e.type === "edit")
    return [
      ...items,
      { kind: "edit", id: e.id, path: e.path, before: e.before, after: e.after, existed: e.existed, state: "ask" },
    ];
  if (e.type === "edit-done")
    return items.map((i) =>
      i.kind === "edit" && i.id === e.id && !i.old ? { ...i, state: e.saved ? "saved" : "declined" } : i,
    );
  if (e.type === "run") return [...items, { kind: "run", id: e.id, command: e.command, state: "ask" }];
  if (e.type === "run-done")
    return items.map((i) =>
      i.kind === "run" && i.id === e.id && !i.old
        ? e.declined
          ? { ...i, state: "declined" }
          : { ...i, state: "done", code: e.code, output: e.output }
        : i,
    );
  if (e.type === "limit")
    return [
      ...items,
      { kind: "note", text: t("{steps}단계에서 멈췄습니다. 이어서 하려면 다시 요청하세요.", { steps: e.steps }) },
    ];
  if (e.type === "stopped") return [...items, { kind: "note", text: t("중지했습니다.") }];
  if (e.type === "done")
    return [
      ...items,
      {
        kind: "note",
        text: t("{steps}단계 · 입력 {input} / 출력 {output} 토큰", {
          steps: e.steps,
          input: fmt(e.usage.in),
          output: fmt(e.usage.out),
        }),
      },
    ];
  return items;
}

const MAX_CHATS = 60;
const MAX_FILE_CHARS = 20000; // before + after of one change
const MAX_OUTPUT_CHARS = 4000;
const MAX_STORED_CHARS = 3_000_000;

/** What is written to this device: no long file text, short command output, newest first. */
export function forStorage(chats: CodeChat[]): CodeChat[] {
  const slim = [...chats]
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_CHATS)
    .map((c) => ({
      ...c,
      history: c.history.slice(-8).map((m) => ({ ...m, text: m.text.slice(0, 8000) })),
      items: c.items.map((i): Item => {
        if (i.kind === "edit" && i.before.length + i.after.length > MAX_FILE_CHARS)
          return { ...i, before: "", after: "", trimmed: true };
        if (i.kind === "run" && i.output && i.output.length > MAX_OUTPUT_CHARS)
          return { ...i, output: `${i.output.slice(0, MAX_OUTPUT_CHARS)}\n…` };
        return i;
      }),
    }));
  // Oldest conversations go first when the whole thing is still too big.
  while (slim.length > 1 && JSON.stringify(slim).length > MAX_STORED_CHARS) slim.pop();
  return slim;
}

/** Saved conversations as they come back: nothing in them is waiting for an answer any more. */
export function fromStorage(raw: string | null): CodeChat[] {
  try {
    const data = JSON.parse(raw ?? "[]");
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (c) =>
          c &&
          typeof c.id === "string" &&
          typeof c.root === "string" &&
          Array.isArray(c.items) &&
          Array.isArray(c.history),
      )
      .map((c) => ({
        id: c.id,
        root: c.root,
        folder: String(c.folder ?? ""),
        title: String(c.title ?? ""),
        at: Number(c.at) || 0,
        history: c.history,
        items: c.items.map((i: Item): Item => {
          if (i.kind === "edit") return { ...i, old: true, state: i.state === "ask" ? "declined" : i.state };
          if (i.kind === "run")
            return { ...i, old: true, state: i.state === "ask" || i.state === "running" ? "declined" : i.state };
          return i;
        }),
      }));
  } catch {
    return [];
  }
}

const CHATS_KEY = "aurora.code.chats";
const ACTIVE_KEY = "aurora.code.active";
const EDIT_MODE_KEY = "aurora.code.edit-mode";
/** The user's choice for each folder they opened, by folder. */
function editModes(): Record<string, EditMode> {
  try {
    const d = JSON.parse(localStorage.getItem(EDIT_MODE_KEY) ?? "{}");
    return d && typeof d === "object" ? d : {};
  } catch {
    return {};
  }
}
const editModeOf = (root: string): EditMode | null => {
  const m = editModes()[root];
  return m === "ask" || m === "all" ? m : null;
};
/** The folder to show, with the choice made for it earlier. */
const opened = (folder: CodeFolder) => ({ folder, editMode: editModeOf(folder.root) });
const plain = (error: unknown) =>
  String((error as Error)?.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

let state: CodeState = { folder: null, chats: [], activeId: null, busyId: null, step: 0, startedAt: 0, draftReply: "", notice: "", editMode: null };
const listeners = new Set<() => void>();
let code: NonNullable<AIBridge["code"]> | null = null;
let saving = false;
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let said: string[] = [];

function write() {
  writeTimer = null;
  try {
    if (!saving) {
      localStorage.removeItem(CHATS_KEY);
      localStorage.removeItem(ACTIVE_KEY);
      return;
    }
    localStorage.setItem(CHATS_KEY, JSON.stringify(forStorage(state.chats)));
    if (state.activeId) localStorage.setItem(ACTIVE_KEY, state.activeId);
    else localStorage.removeItem(ACTIVE_KEY);
  } catch {
    // Storage is full or unavailable: the conversations stay in this window.
  }
}
function set(patch: Partial<CodeState>) {
  const before = state;
  state = { ...state, ...patch };
  if (before.chats !== state.chats || before.activeId !== state.activeId) {
    if (writeTimer) clearTimeout(writeTimer);
    writeTimer = setTimeout(write, 300);
  }
  listeners.forEach((l) => l());
}
const updateChat = (id: string, fn: (c: CodeChat) => CodeChat) =>
  set({ chats: state.chats.map((c) => (c.id === id ? fn(c) : c)) });
const latestIn = (root: string) =>
  [...state.chats].filter((c) => c.root === root).sort((a, b) => b.at - a.at)[0]?.id ?? null;

// The conversation the agent's events belong to. It outlives busyId: the last events of a request
// can reach the window just after the request itself has returned.
let eventChat: string | null = null;
function onEvent(e: AgentEvent) {
  const id = eventChat;
  if (!id) return;
  if ((e.type === "thinking" || e.type === "draft") && !state.busyId) return;
  if (e.type === "thinking") return set({ step: e.step, draftReply: "" });
  if (e.type === "draft") return set({ draftReply: e.text });
  if (e.type === "say") said.push(e.text);
  if (e.type === "say" || e.type === "done") set({ draftReply: "" });
  const at = state.startedAt ? Date.now() - state.startedAt : undefined;
  updateChat(id, (c) => ({ ...c, items: applyEvent(c.items, e, at), at: Date.now() }));
}

export const codeStore = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: () => state,
  /** Once per window: listen to the agent and bring back what was saved. */
  async start(api: NonNullable<AIBridge["code"]>, save: boolean) {
    if (code) return;
    code = api;
    saving = save;
    api.onEvent(onEvent);
    // A request left running by a window that was reloaded has no one to answer it: end it.
    void api.stop().catch(() => {});
    let chats: CodeChat[] = [];
    let last: string | null = null;
    try {
      if (save) {
        chats = fromStorage(localStorage.getItem(CHATS_KEY));
        last = localStorage.getItem(ACTIVE_KEY);
      }
    } catch {}
    set({ chats });
    const folder = await api.current();
    const lastChat = chats.find((c) => c.id === last);
    if (folder) set({ ...opened(folder), activeId: lastChat?.root === folder.root ? lastChat.id : null });
    else if (lastChat) {
      // The app was closed and opened again: go back to where the user was, if the folder is still there.
      const again = await api.reopen(lastChat.root).catch(() => null);
      if (again) set({ ...opened(again), activeId: lastChat.id });
    }
  },
  /** The user's choice about keeping conversations on this device covers these too. */
  setSave(save: boolean) {
    if (saving === save) return;
    saving = save;
    write();
  },
  async openFolder() {
    if (!code) return;
    try {
      const f = await code.open();
      if (f) set({ ...opened(f), activeId: latestIn(f.root), notice: "" });
    } catch (error) {
      set({ notice: plain(error) });
    }
  },
  /** Choose how file changes are saved in the open folder. Kept for that folder. */
  setEditMode(mode: EditMode) {
    const root = state.folder?.root;
    if (!root) return;
    try {
      localStorage.setItem(EDIT_MODE_KEY, JSON.stringify({ ...editModes(), [root]: mode }));
    } catch {}
    set({ editMode: mode });
  },
  newChat() {
    set({ activeId: null, notice: "" });
  },
  async selectChat(id: string) {
    const chat = state.chats.find((c) => c.id === id);
    if (!chat || !code) return;
    if (state.folder?.root !== chat.root) {
      try {
        const f = await code.reopen(chat.root);
        if (!f) return set({ notice: t("이 대화의 폴더를 찾지 못했습니다. 폴더 열기로 다시 골라 주세요.") });
        set(opened(f));
      } catch (error) {
        return set({ notice: plain(error) });
      }
    }
    set({ activeId: id, notice: "" });
  },
  removeChat(id: string) {
    if (state.busyId === id) return;
    set({
      chats: state.chats.filter((c) => c.id !== id),
      activeId: state.activeId === id ? null : state.activeId,
    });
  },
  async send(text: string) {
    const folder = state.folder;
    if (!code || !folder || state.busyId || !text.trim()) return;
    let chat = state.chats.find((c) => c.id === state.activeId && c.root === folder.root);
    if (!chat) {
      chat = {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        root: folder.root,
        folder: folder.name,
        title: text.trim().replace(/\s+/g, " ").slice(0, 60),
        items: [],
        history: [],
        at: Date.now(),
      };
      set({ chats: [chat, ...state.chats] });
    }
    const id = chat.id;
    const history = chat.history;
    said = [];
    eventChat = id;
    set({ activeId: id, busyId: id, step: 0, startedAt: Date.now(), draftReply: "", notice: "" });
    updateChat(id, (c) => ({ ...c, items: [...c.items, { kind: "user", text }], at: Date.now() }));
    try {
      await code.run({ text, history, saveAll: state.editMode === "all" });
    } catch (error) {
      updateChat(id, (c) => ({ ...c, items: [...c.items, { kind: "error", text: plain(error) }] }));
    } finally {
      // Let the last events of the request land before its reply is written into the history.
      await new Promise((r) => setTimeout(r, 60));
      updateChat(id, (c) => ({
        ...c,
        history: [
          ...c.history,
          { role: "user", text },
          { role: "assistant", text: said.join("\n\n") || "(no reply)" },
        ],
      }));
      set({ busyId: null, step: 0, startedAt: 0, draftReply: "" });
    }
  },
  answer(id: number, allow: boolean, kind: "edit" | "run", all = false) {
    const chat = state.busyId;
    if (!code || !chat) return;
    if (kind === "run" && allow)
      updateChat(chat, (c) => ({
        ...c,
        items: c.items.map((i) => (i.kind === "run" && i.id === id && !i.old ? { ...i, state: "running" } : i)),
      }));
    void code.answer(id, allow, all);
  },
  /** Put back what a saved change replaced. Throws with the reason when it cannot. */
  async undo(chatId: string, id: number) {
    if (!code) return;
    try {
      await code.undo(id);
    } catch (error) {
      throw new Error(plain(error));
    }
    updateChat(chatId, (c) => ({
      ...c,
      items: c.items.map((i) => (i.kind === "edit" && i.id === id && !i.old ? { ...i, state: "undone" } : i)),
    }));
  },
  stop() {
    void code?.stop();
  },
};
