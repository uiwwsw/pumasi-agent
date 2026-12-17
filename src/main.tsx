import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Square,
  Paperclip,
  FileText,
  ArrowUp,
  ArrowDown,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Ellipsis,
  Menu,
  PanelLeft,
  PanelRight,
  Pencil,
  RotateCcw,
  Search,
  Settings2,
  SquarePen,
  Trash2,
  Users,
  X,
  Download,
  ThumbsUp,
  ThumbsDown,
  Pin,
  PinOff,
  FileDown,
  ChevronLeft,
  MessageCircleDashed,
  CornerDownRight,
} from "lucide-react";
import {
  Chat,
  LEGACY_KEY,
  STORAGE_KEY,
  Tier,
  Workspace,
  makePreview,
  readAttachment,
  imagesOf,
  withFiles,
  ATTACH_TOTAL,
  type Attachment,
  restoreWorkspace,
  type TrailStep,
  type Message,
} from "./domain";
import {
  models,
  modelById,
  leadRanking,
  readRouting,
  ROUTING_KEY,
  INSTRUCTIONS_MAX,
  type RoutingSettings,
  modelReady,
  type ProviderStatus,
  type TeamResult,
  type Completion,
} from "./routing";
import { SecretSettings } from "./secrets";
import { ProfileCard } from "./profile-card";
import { SidePanel, type PanelTab } from "./side-panel";
import { GitHubMark } from "./github-mark";

type SettingsTab = "keys" | "answer" | "tools" | "help" | "screen" | "chats";
const SETTINGS_TABS: { id: SettingsTab; name: () => string }[] = [
  { id: "keys", name: () => t("AI 키") },
  { id: "answer", name: () => t("답하는 방식") },
  { id: "tools", name: () => t("인터넷과 도구") },
  { id: "help", name: () => t("돕기") },
  { id: "screen", name: () => t("화면") },
  { id: "chats", name: () => t("대화 저장") },
];
import { PumasiPanel, GitHubSignIn, type PumasiHistoryItem } from "./pumasi";
import { CodeWorkspace } from "./code-view";
import { CodeChatList } from "./code-list";
import { codeStore } from "./code-store";
import { KeySetup } from "./key-setup";
import {
  AskProgressView,
  applyProgress,
  emptyRun,
  finishedText,
  howLine,
  trailOf,
  logTrail,
  stamp,
  clock,
  type AskRun,
} from "./ask-progress";
import { appName, getLang, setLang, t, type Lang } from "./i18n";
import "katex/dist/katex.min.css";
import "./style.css";
import { installWebBridge } from "./web-bridge";
import { Markdown } from "./markdown";
import { CrewRoster, ModelToken } from "./crew";
import { ModePicker } from "./modes";
import { PumasiRequests, PumasiMark } from "./pumasi-requests";
import { Nudge } from "./nudge";
import { isImage, readImage, IMAGES_PER_MESSAGE } from "./image-attach";
import { runCode } from "./code-sandbox";
import { CopyButton, ShareButton, conversationMarkdown } from "./message-actions";
import { chatTitle, groupByDay, chatsFile, fileName } from "./chat-list";
import { versionsAt, withNewVersion, switchVersion, sameQuestion } from "./versions";
import { isDocument, readDocument } from "./doc-attach";
import { ReadAloudButton, DictateButton } from "./speech";
/** The installed app. Read before the web bridge fills in for the missing main process. */
const IS_DESKTOP = typeof window !== "undefined" && !!window.auroraAI;
// In a browser there is no desktop main process: the web version provides the same bridge.
installWebBridge();
/** Code mode needs a folder: the installed app, or a browser that can open one. */
const HAS_CODE = typeof window !== "undefined" && !!window.auroraAI?.code;
// The user's own choice about saving, kept apart from the saved conversations: turning saving
// off removes those, and the choice must outlive them.
const SAVE_CHOICE = "aurora.save.choice";
function readSaved(): Workspace {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const legacy = localStorage.getItem(LEGACY_KEY);
    const restored = restoreWorkspace(raw, legacy);
    // Nothing stored yet: the installed app saves conversations on this device unless the user
    // turned that off. The web version saves only when asked to.
    if (!raw && !legacy && IS_DESKTOP) return { ...restored, save: localStorage.getItem(SAVE_CHOICE) !== "off" };
    return restored;
  } catch {
    return restoreWorkspace(null, null);
  }
}
/** An error from the main process, without the wrapper Electron puts around it. */
const plainError = (error: unknown) =>
  String((error as Error)?.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const dayNames = {
  pinned: () => t("고정"),
  today: () => t("오늘"),
  yesterday: () => t("어제"),
  week: () => t("지난 7일"),
  older: () => t("그 전"),
};
// A pasted text longer than this goes in as an attached file, so the message box stays readable.
const PASTE_AS_FILE = 4000;
type Theme = "light" | "dark" | "system";
/** Hand a text to the user as a file: the browser's download, or the app's save dialog. */
function saveFile(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
const MOD_KEY = typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent) ? "⌘" : "Ctrl+";
type Pending = {
  text: string;
  modelId: string;
  selected: Tier;
  files?: Attachment[];
};
type WorkerRow = {
  taskId: string;
  title?: string;
  state:
    | "waiting"
    | "running"
    | "retry"
    | "switch"
    | "substituted"
    | "done"
    | "failed"
    | "stopped";
  model?: string;
  startedAt?: number;
  attempt?: number;
  reason?: string;
  servedBy?: string;
  note?: string;
  from?: string;
  timeoutMs?: number;
  partial?: boolean;
};

function workerLabel(w: WorkerRow): string {
  const model = w.model ? modelById(w.model).name : w.taskId;
  const getReason = () => {
    switch (w.reason) {
      case "timeout":
        return t("시간 초과");
      case "rate-limit":
        return t("무료 한도");
      case "server":
        return t("서버 오류");
      case "network":
        return t("연결 실패");
      case "error":
        return t("오류");
      case "empty":
        return t("빈 답");
      case "short":
        return t("너무 짧은 답");
      case "truncated":
        return t("답이 잘림");
      default:
        return "";
    }
  };
  if (w.state === "waiting") return t("대기");
  if (w.state === "running") {
    const elapsed = Math.max(
      0,
      Math.floor((Date.now() - (w.startedAt ?? Date.now())) / 1000),
    );
    let txt = t("{model} · {elapsed}초째", { model, elapsed });
    if (w.attempt === 2) txt += t(" · 재시도");
    if (w.timeoutMs && elapsed > w.timeoutMs / 2000) txt += t(" · 느림");
    return txt;
  }
  if (w.state === "retry") return t("{model} 다시 시키는 중 · {reason}", { model, reason: getReason() });
  if (w.state === "switch")
    return t("{from} → {model}로 교체", {
      from: w.from ? modelById(w.from).name : t("모델"),
      model,
    });
  if (w.state === "substituted")
    return t("{model} 요청, {servedBy}가 답함", {
      model,
      servedBy: w.servedBy ?? t("다른 모델"),
    });
  if (w.state === "done") {
    const txt = w.partial
      ? t("일부만 받음 · {model}", { model })
      : t("완료 · {model}", { model });
    return w.servedBy
      ? t("{txt} · {servedBy}가 대신 답함", { txt, servedBy: w.servedBy })
      : txt;
  }
  if (w.state === "failed") return t("실패 · {reason}", { reason: getReason() });
  if (w.state === "stopped") return t("답이 이미 정해져 기다리지 않음");
  return model;
}

function App() {
  const [workspace, setWorkspace] = useState(readSaved);
  // The conversation that is open. None: a new one, which starts with the first question.
  const [chatId, setChatId] = useState<string | null>(null);
  // The same, readable when an answer lands after the user has moved on.
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;
  const [draft, setDraft] = useState("");
  const [routing, setRouting] = useState<RoutingSettings>(() => {
    let saved: RoutingSettings;
    try {
      saved = readRouting(localStorage.getItem(ROUTING_KEY));
    } catch {
      saved = readRouting(null);
    }
    // The desktop app always calls real models; the browser demo never does.
    const live = !!window.auroraAI;
    return {
      ...saved,
      executor: saved.live ? saved.executor : "auto-free",
      live,
    };
  });
  const [providerStatus, setProviderStatus] = useState<ProviderStatus>({
    openai: false,
    anthropic: false,
    gemini: false,
    ollama: false,
    compat: false,
    auto: false,
  });
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [aiError, setAIErrorRaw] = useState("");
  // Electron prefixes errors from the main process; show only the message itself.
  const setAIError = (message: string) =>
    setAIErrorRaw(
      message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""),
    );
  // Until the first status read, nothing is known about keys: don't flash the key setup screen.
  const [statusLoaded, setStatusLoaded] = useState(false);
  const refreshStatus = () =>
    window.auroraAI
      ?.status()
      .then((s) => {
        setProviderStatus(s);
        setStatusLoaded(true);
      })
      .catch(() => setAIError(t("API 키 설정 상태를 확인하지 못했습니다.")));
  useEffect(() => {
    void refreshStatus();
    void window.auroraAI?.setLang?.(getLang());
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(ROUTING_KEY, JSON.stringify(routing));
    } catch {
      setAIError(t("모델 설정을 저장하지 못했습니다."));
    }
  }, [routing]);
  // The question being answered right now, shown in the conversation until the answer lands:
  // its text, the conversation it belongs to, and the messages before it. Asking again or
  // editing an earlier question leaves out what came after, but only once the new answer lands.
  const [sending, setSending] = useState<{ text: string; chat: string; base: Message[]; files?: Attachment[] } | null>(null);
  // The conversation whose newest question is held at the top of the view while its answer grows.
  const [anchored, setAnchored] = useState<string | null>(null);
  // The question being edited in place, and the conversation row being renamed or with its menu open.
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // Something just done that can be taken back from the notice line (a deleted conversation).
  const [undo, setUndo] = useState<{ label: string; run: () => void } | null>(null);
  // Files waiting to go with the next question.
  const [files, setFiles] = useState<Attachment[]>([]);
  // Files still being read (a PDF takes a moment): nothing is sent until they are in.
  const [reading, setReading] = useState(0);
  // The conversation about to start is temporary: not saved, not listed, gone when the user leaves it.
  const [tempNext, setTempNext] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // The answer so far while it streams in. The ref is read when the user stops it midway.
  const [streamed, setStreamed] = useState("");
  const streamedRef = useRef("");
  // Tokens the provider reported for the last answer. Nothing is guessed before sending.

  const [sidebar, setSidebar] = useState(
    () => !window.matchMedia("(max-width: 680px)").matches,
  );
  const [usageOpen, setUsageOpen] = useState(false);
  // Which part of the side panel is open: Pumasi first.
  const [panelTab, setPanelTab] = useState<PanelTab>("pumasi");
  useEffect(() => {
    const media = window.matchMedia("(max-width: 680px)");
    const collapse = () => {
      if (media.matches) {
        setSidebar(false);
        setUsageOpen(false);
      }
    };
    media.addEventListener("change", collapse);
    return () => media.removeEventListener("change", collapse);
  }, []);
  const [dialog, setDialog] = useState<
    "settings" | "pumasi" | "help" | null
  >(null);
  // Whose Pumasi card is open, by GitHub name.
  const [profileOf, setProfileOf] = useState<string | null>(null);
  // Which part of settings is open. Opening settings from elsewhere may name one.
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("keys");
  const openSettings = (tab: SettingsTab = "keys") => {
    setSettingsTab(tab);
    setDialog("settings");
  };
  // Pumasi mode: the user's model writes a short public request from the question, the user
  // approves it, and then it waits for another user to accept and their app to answer.
  const [help, setHelp] = useState<{
    question: string;
    /** The request other people will read. Empty while it is being written. */
    request: string;
    /** Why this question may not be posted, when it may not. */
    blocked?: string;
    writing?: boolean;
    /** Signed in, and chose to post this one without their name. */
    anonymous?: boolean;
    fallback?: boolean;
    preferredHost?: string;
    waitLonger?: boolean;
    waiting: boolean;
    stage?: "waiting" | "working" | "reviewing" | "local";
    tries?: number;
    /** When the request was posted. */
    since?: number;
    /** Why Pumasi mode cannot be used in this browser at all (web only). */
    unusable?: string;
    /** Not signed in with GitHub yet: the dialog asks for that first. */
    needLogin?: boolean;
  } | null>(null);
  // The desktop app's main process sends programs here to be run in the sandboxed frame.
  useEffect(() => window.auroraAI?.onRunCode?.(runCode), []);
  // Requests from other users that this app could take: a count in the sidebar, kept by the
  // cards at the top right (PumasiRequests).
  const [waitingRequests, setWaitingRequests] = useState(0);
  // Counts up to open the model list under the message box from elsewhere (settings).
  const [showModels, setShowModels] = useState(0);
  // What the user has to spend on help: earned by helping others, spent by asking.
  const [points, setPoints] = useState<{ joined: boolean; credits?: number; helpers?: number; watching?: number; account?: string; likes?: number; dislikes?: number } | null>(null);
  // Rate an answer received through Pumasi. Pressing the same one again takes it back.
  const rateAnswer = (message: Message, value: 1 | -1) => {
    const slot = message.from?.slot;
    const bridge = window.auroraAI?.pumasi;
    if (!slot || !bridge?.rate) return;
    const next = message.rating === value ? 0 : value;
    const set = (rating: 1 | -1 | undefined) =>
      setWorkspace((w) => {
        const fix = (m: Message) => (m.id === message.id ? { ...m, rating } : m);
        return {
          ...w,
          bundles: w.bundles.map((b) => ({ ...b, messages: b.messages.map(fix) })),
          legacyChats: w.legacyChats.map((c) => ({ ...c, messages: c.messages.map(fix) })),
        };
      });
    set(next === 0 ? undefined : next);
    bridge.rate(slot, next).catch((error) => {
      set(message.rating);
      setNotice(plainError(error));
    });
  };
  // The sidebar's Pumasi row and the side panel show the points: read them at start, and again
  // whenever a window closes, a request finishes or the side panel opens.
  const [retryHelp, setRetryHelp] = useState<{ target: string | null; question: string } | null>(null);
  const cancelledHelp = useRef(false);
  const [helpStats, setHelpStats] = useState({ attempts: 0, accepted: 0, answers: 0, waitMs: 0 });
  useEffect(() => {
    if (dialog === "settings" && settingsTab === "keys") void refreshStatus();
  }, [dialog, settingsTab]);
  const helpWaiting = !!help?.waiting;
  useEffect(() => {
    const bridge = window.auroraAI?.pumasi;
    if (!bridge || dialog || helpWaiting) return;
    let live = true;
    bridge
      .state()
      .then((st) => live && setPoints({ joined: st.joined, credits: st.me?.credits, helpers: st.me?.helpers, watching: st.me?.watching, account: st.me?.account, likes: st.me?.likes, dislikes: st.me?.dislikes }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [dialog, helpWaiting, usageOpen]);
  const openHelp = (question: string) => {
    if (help?.waiting) return setNotice(t("이미 도움을 요청하는 중입니다."));
    const bridge = window.auroraAI?.pumasi;
    setHelp({ question, request: "", writing: !!bridge, waiting: false });
    setDialog("help");
    setPoints(null);
    if (!bridge) return;
    const mine = (h: typeof help) => (h && h.question === question && !h.waiting ? h : null);
    const start = async () => {
      const st = await bridge.state().catch(() => null);
      if (st) setPoints({ joined: st.joined, credits: st.me?.credits, helpers: st.me?.helpers, watching: st.me?.watching, account: st.me?.account, likes: st.me?.likes, dislikes: st.me?.dislikes });
      // Asking is for people signed in with GitHub, in the app and on the web.
      if (!st?.me?.account) {
        setHelp((h) => (mine(h) ? { ...h!, writing: false, needLogin: true } : h));
        return;
      }
      bridge
        .prepare({ question })
        .then((r) =>
          setHelp((h) => (mine(h) ? { ...h!, writing: false, request: r.text ?? "", blocked: r.blocked } : h)),
        )
        .catch((error) => {
          setHelp((h) => (mine(h) ? null : h));
          setDialog((d) => (d === "help" ? null : d));
          setNotice(plainError(error));
        });
    };
    if (!bridge.usable) return void start();
    void bridge.usable().then((can) => {
      if (can.ok) return void start();
      setHelp((h) => (mine(h) ? { ...h!, writing: false, unusable: can.why ?? "" } : h));
    });
  };
  // Whether Pumasi mode was used in this window: the moment signing in starts to matter.
  const [pumasiUsed, setPumasiUsed] = useState(false);
  /** A request this app answered for someone else becomes a conversation of its own. */
  const keepAnswered = (done: { request: string; text: string; tokens: number; by?: string; slot?: string }) => {
    setPumasiUsed(true);
    const id = crypto.randomUUID();
    const chat = {
      id,
      title: done.request.slice(0, 38),
      tier: "standard" as const,
      pumasi: true,
      messages: [
        { id: crypto.randomUUID(), role: "user" as const, text: done.request },
        {
          id: crypto.randomUUID(),
          role: "assistant" as const,
          text: done.text,
          live: true,
          how: [t("이 요청에 내 앱이 답함"), t("토큰 {n}", { n: done.tokens.toLocaleString() })].join(" · "),
          from: { ...(done.by ? { by: done.by } : {}), ...(done.slot ? { gave: done.slot } : {}) },
        },
      ],
    };
    // Kept with the other bundles in either conversation mode, out of the model's context.
    setWorkspace((w) => ({ ...w, bundles: [...w.bundles, { ...chat, status: "grouped" as const }] }));
    // Answers given are kept in the side panel, not in the conversation.
    setPanelTab("pumasi");
    setUsageOpen(true);
  };
  // Chat: questions and answers. Code: work on files in one folder (beta).
  const [appMode, setAppMode] = useState<"chat" | "code">(() => {
    try {
      return HAS_CODE && localStorage.getItem("aurora.mode") === "code" ? "code" : "chat";
    } catch {
      return "chat";
    }
  });
  const switchAppMode = (m: "chat" | "code") => {
    setAppMode(m);
    try {
      localStorage.setItem("aurora.mode", m);
    } catch {}
  };
  // The sidebar search box filters the conversation list as you type.
  const [search, setSearch] = useState("");
  const searchBox = useRef<HTMLInputElement>(null);
  // The theme is remembered on this device; with nothing saved it follows the system.
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem("aurora.theme");
      if (saved === "light" || saved === "dark" || saved === "system") return saved;
    } catch {
      // Storage is blocked: fall through to the system setting.
    }
    return "system";
  });
  const [systemDark, setSystemDark] = useState(() => !!window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const changed = () => setSystemDark(media.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  const shownTheme = theme === "system" ? (systemDark ? "dark" : "light") : theme;
  const [storageError, setStorageError] = useState(false);
  const [notice, setNoticeRaw] = useState("");
  // A new notice replaces the old one, and with it the chance to take the old action back.
  const setNotice = (text: string) => {
    setUndo(null);
    setNoticeRaw(text);
  };
  const [workers, setWorkers] = useState<Record<string, WorkerRow>>({});
  // What the app is doing with the current question (deciding, parts, checking).
  const [run, setRun] = useState<AskRun>(emptyRun());
  // The same run, readable when the answer arrives (state read in a callback is a step behind).
  const runRef = useRef<AskRun>(run);
  const stoppedByUser = useRef(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (busy && Object.values(workers).some((w) => w.state === "running")) {
      const id = setTimeout(() => {
        setTick((t) => t + 1);
      }, 1000);
      return () => clearTimeout(id);
    }
  }, [busy, workers, tick]);
  const boardRef = useRef<HTMLOListElement>(null);
  const workerCount = Object.keys(workers).length;
  useEffect(() => {
    // Bring the in-dialog board into view once when tasks appear, not on every tick.
    if (busy && workerCount)
      boardRef.current?.scrollIntoView({ block: "nearest" });
  }, [busy, workerCount]);
  // Shown in the main view and, while a run is in progress, inside the confirm dialog that covers it.
  const workerBoard = (extra = "") =>
    Object.keys(workers).length > 0 && (
      <ol
        ref={extra ? boardRef : undefined}
        className={`worker-board${extra}`}
        aria-label={t("작업 진행 상황")}
        aria-live="polite"
      >
        {Object.values(workers).map((w) => (
          <li key={w.taskId} className={`worker-row is-${w.state}`}>
            <span className="worker-title">{w.title ?? w.taskId}</span>
            <span className="worker-state">{workerLabel(w)}</span>
          </li>
        ))}
      </ol>
    );
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const lastTurn = useRef<HTMLDivElement>(null);
  const chat = workspace.legacyChats.find((c) => c.id === chatId);
  // The question under way, when it belongs to the conversation on screen.
  const asking = sending && sending.chat === chatId ? sending : null;
  const messages = asking ? asking.base : (chat?.messages ?? []);
  const shareTitle = chat?.title || (asking ? chatTitle(asking.text) : "") || t("새 대화");
  useEffect(() => {
    document.documentElement.dataset.theme = shownTheme;
    try {
      localStorage.setItem("aurora.theme", theme);
    } catch {
      // Not saved: the theme still applies to this window.
    }
  }, [theme, shownTheme]);
  // A dialog takes the keyboard focus when it opens and gives it back when it closes.
  const modal = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!dialog) return;
    const before = document.activeElement as HTMLElement | null;
    modal.current?.focus();
    return () => before?.focus?.();
  }, [dialog]);
  // Code conversations live outside the Code screen and follow the same saving choice as chats.
  useEffect(() => {
    const code = window.auroraAI?.code;
    if (code) void codeStore.start(code, workspace.save);
  }, []);
  useEffect(() => codeStore.setSave(workspace.save), [workspace.save]);
  useEffect(() => {
    try {
      localStorage.setItem(SAVE_CHOICE, workspace.save ? "on" : "off");
      if (workspace.save)
        // A picture as the model reads it is too big to keep; its small copy stays with the message.
        // A temporary conversation is never written.
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(
            workspace.legacyChats.some((c) => c.temp)
              ? { ...workspace, legacyChats: workspace.legacyChats.filter((c) => !c.temp) }
              : workspace,
            (key, value) => (key === "image" ? undefined : value),
          ),
        );
      else {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(LEGACY_KEY);
      }
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [workspace]);
  // Opening a conversation shows its end. Asking a question puts that question at the top of the
  // view and leaves it there while the answer grows below: an answer is read from its start, and
  // a view that chases the end takes the start away. A button brings the end back.
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const listed = Boolean(messages.length || asking || aiError);
  useEffect(() => {
    const box = end.current?.closest<HTMLElement>(".conversation");
    const list = end.current?.parentElement;
    if (!box || !list) return;
    const measure = () => {
      // The newest question's turn is given the height of the view, so it can reach the top.
      box.style.setProperty("--view-h", `${box.clientHeight}px`);
      setAwayFromEnd(box.scrollHeight - box.scrollTop - box.clientHeight > 160);
    };
    const watched = new ResizeObserver(measure);
    watched.observe(list);
    watched.observe(box);
    box.addEventListener("scroll", measure, { passive: true });
    box.scrollTop = box.scrollHeight;
    measure();
    return () => {
      watched.disconnect();
      box.removeEventListener("scroll", measure);
    };
  }, [listed, chatId, appMode]);
  useEffect(() => {
    if (!sending || sending.chat !== chatId) return;
    const box = end.current?.closest<HTMLElement>(".conversation");
    const turn = lastTurn.current;
    if (!box || !turn) return;
    const top = box.scrollTop + turn.getBoundingClientRect().top - box.getBoundingClientRect().top - 14;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ top, behavior: calm ? "auto" : "smooth" });
  }, [sending]);
  const toEnd = () => {
    const box = end.current?.closest<HTMLElement>(".conversation");
    box?.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  };
  // The message box grows with what is typed, up to a part of the window.
  useEffect(() => {
    const box = input.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [draft, appMode, chatId]);
  // A conversation's menu closes on a click anywhere else.
  useEffect(() => {
    if (!menuFor) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest?.(".chat-menu, .chat-more")) setMenuFor(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuFor]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      // A new conversation can be opened while another one is still being answered.
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        newChat();
        return;
      }
      if (e.key === "Escape") setMenuFor(null);
      if (busyRef.current) return;
      if (e.key === "Escape") {
        setDialog(null);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        searchBox.current?.focus();
        searchBox.current?.select();
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  useEffect(() => {
    if (!dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    const modal = document.querySelector<HTMLElement>('[role="dialog"]');
    modal?.querySelector<HTMLElement>("input,select,button")?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !modal) return;
      const controls = [
        ...modal.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input,select,textarea",
        ),
      ];
      const first = controls[0],
        last = controls.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      previous?.focus();
    };
  }, [dialog]);
  // Attached files travel with their message, so later questions still see them.
  const contextOf = (list: Message[], pictures = true) => {
    // Pictures of the last two questions that had any go along again; older ones are not sent.
    const withPictures = pictures
      ? list.filter((m) => m.role === "user" && imagesOf(m).length).slice(-2)
      : [];
    return list.map((m) => ({
      role: m.role,
      text: m.files?.length ? withFiles(m) : m.text,
      ...(withPictures.includes(m) ? { images: imagesOf(m) } : {}),
    }));
  };
  /** A temporary conversation is gone once the user leaves it. */
  const dropTemp = (keep: string | null = null) =>
    setWorkspace((w) =>
      w.legacyChats.some((c) => c.temp && c.id !== keep)
        ? { ...w, legacyChats: w.legacyChats.filter((c) => !c.temp || c.id === keep) }
        : w,
    );
  function newChat() {
    dropTemp();
    setTempNext(false);
    setChatId(null);
    setAnchored(null);
    setEditing(null);
    setAIError("");
    setDraft("");
    setFiles([]);
    if (window.matchMedia("(max-width: 680px)").matches) setSidebar(false);
    requestAnimationFrame(() => input.current?.focus());
  }
  function openChat(id: string) {
    dropTemp(id);
    setTempNext(false);
    setChatId(id);
    setAnchored(null);
    setEditing(null);
    setAIError("");
    setDialog(null);
    if (window.matchMedia("(max-width: 680px)").matches) setSidebar(false);
  }
  function renameChat(id: string, title: string) {
    const next = title.replace(/\s+/g, " ").trim().slice(0, 80);
    if (next)
      setWorkspace((w) => ({
        ...w,
        legacyChats: w.legacyChats.map((c) => (c.id === id ? { ...c, title: next } : c)),
      }));
    setRenaming(null);
  }
  function togglePin(id: string) {
    setMenuFor(null);
    setWorkspace((w) => ({
      ...w,
      legacyChats: w.legacyChats.map((c) => {
        if (c.id !== id) return c;
        const { pinned, ...rest } = c;
        return pinned ? rest : { ...rest, pinned: true };
      }),
    }));
  }
  function downloadChat(c: Chat) {
    setMenuFor(null);
    saveFile(`${fileName(c.title)}.md`, conversationMarkdown(c.title, c.messages), "text/markdown;charset=utf-8");
  }
  /** Every conversation in one file, as plain data another program can read. */
  function downloadAll() {
    const list = workspace.legacyChats.filter((c) => !c.temp);
    saveFile(`pumasi-agent-${new Date().toISOString().slice(0, 10)}.json`, chatsFile(list, new Date()), "application/json");
  }
  /** Like deleting one: at once, with a way back on the notice line. */
  function deleteAll() {
    const gone = workspace.legacyChats;
    if (!gone.length || busyRef.current) return;
    setWorkspace((w) => ({ ...w, legacyChats: [] }));
    setDialog(null);
    newChat();
    setNoticeRaw(t("대화 {n}개를 모두 지웠습니다.", { n: gone.length }));
    setUndo({
      label: t("되돌리기"),
      run: () => {
        setWorkspace((w) => ({ ...w, legacyChats: [...gone, ...w.legacyChats.filter((c) => !gone.some((g) => g.id === c.id))] }));
        setNotice("");
      },
    });
  }
  /** Show another version of the turn that starts at question q: an earlier answer, or an earlier wording. */
  function pickVersion(q: number, to: number) {
    if (busyRef.current || !chatId) return;
    setEditing(null);
    setWorkspace((w) => ({
      ...w,
      legacyChats: w.legacyChats.map((c) => (c.id === chatId ? { ...c, messages: switchVersion(c.messages, q, to) } : c)),
    }));
  }
  /** The last answer stopped at the output limit: ask for the rest. */
  function continueAnswer() {
    if (busyRef.current) return;
    setAIError("");
    const model = modelById(routing.executor);
    void proceed({ text: t("끊긴 곳부터 이어서 써 주세요."), modelId: model.id, selected: model.tier });
  }
  /** Deleting takes effect at once; the notice line offers to take it back. */
  function deleteChat(id: string) {
    const index = workspace.legacyChats.findIndex((c) => c.id === id);
    const gone = workspace.legacyChats[index];
    if (!gone) return;
    setMenuFor(null);
    setWorkspace((w) => ({ ...w, legacyChats: w.legacyChats.filter((c) => c.id !== id) }));
    if (chatId === id) newChat();
    setNoticeRaw(t("“{title}” 대화를 지웠습니다.", { title: gone.title }));
    setUndo({
      label: t("되돌리기"),
      run: () => {
        setWorkspace((w) => {
          if (w.legacyChats.some((c) => c.id === id)) return w;
          const list = [...w.legacyChats];
          list.splice(Math.min(index, list.length), 0, gone);
          return { ...w, legacyChats: list };
        });
        setNotice("");
      },
    });
  }
  /** Ask the question behind an answer once more. The old answer stays until the new one lands. */
  function askAgain(index: number) {
    const list = chat?.messages ?? [];
    let q = index - 1;
    while (q >= 0 && list[q].role !== "user") q--;
    if (q < 0 || busyRef.current) return;
    setAIError("");
    const model = modelById(routing.executor);
    void proceed(
      { text: list[q].text, modelId: model.id, selected: model.tier, files: list[q].files },
      { base: list.slice(0, q) },
    );
  }
  /** Send an earlier question again with new wording. What followed it is replaced. */
  function sendEdited(index: number, text: string) {
    const list = chat?.messages ?? [];
    const next = text.trim();
    if (!next || busyRef.current || list[index]?.role !== "user") return;
    setAIError("");
    const model = modelById(routing.executor);
    void proceed(
      { text: next, modelId: model.id, selected: model.tier, files: list[index].files },
      { base: list.slice(0, index) },
    );
  }
  async function attach(list: FileList | File[] | null) {
    if (!list) return;
    setAIError("");
    const added: Attachment[] = [];
    setReading((n) => n + 1);
    try {
      for (const file of Array.from(list)) {
        try {
          added.push(
            isImage(file)
              ? await readImage(file as File)
              : isDocument(file)
                ? await readDocument(file)
                : await readAttachment(file),
          );
        } catch (error) {
          setAIError(error instanceof Error ? error.message : String(error));
        }
      }
    } finally {
      setReading((n) => n - 1);
    }
    setFiles((now) => {
      const next = [...now];
      for (const f of added) {
        if (f.image && next.filter((x) => x.image).length >= IMAGES_PER_MESSAGE) {
          setAIError(t("이미지는 한 질문에 {n}장까지 붙일 수 있습니다.", { n: IMAGES_PER_MESSAGE }));
          continue;
        }
        const total = next.reduce((n, x) => n + x.text.length, 0) + f.text.length;
        if (total > ATTACH_TOTAL) {
          setAIError(t("첨부는 한 질문에 모두 합쳐 18만 자까지입니다."));
          break;
        }
        next.push(f);
      }
      return next;
    });
  }
  // Enter sends. No confirmation step: the model comes from settings (Auto by default).
  function review() {
    const text = draft.trim();
    if (!text || busyRef.current || reading > 0) return;
    setAIError("");
    const model = modelById(routing.executor);
    void proceed({
      text,
      modelId: model.id,
      selected: model.tier,
      files: files.length ? files : undefined,
    });
  }
  async function proceed(p: Pending, again?: { base: Message[] }) {
    if (busyRef.current) return;
    // A new conversation gets its id now, so the question is shown in it while it is answered.
    const target = chatId ?? crypto.randomUUID();
    // A conversation that starts now may be a temporary one.
    const temp = !chatId && tempNext;
    const base = again?.base ?? chat?.messages ?? [];
    setChatId(target);
    setAnchored(target);
    setEditing(null);
    setSending({ text: p.text, chat: target, base, files: p.files });
    // A note about the last request ("중지했습니다.") does not belong to this one.
    setNotice("");
    // The question moves into the conversation right away; a failure puts it back.
    if (!again) {
      setDraft("");
      setFiles([]);
    }
    const failed = () => {
      setSending(null);
      if (!again) {
        setDraft(p.text);
        setFiles(p.files ?? []);
      }
      // A conversation that never got its first answer does not exist.
      if (!chatId) setChatId((now) => (now === target ? null : now));
    };
    // What the model reads: the question with any attached files, after the conversation so far.
    const asked = withFiles(p);
    const pictures = imagesOf(p);
    const before = contextOf(base);
    // The team works from text: its many small calls do not carry pictures.
    const beforeText = contextOf(base, false);
    let completion: Completion | null = null;
    let team: TeamResult | null = null;
    let how = "";
    let trail: ReturnType<typeof trailOf>;
    let sources: { title: string; url: string }[] = [];
    if (routing.live && routing.team && routing.pumasi && window.auroraAI?.team) {
      busyRef.current = true;
      setBusy(true);
      setAIError("");
      setWorkers({});
      const off = window.auroraAI.onTeamProgress?.((e) => {
        if (e.stage === "worker") {
          setWorkers((prev) => ({
            ...prev,
            // A fresh attempt starts clean: no stale reason or substitute from the last one.
            [e.taskId]: {
              ...prev[e.taskId],
              ...(e.state === "running"
                ? { servedBy: undefined, reason: undefined, partial: undefined }
                : {}),
              ...e,
            },
          }));
          return;
        }
        if (e.stage === "pumasi") {
          setNotice(
            t("팀 모드 · Pitch in {done}/{total} 완료 · 돕는 중 {working} · 기다리는 자리 {open}", e),
          );
          return;
        }
        setNotice(
          e.stage === "plan"
            ? t("팀 모드 · {lead}가 작업을 나누는 중", { lead: modelById(routing.lead).name })
            : e.stage === "work"
              ? t("팀 모드 · {round}회차 {index}/{total} · {worker}: {title}", {
                  round: e.round ?? 0,
                  index: e.index ?? 0,
                  total: e.total ?? 0,
                  worker: modelById(routing.worker).name,
                  title: e.title ?? "",
                })
              : e.stage === "review"
                ? t("팀 모드 · {lead}가 {round}회차 결과 검수 중", {
                    lead: modelById(routing.lead).name,
                    round: e.round ?? 0,
                  })
                : e.stage === "merge"
                  ? t("팀 모드 · {worker}가 결과를 합치는 중", {
                      worker: modelById(routing.worker).name,
                    })
                  : t("팀 모드 · 완료"),
        );
      });
      try {
        team = await window.auroraAI.team({
          lead: routing.lead,
          worker: routing.worker,
          text: asked,
          context: beforeText,
          pumasi: routing.pumasi ? { copies: routing.pumasiCopies } : undefined,
          leadOrder: routing.lead === "auto-free" ? routing.leadOrder : undefined,
        });
        completion = {
          text: t(
            "{text}\n\n—\n팀 모드 · 총괄 {lead} 입력 {leadIn} / 출력 {leadOut} · 작업 {workers} 입력 {workerIn} / 출력 {workerOut} 토큰 · 작업 {taskCount}개 · {rounds}회차{pumasi}{approved}{failed}{incomplete}{warning}{substitutions}",
            {
              text: team.text,
              lead: team.leadModel
                ? (models.find((m) => m.id === team!.leadModel)?.name ?? team.leadModel)
                : modelById(team.lead).name,
              leadIn: team.usage.lead.in,
              leadOut: team.usage.lead.out,
              workers:
                (team.workersUsed.map((id) => modelById(id).name).join(", ") ||
                  modelById(team.worker).name) ?? "",
              workerIn: team.usage.worker.in,
              workerOut: team.usage.worker.out,
              taskCount: team.tasks.length,
              rounds: team.rounds,
              pumasi: team.pumasiTasks
                ? t(" · Pitch in으로 받은 작업 {count}개", { count: team.pumasiTasks })
                : "",
              approved:
                (team.approved ? t(" · 총괄 모델 승인") : "") +
                (team.secondOpinion
                  ? t(" · 확신이 없어 {name}이(가) 한 번 더 확인", {
                      name:
                        models.find((m) => m.id === team!.secondOpinion!.model)?.name ??
                        team.secondOpinion.model,
                    })
                  : ""),
              failed: team.tasks.some((t) => t.failed)
                ? t(" · 실패 작업 {count}개", {
                    count: team.tasks.filter((t) => t.failed).length,
                  })
                : "",
              incomplete: team.tasks.some((t) => t.incomplete)
                ? t(" · 일부 작업 출력 상한 도달")
                : "",
              warning: team.warning ? t("\n주의: {warning}", { warning: team.warning }) : "",
              substitutions: [...new Set((team.substitutions ?? []).map((s) =>
                t("\n주의: {requested} 대신 {servedBy}가 답했습니다.", {
                  requested: modelById(s.requested).name,
                  servedBy: s.servedBy ?? t("다른 모델"),
                })
              ))].join(""),
            },
          ),
          model: team.lead,
          inputTokens: team.usage.lead.in + team.usage.worker.in,
          outputTokens: team.usage.lead.out + team.usage.worker.out,
          incomplete: false,
        };
      } catch (error) {
        setAIError(
          error instanceof Error
            ? error.message
            : t("팀 모드 실행에 실패했습니다."),
        );
        failed();
        return;
      } finally {
        off?.();
        busyRef.current = false;
        setBusy(false);
      }
    } else if (routing.live) {
      if (!window.auroraAI) {
        setAIError(t("Electron 앱에서 실행해 주세요."));
        failed();
        return;
      }
      busyRef.current = true;
      setBusy(true);
      setAIError("");
      setStreamed((streamedRef.current = ""));
      setRun((runRef.current = emptyRun()));
      stoppedByUser.current = false;
      const off = window.auroraAI.onAnswerDelta?.((text) => setStreamed((streamedRef.current = text)));
      const offProgress = window.auroraAI.onAskProgress?.((e) =>
        setRun((r) => (runRef.current = applyProgress(r, e))),
      );
      try {
        if (window.auroraAI.ask) {
          // The app decides how to work: answer directly, split into parts, or solve and check.
          const askedAt = Date.now();
          const r = await window.auroraAI.ask({
            text: asked,
            context: before,
            ...(pictures.length ? { images: pictures } : {}),
            model: p.modelId,
            autoOrder: routing.leadOrder.length ? routing.leadOrder : undefined,
            // The modes apply when the app picks the models, not to a model chosen by hand.
            depth: p.modelId === "auto-free" ? routing.depth : undefined,
            search: routing.webSearch !== false,
            ...(routing.instructions.trim() ? { instructions: routing.instructions.trim() } : {}),
          });
          // How it was produced, how long it took and what it cost.
          const spent = r.usage.route.out + r.usage.work.out + r.usage.check.out + r.usage.route.in + r.usage.work.in + r.usage.check.in;
          how = [howLine(r), clock(Date.now() - askedAt), spent ? t("토큰 {n}", { n: spent.toLocaleString() }) : ""].filter(Boolean).join(" · ");
          sources = [...(r.searched?.sources ?? []), ...(r.opened?.sources ?? [])].slice(0, 10);
          // The steps as they happened, then who did which part.
          const steps = [...logTrail(runRef.current), ...(trailOf(r) ?? [])];
          trail = steps.length ? steps : undefined;
          completion = {
            text: r.text,
            model: r.model ?? p.modelId,
            modelId: r.model,
            inputTokens: r.usage.route.in + r.usage.work.in + r.usage.check.in,
            outputTokens: r.usage.route.out + r.usage.work.out + r.usage.check.out,
            incomplete: !!r.incomplete,
          };
        } else
          completion = await window.auroraAI.request({
            action: "execute",
            model: p.modelId,
            text: asked,
            context: before,
            ...(pictures.length ? { images: pictures } : {}),
            maxOutputTokens: 4096,
          });
      } catch (error) {
        // Stopped midway: what was written so far stays as the answer.
        const partial = stoppedByUser.current ? (streamedRef.current || finishedText(runRef.current)).trim() : "";
        if (partial) {
          how = t("중지함");
          completion = {
            text: partial,
            model: p.modelId,
            modelId: runRef.current.answer?.model ?? undefined,
            inputTokens: 0,
            outputTokens: 0,
            incomplete: false,
          };
        } else {
          if (stoppedByUser.current) setNotice(t("중지했습니다."));
          else
            setAIError(
              error instanceof Error ? error.message : t("API 실행에 실패했습니다."),
            );
          failed();
          return;
        }
      } finally {
        off?.();
        offProgress?.();
        setStreamed((streamedRef.current = ""));
        setRun(emptyRun());
        busyRef.current = false;
        setBusy(false);
      }
    }

    const next = [
      {
        id: crypto.randomUUID(),
        role: "user" as const,
        text: p.text,
        ...(p.files ? { files: p.files } : {}),
      },
      {
        id: crypto.randomUUID(),
        role: "assistant" as const,
        text:
          team
            ? completion!.text
            : completion
              ? completion.incomplete
                ? t("{text}\n\n—\n출력 한도에 닿아 답이 중간에 끊겼을 수 있습니다.", {
                    text: completion.text,
                  })
                : completion.text
              : makePreview(),
        live: !!completion,
        model: completion?.modelId ?? p.modelId,
        ...(how ? { how } : {}),
        ...(trail ? { trail } : {}),
        ...(sources.length ? { sources } : {}),
        ...(!team && completion?.incomplete ? { cut: true } : {}),
      },
    ];
    const at = Date.now();
    // The user left a temporary conversation before its first answer came: there is nothing to keep.
    const left = temp && chatIdRef.current !== target;
    setWorkspace((w) => {
      const found = w.legacyChats.some((c) => c.id === target);
      if (!found && left) return w;
      return {
        ...w,
        legacyChats: found
          ? w.legacyChats.map((c) =>
              c.id === target
                ? {
                    ...c,
                    // Asked again or reworded: what was there stays as an earlier version of the turn.
                    messages: again ? withNewVersion(c.messages, again.base.length, next) : [...c.messages, ...next],
                    tier: p.selected,
                    at,
                  }
                : c,
            )
          : [
              ...w.legacyChats,
              { id: target, title: chatTitle(p.text) || t("새 대화"), messages: next, tier: p.selected, at, ...(temp ? { temp: true } : {}) },
            ],
      };
    });
    if (temp) setTempNext(false);
    setSending(null);
    input.current?.focus();
  }
  /** An answer can be sent out for help with the question right before it. */
  const helpFor = (list: Chat["messages"], i: number) => {
    const asked = list[i].role === "assistant" && list[i - 1]?.role === "user" ? list[i - 1].text : "";
    return asked ? () => openHelp(asked) : undefined;
  };
  /** Add one answer to a conversation: the one the help was asked from. */
  function appendAnswer(message: Chat["messages"][number], target: string | null) {
    setWorkspace((w) => ({
      ...w,
      legacyChats: w.legacyChats.map((c) =>
        c.id === target ? { ...c, messages: [...c.messages, message], at: Date.now() } : c,
      ),
    }));
  }
  async function sendHelp() {
    const bridge = window.auroraAI?.pumasi;
    if (!help || !bridge) return;
    const request = help.request.trim();
    if (!request || help.blocked) return;
    const target = chatId;
    setDialog(null);
    setHelp({ ...help, waiting: true, stage: "waiting", tries: 0, since: Date.now() });
    cancelledHelp.current = false;
    setRetryHelp(null);
    setHelpStats((s) => ({ ...s, attempts: s.attempts + 1 }));
    const askedAt = Date.now();
    let accepted = false;
    // What happened between posting and the answer, kept with the answer like any work log.
    const steps: TrailStep[] = [{ label: t("요청을 공개로 올림"), at: 0 }];
    let stage = "waiting";
    const off = bridge.onAskProgress((e) => {
      if (!accepted && (e.state === "working" || e.state === "reviewing")) {
        accepted = true;
        const elapsed = Date.now() - askedAt;
        setHelpStats((s) => ({ ...s, accepted: s.accepted + 1, waitMs: s.waitMs + elapsed }));
      }
      if (e.state !== stage) {
        stage = e.state;
        steps.push({
          at: Math.floor((Date.now() - askedAt) / 1000),
          label:
            e.state === "local" ? t("내 무료 모델이 답하는 중입니다.") :
            e.state === "working"
              ? t("다른 사용자의 앱이 수락해 풀기 시작함")
              : e.state === "reviewing"
                ? t("답이 도착해 내 앱이 검수함")
                : t("받은 답이 검수에서 떨어져 다른 사람을 다시 기다림"),
        });
      }
      setHelp((h) => (h?.waiting ? { ...h, stage: e.state, tries: e.tries } : h));
    });
    try {
      const r = await bridge.ask(request, {
        anonymous: help.anonymous === true,
        fallback: help.fallback === true,
        preferredHost: help.preferredHost,
        waitLonger: help.waitLonger === true,
      });
      if (cancelledHelp.current) return;
      if (r.local) {
        appendAnswer({
          id: crypto.randomUUID(), role: "assistant", text: r.text, live: true,
          how: [t("수락한 사람이 없어 내 무료 모델이 답했습니다."), clock(Date.now() - askedAt)].join(" · "),
        }, target);
        return;
      }
      setHelpStats((s) => ({ ...s, answers: s.answers + 1 }));
      setPumasiUsed(true);
      appendAnswer({
        id: crypto.randomUUID(),
        role: "assistant",
        text: r.text,
        live: true,
        pumasi: true,
        from: { ...(r.slot ? { slot: r.slot } : {}), ...(r.by ? { by: r.by } : {}) },
        trail: steps.length > 1 ? steps : undefined,
        how: [
          r.recomputed ? t("검수 통과, 다시 계산해 같은 값") : r.checked ? t("검수 통과") : t("검수하지 못함"),
          clock(Date.now() - askedAt),
        ].join(" · "),
      }, target);
    } catch (error) {
      setNotice(plainError(error));
      if (!cancelledHelp.current) setRetryHelp({ target, question: help.question });
    } finally {
      off();
      setHelp(null);
    }
  }
  // Settings, one part at a time. Parts that cannot work here (the web) are left out.
  const canHelp = !!window.auroraAI?.pumasi;
  const settingsTabs = SETTINGS_TABS.filter(
    (x) => (x.id !== "tools" || !!window.auroraAI?.canSearch) && (x.id !== "help" || canHelp),
  );
  // What went through Pumasi on this device: requests answered for others, answers received.
  const pumasiHistory: PumasiHistoryItem[] = [
    ...workspace.legacyChats
      .filter((c) => c.messages.some((m) => m.pumasi))
      .map((c) => ({ kind: "got" as const, title: c.title })),
    ...workspace.bundles.filter((b) => b.pumasi).map((b) => ({ kind: "gave" as const, title: b.title })),
  ].reverse();
  // The side panel reads Pumasi answers out of both: requests answered for others, and conversations.
  const panelBundles = useMemo(
    () => [...workspace.bundles, ...workspace.legacyChats.map((c) => ({ ...c, status: "active" as const }))],
    [workspace.bundles, workspace.legacyChats],
  );
  // No key that can answer yet: show the key setup instead of a message box that cannot work.
  const needsKey =
    routing.live &&
    statusLoaded &&
    !modelReady(routing.executor, providerStatus) &&
    !(routing.team && modelReady(routing.worker, providerStatus));
  const query = search.trim().toLowerCase();
  const groups = groupByDay(
    workspace.legacyChats.filter(
      (c) =>
        !c.temp &&
        (!query ||
          `${c.title} ${c.messages.map((m) => m.text).join(" ")}`.toLowerCase().includes(query)),
    ),
    Date.now(),
  );
  const ready = Object.values(providerStatus.models ?? {}).filter(Boolean).length;
  // The newest question and what follows it are one turn, kept together at the end of the list.
  const turnAt = asking ? messages.length : messages.findLastIndex((m) => m.role === "user");
  const earlier = turnAt < 0 ? messages : messages.slice(0, turnAt);
  const latest = turnAt < 0 ? [] : messages.slice(turnAt);
  const view = (m: Message, i: number) => {
    // Earlier versions of a turn belong to its question. Asked again with the same words, the
    // arrows sit under the answer; reworded, under the question.
    const q = m.role === "user" ? i : messages[i - 1]?.role === "user" ? i - 1 : -1;
    const kept = q >= 0 && !asking ? versionsAt(messages, q) : null;
    const here = kept && (m.role === "user") !== sameQuestion(messages, q);
    return (
    <MessageView
      key={m.id}
      message={m}
      busy={busy}
      onHelp={helpFor(messages, i)}
      onRate={rateAnswer}
      onProfile={setProfileOf}
      versions={kept && here ? { ...kept, onSwitch: (to) => pickVersion(q, to) } : undefined}
      onContinue={!asking && m.cut && i === messages.length - 1 ? continueAnswer : undefined}
      onAgain={!asking && m.role === "assistant" && messages[i - 1]?.role === "user" && !m.pumasi && !m.from && m.live ? () => askAgain(i) : undefined}
      editing={editing?.id === m.id ? editing.text : null}
      onEdit={asking ? undefined : (text) => setEditing(text === null ? null : { id: m.id, text })}
      onSendEdit={(text) => sendEdited(i, text)}
    />
    );
  };
  return (
    <div
      className={`app ${sidebar ? "" : "sidebar-closed"} ${usageOpen ? "" : "usage-closed"} ${MAC_WINDOW ? "mac-window" : ""}`}
    >
      <PumasiRequests onAnswered={keepAnswered} onCount={setWaitingRequests} onNeedLogin={() => setDialog("pumasi")} />
      <aside className="sidebar" aria-label={t("사이드바")}>
        <div className="window-space" />
        <div className="brand">
          {/* The app icon: ㅍ, the first letter of 푸마시, drawn as two posts carrying a beam. */}
          <svg className="brand-mark" viewBox="0 0 1024 1024" aria-hidden="true">
            <rect x="18" y="18" width="988" height="988" rx="222" fill="currentColor" />
            <rect x="245" y="267" width="534" height="106" rx="53" fill="#fffdf6" />
            <rect x="203" y="651" width="618" height="106" rx="53" fill="#fffdf6" />
            <rect x="341" y="352" width="106" height="320" fill="#fffdf6" />
            <rect x="577" y="352" width="106" height="320" fill="#fffdf6" />
          </svg>
          <strong>{appName()}</strong>
          <button
            className="icon-button"
            aria-label={t("사이드바 접기")}
            onClick={() => setSidebar(false)}
          >
            <PanelLeft size={17} />
          </button>
        </div>
        {appMode === "code" && <CodeChatList />}
        {appMode === "chat" && (
          <>
            <nav className="primary-nav">
              <button className="nav-item new-chat" onClick={newChat}>
                <SquarePen size={16} />
                <span>{t("새 대화")}</span>
                <kbd>{MOD_KEY === "⌘" ? "⇧⌘O" : "Ctrl+Shift+O"}</kbd>
              </button>
            </nav>
            <label className="side-search">
              <Search size={14} />
              <input
                ref={searchBox}
                type="search"
                aria-label={t("대화 검색")}
                placeholder={t("대화 검색")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSearch("");
                }}
              />
              {!search && <kbd>{MOD_KEY}K</kbd>}
            </label>
            <div className="chat-list">
              {groups.length ? (
                groups.map((g) => (
                  <section key={g.label} aria-label={dayNames[g.label]()}>
                    <h3 className="section-label">{dayNames[g.label]()}</h3>
                    {g.items.map((c) => (
                      <div
                        key={c.id}
                        className={`chat-item${chatId === c.id ? " active" : ""}${menuFor === c.id ? " menu-open" : ""}`}
                      >
                        {renaming?.id === c.id ? (
                          <input
                            className="chat-rename"
                            aria-label={t("대화 이름")}
                            autoFocus
                            maxLength={80}
                            value={renaming.title}
                            onChange={(e) => setRenaming({ id: c.id, title: e.target.value })}
                            onFocus={(e) => e.target.select()}
                            onBlur={() => renameChat(c.id, renaming.title)}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing) return;
                              if (e.key === "Enter") renameChat(c.id, renaming.title);
                              if (e.key === "Escape") {
                                e.stopPropagation();
                                setRenaming(null);
                              }
                            }}
                          />
                        ) : (
                          <>
                            <button
                              type="button"
                              className="chat-open"
                              aria-current={chatId === c.id ? "page" : undefined}
                              onClick={() => openChat(c.id)}
                            >
                              <span>{c.title}</span>
                            </button>
                            <button
                              type="button"
                              className="chat-more"
                              aria-label={t("“{title}” 대화 메뉴", { title: c.title })}
                              aria-haspopup="menu"
                              aria-expanded={menuFor === c.id}
                              onClick={() => setMenuFor(menuFor === c.id ? null : c.id)}
                            >
                              <Ellipsis size={15} />
                            </button>
                            {menuFor === c.id && (
                              <div className="chat-menu" role="menu">
                                <button type="button" role="menuitem" onClick={() => togglePin(c.id)}>
                                  {c.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                                  {c.pinned ? t("고정 풀기") : t("위에 고정")}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setMenuFor(null);
                                    setRenaming({ id: c.id, title: c.title });
                                  }}
                                >
                                  <Pencil size={14} />
                                  {t("이름 바꾸기")}
                                </button>
                                <button type="button" role="menuitem" onClick={() => downloadChat(c)}>
                                  <FileDown size={14} />
                                  {t("파일로 받기")}
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="danger"
                                  disabled={sending?.chat === c.id}
                                  onClick={() => deleteChat(c.id)}
                                >
                                  <Trash2 size={14} />
                                  {t("대화 지우기")}
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    ))}
                  </section>
                ))
              ) : (
                <div className="empty-history">
                  {query ? t("찾는 대화가 없습니다.") : t("아직 대화가 없습니다.")}
                </div>
              )}
              {!IS_DESKTOP && !workspace.save && !query && groups.length > 0 && (
                // On the web nothing is kept unless asked: said where the list is, before it is gone.
                <p className="unsaved-note">
                  {t("저장을 켜지 않아 창을 닫으면 이 대화가 사라집니다.")}
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspace((w) => ({ ...w, save: true }));
                      setNotice(t("이제 이 브라우저에 대화를 저장합니다."));
                    }}
                  >
                    {t("이 브라우저에 저장")}
                  </button>
                </p>
              )}
            </div>
          </>
        )}
        <div className="sidebar-bottom">
          {/* Pumasi is what the app is for: its state is always in view, not inside settings. */}
          <button className="account pumasi-status" onClick={() => setDialog("pumasi")}>
            <PumasiMark size={18} />
            <span>
              <strong>{getLang() === "en" ? "Pumasi" : "푸마시"}</strong>
              <small>
                {points?.joined
                  ? t("내 점수 {n}", { n: (points.credits ?? 0).toLocaleString() })
                  : t("막히면 서로 돕기")}
              </small>
            </span>
            {waitingRequests > 0 && (
              <span className="nav-count" title={t("수락을 기다리는 요청 {n}개", { n: waitingRequests })}>
                {waitingRequests}
              </span>
            )}
          </button>
          <button className="account" onClick={() => setDialog("settings")}>
            <span>
              <strong>{t("설정")}</strong>
              <small>{ready > 0 ? t("쓸 수 있는 무료 모델 {n}개", { n: ready }) : t("AI 키 · 화면 · 저장")}</small>
            </span>
            <Settings2 size={16} />
          </button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">
            {!sidebar && (
              <button
                className="icon-button"
                aria-label={t("사이드바 열기")}
                onClick={() => setSidebar(true)}
              >
                <Menu size={18} />
              </button>
            )}
            <span>{appName()}</span>
            <ChevronRight size={13} />
            <strong>
              {appMode === "code" ? t("코드") : shareTitle}
            </strong>
            {appMode === "chat" && (chat?.temp || (!chat && tempNext)) && <em className="temp-chip">{t("임시")}</em>}
          </div>
          {HAS_CODE && (
            <div className="mode-switch" role="tablist" aria-label={t("모드")}>
              {(["chat", "code"] as const).map((m) => (
                <button
                  key={m}
                  role="tab"
                  aria-selected={appMode === m}
                  className={appMode === m ? "active" : ""}
                  onClick={() => switchAppMode(m)}
                >
                  {m === "chat" ? t("채팅") : t("코드")}
                </button>
              ))}
            </div>
          )}
          <div className="top-actions">
            {appMode === "chat" && !chat && !asking && !needsKey && (
              // Only a conversation that has not started can be made temporary.
              <button
                className={`icon-button${tempNext ? " pressed" : ""}`}
                aria-label={t("임시 대화")}
                aria-pressed={tempNext}
                title={t("임시 대화: 저장하지 않고 목록에도 남기지 않습니다.")}
                onClick={() => setTempNext((v) => !v)}
              >
                <MessageCircleDashed size={17} />
              </button>
            )}
            {appMode === "chat" && messages.length > 0 && (
              // The whole conversation as text: the system share sheet where there is one,
              // otherwise the clipboard.
              <ShareButton
                title={shareTitle}
                text={conversationMarkdown(shareTitle, messages)}
              />
            )}
            {appMode === "chat" && (
              <button
                className="icon-button"
                aria-label={t("옆 패널 전환")}
                aria-pressed={usageOpen}
                onClick={() => setUsageOpen((v) => !v)}
              >
                <PanelRight size={17} />
              </button>
            )}
          </div>
        </header>
        {notice && (
          <div className="inline-notice" role="status">
            {notice}
            {undo && (
              <button type="button" className="notice-undo" onClick={undo.run}>
                {undo.label}
              </button>
            )}
            <button aria-label={t("알림 닫기")} onClick={() => setNotice("")}>
              <X size={13} />
            </button>
          </div>
        )}
        {needsKey ? (
          <div className="conversation">
            <KeySetup
              onAdded={(message) => {
                setNotice(message);
                void refreshStatus();
              }}
            />
          </div>
        ) : appMode === "code" ? (
          <CodeWorkspace />
        ) : (
          <>
        {workerBoard()}
        <div className="conversation">
          {!messages.length && !asking && !aiError ? (
            <section className="welcome">
              <h1>{t("무엇을 도와드릴까요?")}</h1>
              {tempNext && (
                <p className="welcome-temp">
                  {t("임시 대화입니다. 저장하지 않고 목록에도 남지 않습니다. 다른 대화로 옮기거나 창을 닫으면 사라집니다.")}
                </p>
              )}
                  <div className="welcome-pumasi">
                    <p>
                      <PumasiMark size={16} />
                      <strong>{t("막히면 푸마시 하세요.")}</strong>{" "}
                      {t("내 질문을 다른 사람의 앱이 풀어 주고, 내 앱은 다른 사람의 질문을 풉니다. 도운 만큼 점수가 쌓이고, 그 점수로 도움을 받습니다.")}
                    </p>
                    <p className="welcome-pumasi-now">
                      {points?.joined
                        ? [
                            t("내 점수 {n}", { n: (points.credits ?? 0).toLocaleString() }),
                            (points.watching ?? 0) > 0 ? t("지금 요청이 뜨는 앱 {n}개", { n: points.watching ?? 0 }) : "",
                            (points.helpers ?? 0) > 0 ? t("자동으로 돕는 앱 {n}개", { n: points.helpers ?? 0 }) : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : t("답 아래의 “푸마시 하기”를 처음 누르면 바로 가입됩니다. 초대는 필요 없습니다.")}
                    </p>
                  </div>
                  <p className="welcome-usual">
                    {t("평소에는 연결한 무료 모델이 이어 가며 답합니다. 양이 많으면 나눠서 동시에 풀고, 계산은 프로그램을 돌려 답합니다.")}
                  </p>
                  <CrewRoster
                    status={providerStatus}
                    order={routing.leadOrder}
                    onAdd={() => setDialog("settings")}
                  />
            </section>
          ) : (
            <section className="messages" aria-label={t("대화 내용")}>
              {earlier.map(view)}
              <div className={`last-turn${anchored && anchored === chatId ? " anchored" : ""}`} ref={lastTurn}>
                {latest.map((m, i) => view(m, earlier.length + i))}
                {asking && (
                  <>
                    <MessageView
                      message={{ id: "sending", role: "user", text: asking.text, files: asking.files }}
                    />
                    <AskProgressView
                      run={run}
                      writing={Boolean(streamed)}
                      onSkip={(id) => void window.auroraAI?.askControl?.("skip", id)}
                      onFinish={() => void window.auroraAI?.askControl?.("finish")}
                      onHelp={() => openHelp(asking.text)}
                    />
                    {streamed || finishedText(run) ? (
                      // Finished parts show right away; a single answer shows as it is written.
                      <article className="message assistant">
                        <div className="message-text"><Markdown text={finishedText(run) || streamed} /></div>
                      </article>
                    ) : null}
                  </>
                )}
                {aiError && !asking && (
                  <p className="api-error" role="alert">
                    {aiError}
                  </p>
                )}
              </div>
              <div ref={end} />
            </section>
          )}
        </div>
        <div className="composer-area">
          {awayFromEnd && (
            <button type="button" className="to-end" aria-label={t("맨 아래로")} title={t("맨 아래로")} onClick={toEnd}>
              <ArrowDown size={16} />
            </button>
          )}
          {appMode === "chat" && !help?.waiting && (
            <Nudge
              desktop={IS_DESKTOP}
              answers={messages.filter((m) => m.role === "assistant").length}
              pumasiUsed={pumasiUsed}
              onNotice={setNotice}
            />
          )}
          {retryHelp && retryHelp.target === chatId && appMode === "chat" && !help?.waiting && (
            <div className="help-waiting">
              <button type="button" onClick={() => openHelp(retryHelp.question)}>{t("같은 질문으로 다시 요청")}</button>
              <button type="button" onClick={() => setRetryHelp(null)}>{t("닫기")}</button>
            </div>
          )}
          {help?.waiting && (
            <p className="help-waiting" role="status">
              <Users size={14} />
              <span>
                {help.stage === "local" ? t("내 무료 모델이 답하는 중입니다.") : help.stage === "reviewing"
                  ? t("받은 답을 검수하는 중입니다.")
                  : help.stage === "working"
                    ? t("수락한 사용자의 앱이 푸는 중입니다.")
                    : help.tries
                      ? t("받은 답이 검수에서 떨어져 다른 사람을 기다리는 중입니다.")
                      : t("수락할 사람을 기다리는 중입니다.")}
              </span>
              <button type="button" onClick={() => { cancelledHelp.current = true; void window.auroraAI?.pumasi?.askCancel(); }}>
                {t("요청 거두기")}
              </button>
            </p>
          )}
          <div
            className="composer"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("Files")) e.preventDefault();
            }}
            onDrop={(e) => {
              if (!e.dataTransfer.files.length) return;
              e.preventDefault();
              void attach(e.dataTransfer.files);
            }}
          >
            <textarea
              ref={input}
              aria-label={t("메시지")}
              placeholder={t("무엇이든 물어보세요")}
              rows={1}
              maxLength={60000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onPaste={(e) => {
                // Copied files are attached; a long text goes in as a file instead of filling the box.
                const data = e.clipboardData;
                if (data.files.length) {
                  e.preventDefault();
                  void attach(data.files);
                  return;
                }
                const text = data.getData("text/plain");
                if (text.length > PASTE_AS_FILE) {
                  e.preventDefault();
                  void attach([new File([text], `${t("붙여 넣은 글")} ${files.length + 1}.txt`, { type: "text/plain" })]);
                }
              }}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  review();
                }
              }}
            />
            {(files.length > 0 || reading > 0) && (
              <div className="attach-chips">
                {files.map((f, i) => (
                  <span className={`attach-chip ${f.thumb ? "has-picture" : ""}`} key={`${f.name}-${i}`}>
                    {f.thumb ? <img src={f.thumb} alt="" /> : <FileText size={12} />}
                    {f.name}
                    <button
                      type="button"
                      aria-label={t("{name} 빼기", { name: f.name })}
                      onClick={() => setFiles((x) => x.filter((_, k) => k !== i))}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
                {reading > 0 && (
                  <span className="attach-chip is-reading" role="status">
                    {t("파일을 읽는 중")}
                  </span>
                )}
              </div>
            )}
            <div className="composer-toolbar">
              <button
                type="button"
                className="icon-button attach-button"
                aria-label={t("파일이나 이미지 붙이기")}
                title={t("이미지, PDF, Word·PowerPoint·Excel 문서, 텍스트 파일을 붙입니다. 화면 캡처는 붙여 넣어도 됩니다.")}
                onClick={() => fileInput.current?.click()}
              >
                <Paperclip size={15} />
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  void attach(e.target.files);
                  e.target.value = "";
                }}
              />
              {!IS_DESKTOP && (
                // Speech is turned into text by the browser itself; the installed app has no such service.
                <DictateButton
                  disabled={busy}
                  onText={(said) => setDraft((d) => (d.trim() ? `${d.replace(/\s+$/, "")} ${said}` : said))}
                  onError={setNotice}
                />
              )}
              <ModePicker
                depth={routing.depth}
                executor={routing.executor}
                status={providerStatus}
                onPick={(depth) => setRouting((r) => ({ ...r, executor: "auto-free", depth }))}
                onModel={(id) => setRouting((r) => ({ ...r, executor: id }))}
                onNeedKey={() => setDialog("settings")}
                showModels={showModels}
              />
              {busy && window.auroraAI?.askControl ? (
                <button
                  className="send-button"
                  aria-label={t("중지")}
                  onClick={() => {
                    stoppedByUser.current = true;
                    void window.auroraAI?.askControl?.("stop");
                  }}
                >
                  <Square size={13} fill="currentColor" />
                </button>
              ) : (
                <button
                  className="send-button"
                  aria-label={t("보내기")}
                  disabled={!draft.trim() || busy || reading > 0}
                  onClick={review}
                >
                  <ArrowUp size={19} />
                </button>
              )}
            </div>
          </div>
          <div className="composer-footnote">
            <span>{t("Enter 보내기 · Shift + Enter 줄바꿈")}</span>
          </div>
        </div>
          </>
        )}
      </main>
      {usageOpen && appMode === "chat" && (
        <SidePanel
          tab={panelTab}
          onTab={setPanelTab}
          onClose={() => setUsageOpen(false)}
          bundles={panelBundles}
          messages={messages}
          points={points}
          onProfile={setProfileOf}
          onJump={openChat}
          onAsk={(text) => {
            setDraft(text);
            document.querySelector<HTMLTextAreaElement>('textarea[aria-label="메시지"], textarea[aria-label="Message"]')?.focus();
          }}
        />
      )}
      {dialog && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busyRef.current) {
              setDialog(null);
            }
          }}
        >
          <section
            className={`modal${dialog === "settings" ? " settings-modal" : ""}`}
            ref={modal}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
          >
            <header>
              <h2 id="dialog-title">
                {dialog === "settings" ? t("설정") : t("푸마시")}
              </h2>
              <button
                className="icon-button"
                aria-label={t("닫기")}
                disabled={busy}
                onClick={() => {
                  setDialog(null);
                }}
              >
                <X size={18} />
              </button>
            </header>
            {dialog === "help" ? (
              window.auroraAI?.pumasi && !help?.unusable ? (
                <div className="help-confirm">
                  {help?.needLogin ? (
                    <GitHubSignIn
                      reason={t("푸마시를 요청하려면 GitHub로 로그인합니다.")}
                      onDone={() => help && openHelp(help.question)}
                    />
                  ) : help?.writing ? (
                    <p className="help-writing" role="status">
                      {t("내 모델이 질문을 짧은 요청으로 줄이는 중입니다.")}
                    </p>
                  ) : help?.blocked ? (
                    <>
                      <p role="alert">
                        <strong>{t("이 질문은 푸마시로 올릴 수 없습니다.")}</strong>
                      </p>
                      <p className="help-blocked">{t("이유: {why}", { why: help.blocked })}</p>
                      <p className="small-copy">
                        {t("올린 요청은 다른 사용자 누구나 읽습니다. 개인정보나 민감한 내용이 든 질문은 내 모델로만 푸세요.")}
                      </p>
                    </>
                  ) : (
                    <>
                      <p>
                        <strong>{t("아래 요청이 다른 사용자에게 공개됩니다.")}</strong>{" "}
                        {t("누군가 수락하면 그 사람의 앱이 풀어서 답을 보내 줍니다.")}
                      </p>
                      <textarea
                        aria-label={t("공개할 요청")}
                        value={help?.request ?? ""}
                        maxLength={1500}
                        onChange={(e) => setHelp((h) => (h ? { ...h, request: e.target.value } : h))}
                        rows={4}
                      />
                      {points?.account && (
                        <label className="help-name">
                          <input
                            type="checkbox"
                            checked={help?.anonymous === true}
                            onChange={(e) => setHelp((h) => (h ? { ...h, anonymous: e.target.checked } : h))}
                          />
                          {t("이름(@{name}) 숨기고 올리기", { name: points.account })}
                        </label>
                      )}
                      <p className="small-copy">
                        {t("내 모델이 질문을 줄여 쓴 글입니다. 원래 질문, 첨부 파일, 앞선 대화는 나가지 않습니다. 고쳐 쓰면 올리기 전에 다시 확인합니다. 다른 사용자 화면에 30초 동안 뜨고, 받은 답은 검수한 뒤에 보여 드립니다.")}
                      </p>
                      {window.auroraAI?.pumasi?.web && (
                        <p className="small-copy">
                          {t("웹에서는 이 브라우저에 만든 기기 열쇠로 요청합니다. 이 브라우저를 같이 쓰는 사람도 그 열쇠로 요청할 수 있고, 사이트 데이터를 지우면 열쇠와 거기 붙은 점수가 사라집니다.")}
                        </p>
                      )}
                    </>
                  )}
                  {help && !help.blocked && !help.needLogin && !help.writing && (
                    <>
                      <label className="small-copy">
                        <input type="checkbox" checked={!!help.fallback}
                          onChange={(e) => setHelp({ ...help, fallback: e.target.checked })} />
                        {help.waitLonger
                          ? t("3분 안에 수락한 사람이 없으면 공개한 요청만 내 무료 모델로 보내기")
                          : t("45초 안에 수락한 사람이 없으면 공개한 요청만 내 무료 모델로 보내기")}
                      </label>
                      <label className="small-copy">
                        <select
                          aria-label={t("선호 무료 제공자")}
                          value={help.preferredHost ?? ""}
                          onChange={(e) => setHelp({ ...help, preferredHost: e.target.value || undefined })}
                        >
                          <option value="">{t("자동 (기본)")}</option>
                          <option value="nvidia">{t("NVIDIA")}</option>
                          <option value="groq">{t("Groq")}</option>
                          <option value="google">{t("Google")}</option>
                          <option value="openrouter">{t("OpenRouter")}</option>
                        </select>
                        {t("선택한 제공자 이름은 공개됩니다. 해당 키를 빌려줄 앱이 없으면 다른 제공자가 답할 수 있습니다.")}
                      </label>
                      <label className="small-copy">
                        <input type="checkbox" checked={!!help.waitLonger}
                          onChange={(e) => setHelp({ ...help, waitLonger: e.target.checked })} />
                        {t("3분까지 기다리기 (기본 45초)")}
                      </label>
                    </>
                  )}
                  {helpStats.attempts > 0 && (
                    <p className="small-copy">
                      {t("이 창에서 요청 {n}회 · 수락 {a}회 · 받은 답 {r}개", {
                        n: helpStats.attempts, a: helpStats.accepted, r: helpStats.answers,
                      })}
                      {helpStats.accepted > 0 && t(" · 수락까지 평균 {s}초", { s: Math.round(helpStats.waitMs / helpStats.accepted / 1000) })}
                    </p>
                  )}
                  {points && !help?.blocked && !help?.needLogin && (
                    <p className="small-copy help-points">
                      {!points.joined
                        ? t("처음 요청하면 바로 가입됩니다. 가입할 때 받는 점수로 도움을 요청하고, 다른 사람을 도우면 점수가 쌓입니다.")
                        : (points.credits ?? 0) > 0
                          ? t("내 점수 {n}. 도움을 받으면 쓴 만큼 줄고, 다른 사람을 도우면 그만큼 쌓입니다.", { n: (points.credits ?? 0).toLocaleString() })
                          : t("점수가 없습니다. 다른 사람을 도우면 점수가 쌓이고, 그만큼 도움을 요청할 수 있습니다.")}
                    </p>
                  )}
                  {points?.joined && points.helpers !== undefined && !help?.blocked && !help?.needLogin && (
                    <p className="small-copy help-helpers">
                      {points.helpers > 0 || (points.watching ?? 0) > 0
                        ? t("지금 요청이 뜨는 앱 {w}개, 자동으로 돕는 앱 {h}개.", { w: points.watching ?? 0, h: points.helpers })
                        : t("지금 요청을 받을 앱이 없습니다. 올려도 수락할 사람이 없을 수 있습니다.")}
                    </p>
                  )}
                  <div className="help-confirm-actions">
                    <button type="button" onClick={() => setDialog(null)}>
                      {t("취소")}
                    </button>
                    {!help?.needLogin && (
                    <button
                      type="button"
                      className="primary-button"
                      disabled={!help?.request.trim() || !!help?.blocked || help?.writing || (points?.joined === true && points.credits === 0)}
                      onClick={() => void sendHelp()}
                    >
                      {t("공개하고 요청")}
                    </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="desktop-only">
                  <p>{help?.unusable || t("푸마시는 데스크톱 앱에서만 쓸 수 있습니다.")}</p>
                  <a
                    className="primary-button"
                    href="https://yatko.app/uiwwsw/pumasi-agent"
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Download size={16} />
                    {t("데스크톱 앱 받기")}
                  </a>
                </div>
              )
            ) : dialog === "pumasi" ? (
              window.auroraAI?.pumasi ? (
                <PumasiPanel part="home" history={pumasiHistory} onSettings={() => openSettings("help")} />
              ) : (
                <div className="desktop-only">
                  <p>{t("이 브라우저에서는 푸마시를 쓸 수 없습니다.")}</p>
                </div>
              )
            ) : (
              <div className="settings-layout">
                <nav className="settings-nav" aria-label={t("설정 항목")}>
                  {settingsTabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      aria-current={settingsTab === tab.id ? "page" : undefined}
                      onClick={() => setSettingsTab(tab.id)}
                    >
                      {tab.name()}
                    </button>
                  ))}
                  <p className="app-version">{appName()} {__APP_VERSION__}</p>
                </nav>
                <div className="settings-body">
                  <h3>{settingsTabs.find((x) => x.id === settingsTab)?.name()}</h3>
                  {settingsTab === "keys" && (
                <SecretSettings
                  status={providerStatus}
                  onChanged={() => void refreshStatus()}
                  onPickModel={() => {
                    setDialog(null);
                    setShowModels((n) => n + 1);
                  }}
                />
                  )}
                  {settingsTab === "answer" && (
                    <>
                      <p className="small-copy">
                        {t("그대로 두면 알아서 고릅니다. 무료 모델이 먼저 답하고, 무료 한도가 모두 막히면 넣어 둔 유료 키를 씁니다. 한 번에 한 모델만 쓰려면 입력창 아래 메뉴의 “모델 고르기”에서 고릅니다.")}
                      </p>
                      <label className="setting-row instructions-row">
                        <span>
                          <strong>{t("맞춤 지침")}</strong>
                          <small>
                            {t("나에 대해 알아 둘 것과 원하는 답의 방식을 적어 두면 모든 답에 반영합니다. 이 기기에만 저장하고 내 질문과 함께 모델에 보내므로, 길수록 토큰을 더 씁니다. 푸마시로 올리는 요청과 코드 모드에는 붙지 않습니다.")}
                          </small>
                        </span>
                        <textarea
                          aria-label={t("맞춤 지침")}
                          rows={5}
                          maxLength={INSTRUCTIONS_MAX}
                          placeholder={t("예: 존댓말로 짧게 답해 주세요. 저는 프런트엔드 개발자이고 예시 코드는 TypeScript로 보고 싶습니다.")}
                          value={routing.instructions}
                          onChange={(e) => setRouting((r) => ({ ...r, instructions: e.target.value }))}
                        />
                      </label>
                  {routing.lead === "auto-free" && (
                    <div className="setting-row lead-order">
                      <span>
                        <strong>{t("모델 순서")}</strong>
                        <small>
                          {t(
                            "측정한 실력 순서입니다. 앞에 있는 모델부터 쓰고, 한도에 걸리면 다음 순위가 이어받습니다.",
                          )}
                        </small>
                      </span>
                      <ol>
                        {leadRanking(routing.leadOrder).map((m, i, all) => (
                          <li key={m.id}>
                            <span>{m.name}</span>
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={t("{name} 위로", { name: m.name })}
                              disabled={i === 0}
                              onClick={() => {
                                const ids = all.map((x) => x.id);
                                [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
                                setRouting((r) => ({ ...r, leadOrder: ids }));
                              }}
                            >
                              <ChevronUp size={14} />
                            </button>
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={t("{name} 아래로", { name: m.name })}
                              disabled={i === all.length - 1}
                              onClick={() => {
                                const ids = all.map((x) => x.id);
                                [ids[i + 1], ids[i]] = [ids[i], ids[i + 1]];
                                setRouting((r) => ({ ...r, leadOrder: ids }));
                              }}
                            >
                              <ChevronDown size={14} />
                            </button>
                          </li>
                        ))}
                      </ol>
                      {routing.leadOrder.length > 0 && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => setRouting((r) => ({ ...r, leadOrder: [] }))}
                        >
                          {t("측정 순서로 되돌리기")}
                        </button>
                      )}
                    </div>
                  )}
                    </>
                  )}
                  {settingsTab === "tools" && (
                  <label className="setting-row">
                    <span>
                      <strong>{t("인터넷 검색")}</strong>
                      <small>
                        {t("모델이 모르거나 바뀌었을 수 있는 내용이면 앱이 검색해서 답하고, 질문에 적은 웹 주소는 열어서 읽습니다. 검색어만 검색 사이트(DuckDuckGo)로 가고, 답에 찾아본 곳을 붙입니다.")}
                      </small>
                    </span>
                    <input
                      type="checkbox"
                      checked={routing.webSearch !== false}
                      onChange={(e) => setRouting((r) => ({ ...r, webSearch: e.target.checked }))}
                    />
                  </label>
                  )}
                  {settingsTab === "help" && <PumasiPanel part="settings" />}
                  {settingsTab === "screen" && (
                    <>
                <label className="setting-row">
                  <span>
                    <strong>{t("화면 언어")}</strong>
                    <small>
                      {t(
                        "바꾸면 화면을 다시 불러옵니다. 대화와 설정은 그대로입니다.",
                      )}
                    </small>
                  </span>
                  <select
                    aria-label={t("화면 언어")}
                    value={getLang()}
                    onChange={(e) => setLang(e.target.value as Lang)}
                  >
                    <option value="ko">한국어</option>
                    <option value="en">English</option>
                  </select>
                </label>
                <label className="setting-row">
                  <span>
                    <strong>{t("화면 테마")}</strong>
                    <small>{t("이 기기에 기억합니다.")}</small>
                  </span>
                  <select
                    aria-label={t("화면 테마")}
                    value={theme}
                    onChange={(e) => setTheme(e.target.value as Theme)}
                  >
                    <option value="system">{t("시스템 설정 따르기")}</option>
                    <option value="light">{t("라이트")}</option>
                    <option value="dark">{t("다크")}</option>
                  </select>
                </label>
                    </>
                  )}
                  {settingsTab === "chats" && (
                    <>
                <label className="setting-row">
                  <span>
                    <strong>{t("이 기기에 대화 저장")}</strong>
                    <small>
                      {t("끄면 저장 사본을 지웁니다. 현재 창의 대화는 유지됩니다.")}
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    checked={workspace.save}
                    onChange={(e) =>
                      setWorkspace((w) => ({ ...w, save: e.target.checked }))
                    }
                  />
                </label>
                <div className="setting-row">
                  <span>
                    <strong>{t("모든 대화 내려받기")}</strong>
                    <small>{t("지금 있는 대화를 파일 하나(JSON)로 받습니다. 붙인 이미지는 들어가지 않습니다.")}</small>
                  </span>
                  <button type="button" disabled={!workspace.legacyChats.some((c) => !c.temp)} onClick={downloadAll}>
                    {t("내려받기")}
                  </button>
                </div>
                <div className="setting-row">
                  <span>
                    <strong>{t("모든 대화 지우기")}</strong>
                    <small>{t("목록의 대화를 모두 지웁니다. 지운 직후에는 알림 줄에서 되돌릴 수 있습니다.")}</small>
                  </span>
                  <button type="button" className="danger" disabled={!workspace.legacyChats.length || busy} onClick={deleteAll}>
                    {t("모두 지우기")}
                  </button>
                </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
      {profileOf && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setProfileOf(null);
          }}
        >
          <section className="modal profile-modal" role="dialog" aria-modal="true" aria-label={t("@{name}님의 프로필", { name: profileOf })}>
            <header>
              <h2>{t("프로필")}</h2>
              <button className="icon-button" aria-label={t("닫기")} onClick={() => setProfileOf(null)}>
                <X size={18} />
              </button>
            </header>
            <ProfileCard login={profileOf} />
          </section>
        </div>
      )}
      {storageError && (
        <div className="toast" role="alert">
          {t("저장하지 못했습니다. 창을 닫기 전에 내용을 복사해 주세요.")}
        </div>
      )}
    </div>
  );
}
function MessageView({
  message,
  busy,
  onHelp,
  onRate,
  onProfile,
  onAgain,
  editing = null,
  onEdit,
  onSendEdit,
  versions,
  onContinue,
}: {
  message: Chat["messages"][number];
  /** A question is being answered: nothing new can be sent yet. */
  busy?: boolean;
  /** Share the question behind this answer with other users. */
  onHelp?: () => void;
  /** Rate an answer received through Pumasi. */
  onRate?: (message: Chat["messages"][number], value: 1 | -1) => void;
  /** Open the card of the person behind a Pumasi answer. */
  onProfile?: (login: string) => void;
  /** Ask the question behind this answer once more (the newest answer only). */
  onAgain?: () => void;
  /** The new wording while this question is being edited; null when it is not. */
  editing?: string | null;
  /** Start editing (with the text), change it, or stop (null). */
  onEdit?: (text: string | null) => void;
  onSendEdit?: (text: string) => void;
  /** Earlier versions of this turn exist: which one is shown, and how to show another. */
  versions?: { count: number; pos: number; onSwitch: (to: number) => void };
  /** The answer was cut at the output limit: ask for the rest. */
  onContinue?: () => void;
}) {
  const switcher = versions ? (
    <span className="version-switch" role="group" aria-label={t("이 차례의 다른 버전")}>
      <button
        type="button"
        className="msg-action"
        aria-label={t("이전 버전")}
        title={t("이전 버전")}
        disabled={busy || versions.pos === 0}
        onClick={() => versions.onSwitch(versions.pos - 1)}
      >
        <ChevronLeft size={14} />
      </button>
      <span>
        {versions.pos + 1}/{versions.count}
      </span>
      <button
        type="button"
        className="msg-action"
        aria-label={t("다음 버전")}
        title={t("다음 버전")}
        disabled={busy || versions.pos === versions.count - 1}
        onClick={() => versions.onSwitch(versions.pos + 1)}
      >
        <ChevronRight size={14} />
      </button>
    </span>
  ) : null;
  if (message.role === "user") {
    const files = message.files?.length ? (
      <div className="attach-chips in-message">
        {message.files.map((f, i) =>
          f.thumb ? (
            <img className="attach-picture" key={`${f.name}-${i}`} src={f.image ?? f.thumb} alt={f.name} title={f.name} />
          ) : (
            <span className="attach-chip" key={`${f.name}-${i}`}>
              <FileText size={12} />
              {f.name}
            </span>
          ),
        )}
      </div>
    ) : null;
    if (editing !== null && onEdit)
      return (
        <article className="message user is-editing">
          <textarea
            aria-label={t("질문 고치기")}
            autoFocus
            value={editing}
            maxLength={60000}
            onChange={(e) => onEdit(e.target.value)}
            onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.stopPropagation();
                onEdit(null);
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onSendEdit?.(editing);
              }
            }}
          />
          {files}
          <p className="edit-note">{t("보내면 새 답을 받습니다. 지금 대화는 지워지지 않고, 질문 아래 화살표로 다시 볼 수 있습니다.")}</p>
          <div className="edit-actions">
            <button type="button" onClick={() => onEdit(null)}>
              {t("취소")}
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={!editing.trim() || busy}
              onClick={() => onSendEdit?.(editing)}
            >
              {t("다시 보내기")}
            </button>
          </div>
        </article>
      );
    return (
      <article className="message user">
        <div className="message-text">{message.text}</div>
        {files}
        {message.id !== "sending" && (
          <div className="message-actions">
            <CopyButton text={message.text} label={t("질문 복사")} />
            {onEdit && !busy && (
              <button
                type="button"
                className="msg-action"
                aria-label={t("질문 고치기")}
                title={t("질문 고치기")}
                onClick={() => onEdit(message.text)}
              >
                <Pencil size={14} />
              </button>
            )}
            {switcher}
          </div>
        )}
      </article>
    );
  }
  // Above the answer: who worked on it. Several models: the steps open on a click.
  const crew = [
    ...new Set(
      (message.trail?.map((s) => s.model) ?? [message.model]).filter((id): id is string => !!id),
    ),
  ];
  const line = message.live
    ? message.how || (message.model && modelById(message.model)?.name) || t("API 응답")
    : t("로컬 미리보기");
  // Through Pumasi the person is the point: their GitHub id, which opens their card.
  const person = message.from ? (
    message.from.by ? (
      <button
        type="button"
        className="pumasi-person"
        title={t("@{name}님의 프로필", { name: message.from.by })}
        onClick={(e) => {
          e.preventDefault();
          onProfile?.(message.from!.by!);
        }}
      >
        <GitHubMark />@{message.from.by}
      </button>
    ) : (
      <span className="pumasi-person">{t("이름 없는 이웃")}</span>
    )
  ) : null;
  const who = (
    <>
      {person ?? (message.pumasi && <PumasiMark size={16} />)}
      {!message.pumasi && !person && crew.length > 0 && (
        <span className="token-stack">
          {crew.map((id) => (
            <ModelToken key={id} id={id} />
          ))}
        </span>
      )}
      <span>{line}</span>
    </>
  );
  return (
    <article className={`message assistant${message.pumasi ? " from-pumasi" : ""}`}>
      {message.trail?.length ? (
        <details className="trail">
          <summary className="message-meta">{who}</summary>
          <ol>
            {message.trail.map((s, i) => (
              // A step of the log names its model in the sentence; a part shows who had it.
              s.at != null ? (
                <li key={i} className="trail-step">
                  <time>{stamp(s.at * 1000)}</time>
                  <span className="trail-label">{s.label}</span>
                </li>
              ) : (
                <li key={i}>
                  <ModelToken id={s.model} />
                  <span className="trail-label">{s.label}</span>
                  <span className="trail-note">
                    {[s.model ? modelById(s.model)?.name : "", s.note].filter(Boolean).join(" · ")}
                  </span>
                </li>
              )
            ))}
          </ol>
        </details>
      ) : (
        <div className="message-meta">{who}</div>
      )}
      <div className="message-text">
        <Markdown text={message.text} />
      </div>
      <div className="message-actions">
        <CopyButton text={message.text} label={t("답 복사")} />
        <ReadAloudButton text={message.text} />
        {onAgain && (
          <button
            type="button"
            className="msg-action"
            aria-label={t("다시 답하기")}
            title={t("같은 질문으로 답을 다시 받습니다.")}
            disabled={busy}
            onClick={onAgain}
          >
            <RotateCcw size={14} />
          </button>
        )}
        {switcher}
        {onContinue && (
          <button
            type="button"
            className="msg-action with-label"
            title={t("출력 한도에서 끊긴 답의 나머지를 받습니다.")}
            disabled={busy}
            onClick={onContinue}
          >
            <CornerDownRight size={14} />
            {t("이어서 쓰기")}
          </button>
        )}
        {onHelp && (
          <button
            type="button"
            className="msg-action with-label"
            title={t("이 질문을 짧은 요청으로 줄여 다른 사용자에게 도움을 청합니다.")}
            onClick={onHelp}
          >
            <Users size={14} />
            {t("푸마시 하기")}
          </button>
        )}
        {message.from?.slot && onRate && (
          <span className="rate" role="group" aria-label={t("이 답 평가")}>
            <button
              type="button"
              className="msg-action"
              aria-label={t("좋아요")}
              aria-pressed={message.rating === 1}
              title={t("좋아요")}
              onClick={() => onRate(message, 1)}
            >
              <ThumbsUp size={14} />
            </button>
            <button
              type="button"
              className="msg-action"
              aria-label={t("싫어요")}
              aria-pressed={message.rating === -1}
              title={t("싫어요")}
              onClick={() => onRate(message, -1)}
            >
              <ThumbsDown size={14} />
            </button>
          </span>
        )}
      </div>
    </article>
  );
}
// The macOS desktop window draws its close, minimise and zoom buttons over the top-left corner.
const MAC_WINDOW = /Electron/.test(navigator.userAgent) && /Mac/.test(navigator.userAgent);
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
