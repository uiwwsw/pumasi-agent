import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  Square,
  Paperclip,
  FileText,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Layers,
  Menu,
  MessageSquare,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Settings2,
  Undo2,
  Users,
  X,
  Download,
  ThumbsUp,
  ThumbsDown,
} from "lucide-react";
import {
  Chat,
  LEGACY_KEY,
  STORAGE_KEY,
  Tier,
  Workspace,
  activeContext,
  makePreview,
  readAttachment,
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
  type RoutingSettings,
  modelReady,
  type ProviderStatus,
  type TeamResult,
  type Completion,
} from "./routing";
import { SecretSettings } from "./secrets";
import { ProfileCard } from "./profile-card";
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
import "./style.css";
import { installWebBridge } from "./web-bridge";
import { Markdown } from "./markdown";
import { CrewRoster, ModelToken } from "./crew";
import { ModePicker } from "./modes";
import { PumasiRequests, PumasiMark } from "./pumasi-requests";
import { Nudge } from "./nudge";
import { runCode } from "./code-sandbox";
import { CopyButton, ShareButton, conversationMarkdown } from "./message-actions";
/** The installed app. Read before the web bridge fills in for the missing main process. */
const IS_DESKTOP = typeof window !== "undefined" && !!window.auroraAI;
// In a browser there is no desktop main process: the web version provides the same bridge.
installWebBridge();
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
const statusNames = {
  active: t("진행 중"),
  grouped: t("묶음"),
  archived: t("보관"),
  trashed: t("휴지통"),
};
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
  const [legacyId, setLegacyId] = useState<string | null>(
    () => readSaved().legacyChats[0]?.id ?? null,
  );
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
  // The question being answered right now, shown in the conversation until the answer lands.
  const [sending, setSending] = useState<string | null>(null);
  // Files waiting to go with the next question.
  const [files, setFiles] = useState<Attachment[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  // The answer so far while it streams in.
  const [streamed, setStreamed] = useState("");
  // Tokens the provider reported for the last answer. Nothing is guessed before sending.
  const [lastUsage, setLastUsage] = useState<{
    model: string;
    input: number;
    output: number;
  } | null>(null);
  const [sidebar, setSidebar] = useState(
    () => !window.matchMedia("(max-width: 680px)").matches,
  );
  const [usageOpen, setUsageOpen] = useState(false);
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
    waiting: boolean;
    stage?: "waiting" | "working" | "reviewing";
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
  const [points, setPoints] = useState<{ joined: boolean; credits?: number; helpers?: number; watching?: number; account?: string } | null>(null);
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
  // The sidebar's Pumasi row shows the points: read them at start, and again whenever a window
  // closes or a request finishes, since either may have changed them.
  const helpWaiting = !!help?.waiting;
  useEffect(() => {
    const bridge = window.auroraAI?.pumasi;
    if (!bridge || dialog || helpWaiting) return;
    let live = true;
    bridge
      .state()
      .then((st) => live && setPoints({ joined: st.joined, credits: st.me?.credits, helpers: st.me?.helpers, watching: st.me?.watching, account: st.me?.account }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [dialog, helpWaiting]);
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
      if (st) setPoints({ joined: st.joined, credits: st.me?.credits, helpers: st.me?.helpers, watching: st.me?.watching, account: st.me?.account });
      // Asking is for people signed in with GitHub, where signing in is possible (the desktop app).
      if (!bridge.askOnly && !st?.me?.account) {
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
  const keepAnswered = (done: { request: string; text: string; tokens: number; by?: string }) => {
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
          from: done.by ? { by: done.by } : {},
        },
      ],
    };
    setWorkspace((w) =>
      w.mode === "legacy"
        ? { ...w, legacyChats: [...w.legacyChats, chat] }
        : { ...w, bundles: [...w.bundles, { ...chat, status: "grouped" as const }] },
    );
    if (workspace.mode === "legacy") setLegacyId(id);
    setFilter("current");
    setTimeout(() => document.getElementById(`bundle-${id}`)?.scrollIntoView({ block: "start" }), 50);
  };
  // Chat: questions and answers. Code: work on files in one folder (beta).
  const [appMode, setAppMode] = useState<"chat" | "code">(() => {
    try {
      // Code mode works on a folder on this computer, so only the installed app has it.
      return IS_DESKTOP && localStorage.getItem("aurora.mode") === "code" ? "code" : "chat";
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
  const [filter, setFilter] = useState<"current" | "archived" | "trashed">(
    "current",
  );
  // The theme is remembered on this device; with nothing saved it follows the system.
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem("aurora.theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // Storage is blocked: fall through to the system setting.
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const [storageError, setStorageError] = useState(false);
  const [notice, setNotice] = useState("");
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
  const auto = workspace.mode === "auto";
  const legacyChat = workspace.legacyChats.find((c) => c.id === legacyId);
  const visible = workspace.bundles.filter((b) =>
    filter === "current"
      ? b.status === "active" || b.status === "grouped"
      : b.status === filter,
  );
  const messages = auto
    ? visible.flatMap((b) => b.messages)
    : (legacyChat?.messages ?? []);
  const shareTitle = auto ? t("대화") : (legacyChat?.title ?? t("새 대화"));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("aurora.theme", theme);
    } catch {
      // Not saved: the theme still applies to this window.
    }
  }, [theme]);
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
    if (IS_DESKTOP && code) void codeStore.start(code, workspace.save);
  }, []);
  useEffect(() => codeStore.setSave(workspace.save), [workspace.save]);
  useEffect(() => {
    try {
      localStorage.setItem(SAVE_CHOICE, workspace.save ? "on" : "off");
      if (workspace.save)
        localStorage.setItem(STORAGE_KEY, JSON.stringify(workspace));
      else {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(LEGACY_KEY);
      }
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [workspace]);
  // The conversation stays at the bottom while it grows, until the reader scrolls up; scrolling
  // back down picks it up again. Growth is watched on the list itself, so a streamed answer, the
  // progress panel and a late-rendered table are all followed the same way.
  const pinned = useRef(true);
  const listed = Boolean(messages.length || sending || aiError);
  useEffect(() => {
    const box = end.current?.closest<HTMLElement>(".conversation");
    const list = end.current?.parentElement;
    if (!box || !list) return;
    const toEnd = () => {
      box.scrollTop = box.scrollHeight;
    };
    const onScroll = () => {
      pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    };
    const grown = new ResizeObserver(() => {
      if (pinned.current) toEnd();
    });
    grown.observe(list);
    box.addEventListener("scroll", onScroll, { passive: true });
    toEnd();
    return () => {
      grown.disconnect();
      box.removeEventListener("scroll", onScroll);
    };
  }, [listed, legacyId, appMode, filter]);
  // Sending a request always goes to the bottom. A finished answer does not: the reader may have
  // scrolled up to read while it was written.
  useEffect(() => {
    if (!sending) return;
    const box = end.current?.closest<HTMLElement>(".conversation");
    pinned.current = true;
    if (box) box.scrollTop = box.scrollHeight;
  }, [sending]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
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
          "button:not(:disabled),input,select",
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
  function context() {
    return (auto ? activeContext(workspace.bundles) : (legacyChat?.messages ?? [])).map(
      (m) => (m.files?.length ? { ...m, text: withFiles(m) } : m),
    );
  }
  async function attach(list: FileList | File[] | null) {
    if (!list) return;
    setAIError("");
    const added: Attachment[] = [];
    for (const file of Array.from(list)) {
      try {
        added.push(await readAttachment(file));
      } catch (error) {
        setAIError(error instanceof Error ? error.message : String(error));
      }
    }
    setFiles((now) => {
      const next = [...now];
      for (const f of added) {
        const total = next.reduce((n, x) => n + x.text.length, 0) + f.text.length;
        if (total > ATTACH_TOTAL) {
          setAIError(t("첨부는 한 질문에 모두 합쳐 40만 자까지입니다."));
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
    if (!text || busyRef.current) return;
    setAIError("");
    const model = modelById(routing.executor);
    void proceed({
      text,
      modelId: model.id,
      selected: model.tier,
      files: files.length ? files : undefined,
    });
  }
  async function proceed(p: Pending) {
    if (busyRef.current) return;
    setSending(p.text);
    // The question moves into the conversation right away; a failure puts it back.
    setDraft("");
    setFiles([]);
    // What the model reads: the question with any attached files.
    const asked = withFiles(p);
    let completion: Completion | null = null;
    let team: TeamResult | null = null;
    let how = "";
    let trail: ReturnType<typeof trailOf>;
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
          context: context(),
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
        setSending(null);
        setDraft(p.text);
        setFiles(p.files ?? []);
        return;
      } finally {
        off?.();
        busyRef.current = false;
        setBusy(false);
      }
    } else if (routing.live) {
      if (!window.auroraAI) {
        setAIError(t("Electron 앱에서 실행해 주세요."));
        setSending(null);
        setDraft(p.text);
        setFiles(p.files ?? []);
        return;
      }
      busyRef.current = true;
      setBusy(true);
      setAIError("");
      setStreamed("");
      setRun((runRef.current = emptyRun()));
      stoppedByUser.current = false;
      const off = window.auroraAI.onAnswerDelta?.(setStreamed);
      const offProgress = window.auroraAI.onAskProgress?.((e) =>
        setRun((r) => (runRef.current = applyProgress(r, e))),
      );
      try {
        if (window.auroraAI.ask) {
          // The app decides how to work: answer directly, split into parts, or solve and check.
          const askedAt = Date.now();
          const r = await window.auroraAI.ask({
            text: asked,
            context: context(),
            model: p.modelId,
            autoOrder: routing.leadOrder.length ? routing.leadOrder : undefined,
            // The modes apply when the app picks the models, not to a model chosen by hand.
            depth: p.modelId === "auto-free" ? routing.depth : undefined,
            search: routing.webSearch !== false,
          });
          // How it was produced and how long it took.
          how = `${howLine(r)} · ${clock(Date.now() - askedAt)}`;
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
            context: context(),
            maxOutputTokens: 4096,
          });
      } catch (error) {
        if (stoppedByUser.current) setNotice(t("중지했습니다."));
        else
          setAIError(
            error instanceof Error ? error.message : t("API 실행에 실패했습니다."),
          );
        setSending(null);
        setDraft(p.text);
        setFiles(p.files ?? []);
        return;
      } finally {
        off?.();
        offProgress?.();
        setStreamed("");
        setRun(emptyRun());
        busyRef.current = false;
        setBusy(false);
      }
    }
    if (
      completion &&
      typeof completion.inputTokens === "number" &&
      typeof completion.outputTokens === "number"
    )
      setLastUsage({
        model: team
          ? t("팀 합계")
          : modelById(completion.modelId ?? p.modelId).name,
        input: completion.inputTokens,
        output: completion.outputTokens,
      });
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
      },
    ];
    const newId = crypto.randomUUID();
    setWorkspace((w) => {
      if (w.mode === "legacy") {
        const found = w.legacyChats.some((c) => c.id === legacyId);
        return {
          ...w,
          legacyChats: found
            ? w.legacyChats.map((c) =>
                c.id === legacyId
                  ? {
                      ...c,
                      messages: [...c.messages, ...next],
                      tier: p.selected,
                    }
                  : c,
              )
            : [
                ...w.legacyChats,
                {
                  id: newId,
                  title: p.text.slice(0, 38),
                  messages: next,
                  tier: p.selected,
                },
              ],
        };
      }
      const organized = w.bundles;
      const current = organized.findLast((b) => b.status === "active");
      return {
        ...w,
        bundles: current
          ? organized.map((b) =>
              b.id === current.id
                ? { ...b, messages: [...b.messages, ...next], tier: p.selected }
                : b,
            )
          : [
              ...organized,
              {
                id: newId,
                title: p.text.slice(0, 38),
                messages: next,
                tier: p.selected,
                status: "active",
              },
            ],
      };
    });
    if (!auto && !legacyChat) setLegacyId(newId);
    setFilter("current");
    setDraft("");
    setSending(null);
    input.current?.focus();
  }
  /** An answer can be sent out for help with the question right before it. */
  const helpFor = (list: Chat["messages"], i: number) => {
    const asked = list[i].role === "assistant" && list[i - 1]?.role === "user" ? list[i - 1].text : "";
    return asked ? () => openHelp(asked) : undefined;
  };
  /** Add one answer to the conversation that is open now. */
  function appendAnswer(message: Chat["messages"][number]) {
    setWorkspace((w) => {
      if (w.mode === "legacy")
        return {
          ...w,
          legacyChats: w.legacyChats.map((c) =>
            c.id === legacyId ? { ...c, messages: [...c.messages, message] } : c,
          ),
        };
      const current = w.bundles.findLast((b) => b.status === "active");
      return {
        ...w,
        bundles: w.bundles.map((b) =>
          b.id === current?.id ? { ...b, messages: [...b.messages, message] } : b,
        ),
      };
    });
  }
  async function sendHelp() {
    const bridge = window.auroraAI?.pumasi;
    if (!help || !bridge) return;
    const request = help.request.trim();
    if (!request || help.blocked) return;
    setDialog(null);
    setHelp({ ...help, waiting: true, stage: "waiting", tries: 0, since: Date.now() });
    const askedAt = Date.now();
    // What happened between posting and the answer, kept with the answer like any work log.
    const steps: TrailStep[] = [{ label: t("요청을 공개로 올림"), at: 0 }];
    let stage = "waiting";
    const off = bridge.onAskProgress((e) => {
      if (e.state !== stage) {
        stage = e.state;
        steps.push({
          at: Math.floor((Date.now() - askedAt) / 1000),
          label:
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
      const r = await bridge.ask(request, { anonymous: help.anonymous === true });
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
      });
    } catch (error) {
      setNotice(plainError(error));
    } finally {
      off();
      setHelp(null);
    }
  }
  function switchMode(mode: Workspace["mode"]) {
    setWorkspace((w) => ({ ...w, mode }));
    setFilter("current");
    setNotice(
      mode === "legacy"
        ? t("나눠 쓰기: 새 대화를 직접 만들어 나눠 씁니다.")
        : t("이어 쓰기: 대화 하나를 계속 이어 갑니다."),
    );
  }
  function jump(id: string) {
    setFilter("current");
    setDialog(null);
    requestAnimationFrame(() =>
      document
        .getElementById(`bundle-${id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }
  function restore(id: string) {
    setWorkspace((w) => ({
      ...w,
      bundles: w.bundles.map((b) =>
        b.id === id ? { ...b, status: "grouped" } : b,
      ),
    }));
    setNotice(
      t("작업 묶음을 복원했습니다. 새 요청의 문맥에는 자동 포함하지 않습니다."),
    );
  }
  // Settings, one part at a time. Parts that cannot work here (the web) are left out.
  const canHelp = !!window.auroraAI?.pumasi && !window.auroraAI.pumasi.askOnly;
  const settingsTabs = SETTINGS_TABS.filter(
    (x) => (x.id !== "tools" || !!window.auroraAI?.canSearch) && (x.id !== "help" || canHelp),
  );
  // What went through Pumasi on this device: requests answered for others, answers received.
  const pumasiHistory: PumasiHistoryItem[] = workspace.bundles
    .flatMap((b): PumasiHistoryItem[] =>
      b.pumasi
        ? [{ kind: "gave", title: b.title }]
        : b.messages.some((m) => m.pumasi)
          ? [{ kind: "got", title: b.title }]
          : [],
    )
    .reverse();
  // No key that can answer yet: show the key setup instead of a message box that cannot work.
  const needsKey =
    routing.live &&
    statusLoaded &&
    !modelReady(routing.executor, providerStatus) &&
    !(routing.team && modelReady(routing.worker, providerStatus));
  const query = search.trim().toLowerCase();
  const sideItems: Chat[] = (auto ? visible : workspace.legacyChats).filter(
    (c) =>
      !query ||
      `${c.title} ${c.messages.map((m) => m.text).join(" ")}`.toLowerCase().includes(query),
  );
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
        <nav className="primary-nav">
          {auto ? (
            <button
              className="nav-item selected"
              onClick={() => {
                setFilter("current");
                input.current?.focus();
              }}
            >
              <MessageSquare size={17} />
              <span>{t("대화")}</span>
            </button>
          ) : (
            <button
              className="nav-item selected"
              onClick={() => {
                setLegacyId(null);
                setDraft("");
              }}
            >
              <Plus size={17} />
              <span>{t("새 대화")}</span>
            </button>
          )}
        </nav>
        )}
        {appMode === "chat" && (
          <>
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
          {!search && <kbd>⌘K</kbd>}
        </label>
        {!auto && (
          <div className="section-label">
            <span>{t("대화 목록")}</span>
            <span>{sideItems.length}</span>
          </div>
        )}
        {auto && (
          <div className="filter-tabs" aria-label={t("작업 상태")}>
            {(["current", "archived", "trashed"] as const).map((f) => (
              <button
                key={f}
                className={filter === f ? "active" : ""}
                onClick={() => setFilter(f)}
              >
                {f === "current"
                  ? t("작업")
                  : f === "archived"
                    ? t("보관")
                    : t("휴지통")}
              </button>
            ))}
          </div>
        )}
        <div className="chat-list">
          {sideItems.length ? (
            sideItems.map((c) => (
              <button
                key={c.id}
                className={`chat-item ${!auto && legacyId === c.id ? "active" : ""}`}
                onClick={() =>
                  auto
                    ? filter === "current"
                      ? jump(c.id)
                      : document
                          .getElementById(`bundle-${c.id}`)
                          ?.scrollIntoView({ behavior: "smooth" })
                    : (setLegacyId(c.id), setDraft(""))
                }
              >
                {auto ? <Layers size={14} /> : <MessageSquare size={14} />}
                <span>{c.title}</span>
              </button>
            ))
          ) : (
            <div className="empty-history">
              {query
                ? t("찾는 대화가 없습니다.")
                : t("아직 대화가 없습니다.")}
            </div>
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
              <small>{auto ? t("대화 방식: 이어 쓰기") : t("대화 방식: 나눠 쓰기")}</small>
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
              {appMode === "code"
                ? t("코드")
                : auto
                  ? t("대화")
                  : (legacyChat?.title ?? t("새 대화"))}
            </strong>
          </div>
          {IS_DESKTOP && (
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
                aria-label={t("사용량 패널 전환")}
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
          {!messages.length && !sending && !aiError ? (
            <section className="welcome">
              <h1>
                {auto && filter === "current"
                  ? t("무엇을 도와드릴까요?")
                  : auto
                    ? `${t(filter === "archived" ? "보관한" : "휴지통의")} ${t("작업이 없습니다.")}`
                    : t("무엇을 도와드릴까요?")}
              </h1>
              {filter === "current" && (
                <>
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
                </>
              )}
            </section>
          ) : (
            <section className="messages" aria-label={t("대화 내용")}>
              {auto
                ? visible.map((b) => (
                    <section
                      className="bundle"
                      id={`bundle-${b.id}`}
                      key={b.id}
                    >
                      <div className="bundle-heading">
                        {b.pumasi ? <PumasiMark size={15} /> : <Layers size={14} />}
                        {b.pumasi && <span className="pumasi-tag">{getLang() === "en" ? "Pumasi" : "푸마시"}</span>}
                        {b.pumasi && (() => {
                          // Who asked: kept on the answer this app sent.
                          const by = b.messages.find((m) => m.from?.by)?.from?.by;
                          return by ? (
                            <button type="button" className="pumasi-person" onClick={() => setProfileOf(by)}>
                              <GitHubMark />@{by}
                            </button>
                          ) : null;
                        })()}
                        <strong>{b.title}</strong>
                        <span className="sample-tag">
                          {statusNames[b.status]}
                        </span>
                        {(b.status === "archived" ||
                          b.status === "trashed") && (
                          <button onClick={() => restore(b.id)}>
                            <Undo2 size={13} />
                            {t("복원")}
                          </button>
                        )}
                      </div>
                      {b.messages.map((m, i) => (
                        <MessageView key={m.id} message={m} onHelp={b.pumasi ? undefined : helpFor(b.messages, i)} onRate={rateAnswer} onProfile={setProfileOf} />
                      ))}
                    </section>
                  ))
                : messages.map((m, i) => (
                    <MessageView key={m.id} message={m} onHelp={helpFor(messages, i)} onRate={rateAnswer} onProfile={setProfileOf} />
                  ))}
              {sending && (
                <>
                  <MessageView
                    message={{ id: "sending", role: "user", text: sending }}
                  />
                  <AskProgressView
                    run={run}
                    writing={Boolean(streamed)}
                    onSkip={(id) => void window.auroraAI?.askControl?.("skip", id)}
                    onFinish={() => void window.auroraAI?.askControl?.("finish")}
                    onHelp={() => openHelp(sending)}
                  />
                  {streamed || finishedText(run) ? (
                    // Finished parts show right away; a single answer shows as it is written.
                    <article className="message assistant">
                      <div className="message-text"><Markdown text={finishedText(run) || streamed} /></div>
                    </article>
                  ) : null}
                </>
              )}
              {aiError && !sending && (
                <p className="api-error" role="alert">
                  {aiError}
                </p>
              )}
              <div ref={end} />
            </section>
          )}
        </div>
        <div className="composer-area">
          {appMode === "chat" && !help?.waiting && (
            <Nudge
              desktop={IS_DESKTOP}
              answers={messages.filter((m) => m.role === "assistant").length}
              pumasiUsed={pumasiUsed}
              onNotice={setNotice}
            />
          )}
          {help?.waiting && (
            <p className="help-waiting" role="status">
              <Users size={14} />
              <span>
                {help.stage === "reviewing"
                  ? t("받은 답을 검수하는 중입니다.")
                  : help.stage === "working"
                    ? t("수락한 사용자의 앱이 푸는 중입니다.")
                    : help.tries
                      ? t("받은 답이 검수에서 떨어져 다른 사람을 기다리는 중입니다.")
                      : t("수락할 사람을 기다리는 중입니다.")}
              </span>
              <button type="button" onClick={() => void window.auroraAI?.pumasi?.askCancel()}>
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
              placeholder={t("메시지를 입력하세요")}
              maxLength={20000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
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
            {files.length > 0 && (
              <div className="attach-chips">
                {files.map((f, i) => (
                  <span className="attach-chip" key={`${f.name}-${i}`}>
                    <FileText size={12} />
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
              </div>
            )}
            <div className="composer-toolbar">
              <button
                type="button"
                className="icon-button attach-button"
                aria-label={t("파일 붙이기")}
                title={t("텍스트 파일을 붙입니다. 코드, 문서, 로그, CSV 등")}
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
                  disabled={!draft.trim() || busy}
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
        <aside className="usage-panel" aria-label={t("사용량")}>
          <div className="usage-heading">
            <span>
              <Activity size={16} />
              {t("모델과 사용량")}
            </span>
            <button
              className="icon-button"
              aria-label={t("사용량 닫기")}
              onClick={() => setUsageOpen(false)}
            >
              <X size={15} />
            </button>
          </div>
          <div className="usage-scroll">
            <div className="data-source">
              <span className="source-dot" />
              {routing.live
                ? t("API 키 모드")
                : t("미리보기 · API 호출 꺼짐")}
            </div>
            <section className="usage-card">
              <div className="usage-card-title">
                <span>{t("마지막 응답")}</span>
              </div>
              {lastUsage ? (
                <>
                  <div className="usage-number">
                    {(lastUsage.input + lastUsage.output).toLocaleString()}
                    <small>{t("토큰")}</small>
                  </div>
                  <p className="small-copy">
                    {t("{model} · 입력 {input} / 출력 {output}. 제공자가 알려 준 숫자입니다.", {
                      model: lastUsage.model,
                      input: lastUsage.input.toLocaleString(),
                      output: lastUsage.output.toLocaleString(),
                    })}
                  </p>
                </>
              ) : (
                <p className="small-copy">
                  {t("응답을 받으면 실제로 쓴 토큰이 여기에 나옵니다. 보내기 전에는 예상하지 않습니다.")}
                </p>
              )}
            </section>
            <div className="next-section">
              <div>
                <strong>{t("문맥")}</strong>
                <p>
                  {t("묶거나 보관한 작업은 다음 요청의")}
                  <br />
                  {t("문맥에서 제외합니다.")}
                  <br />
                  {t("현재 문맥 {count}개 메시지", { count: context().length })}
                </p>
              </div>
            </div>
            <button
              className="usage-settings"
              onClick={() => setDialog("settings")}
            >
              <Settings2 size={14} />
              {t("설정")}
              <ChevronRight size={14} />
            </button>
          </div>
          <div className="panel-footer">
            <span className="status-dot" />
            {routing.live
              ? t("키 감지는 접근 검증과 다릅니다")
              : t("설정에서 내부·실행 모델 선택")}
          </div>
        </aside>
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
                      {window.auroraAI?.pumasi?.askOnly && (
                        <p className="small-copy">
                          {t("웹에서는 이 브라우저에 만든 기기 열쇠로 요청합니다. 이 브라우저를 같이 쓰는 사람도 그 열쇠로 요청할 수 있고, 사이트 데이터를 지우면 열쇠와 거기 붙은 점수가 사라집니다.")}
                        </p>
                      )}
                    </>
                  )}
                  {points && !help?.blocked && !help?.needLogin && (
                    <p className="small-copy help-points">
                      {!points.joined
                        ? window.auroraAI?.pumasi?.askOnly
                          ? t("처음 요청하면 바로 가입됩니다. 가입할 때 받는 점수로 도움을 요청합니다. 웹에서는 점수를 더 모을 수 없습니다.")
                          : t("처음 요청하면 바로 가입됩니다. 가입할 때 받는 점수로 도움을 요청하고, 다른 사람을 도우면 점수가 쌓입니다.")
                        : (points.credits ?? 0) > 0
                          ? window.auroraAI?.pumasi?.askOnly
                              ? t("내 점수 {n}. 도움을 받으면 쓴 만큼 줄어듭니다. 웹에서는 점수를 더 모을 수 없습니다.", { n: (points.credits ?? 0).toLocaleString() })
                              : t("내 점수 {n}. 도움을 받으면 쓴 만큼 줄고, 다른 사람을 도우면 그만큼 쌓입니다.", { n: (points.credits ?? 0).toLocaleString() })
                          : window.auroraAI?.pumasi?.askOnly
                            ? t("점수가 없습니다. 점수는 데스크톱 앱에서 다른 사람을 도우면 쌓이는데, 이 브라우저의 점수와는 따로입니다.")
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
              window.auroraAI?.pumasi && !window.auroraAI.pumasi.askOnly ? (
                <PumasiPanel part="home" history={pumasiHistory} onSettings={() => openSettings("help")} />
              ) : (
                <div className="desktop-only">
                  <p>
                    {t(
                      "다른 사람의 요청을 받아 푸는 일은 데스크톱 앱에서만 할 수 있습니다. 앱이 켜져 있는 동안 내 컴퓨터에서 돌아갑니다. 웹에서는 답 아래의 “푸마시 하기”로 도움을 요청할 수 있습니다.",
                    )}
                  </p>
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
                    onChange={(e) => setTheme(e.target.value)}
                  >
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
                    <strong>{t("대화 방식")}</strong>
                    <small>
                      {t("이어 쓰기는 대화 하나를 계속 이어 갑니다. 나눠 쓰기는 새 대화를 직접 만들어 나눕니다. 바꿔도 대화는 지워지지 않습니다.")}
                    </small>
                  </span>
                  <select
                    aria-label={t("대화 방식")}
                    value={workspace.mode}
                    onChange={(e) =>
                      switchMode(e.target.value as Workspace["mode"])
                    }
                  >
                    <option value="auto">{t("이어 쓰기")}</option>
                    <option value="legacy">{t("나눠 쓰기")}</option>
                  </select>
                </label>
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
  onHelp,
  onRate,
  onProfile,
}: {
  message: Chat["messages"][number];
  /** Share the question behind this answer with other users. */
  onHelp?: () => void;
  /** Rate an answer received through Pumasi. */
  onRate?: (message: Chat["messages"][number], value: 1 | -1) => void;
  /** Open the card of the person behind a Pumasi answer. */
  onProfile?: (login: string) => void;
}) {
  if (message.role === "user")
    return (
      <article className="message user">
        <div className="message-text">{message.text}</div>
        {message.files?.length ? (
          <div className="attach-chips in-message">
            {message.files.map((f, i) => (
              <span className="attach-chip" key={`${f.name}-${i}`}>
                <FileText size={12} />
                {f.name}
              </span>
            ))}
          </div>
        ) : null}
      </article>
    );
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
