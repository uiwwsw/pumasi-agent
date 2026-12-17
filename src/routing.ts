import catalog from "./catalog.json";
import weights from "./ensemble-weights.json";
import { modelName } from "./i18n";
import type { Tier } from "./domain";
export type Provider =
  "openai" | "anthropic" | "gemini" | "ollama" | "compat" | "auto";
export type Model = {
  id: string;
  name: string;
  provider: Provider;
  tier: Tier;
  free?: boolean;
  /** Free hosts that serve this model, and the model name each one uses. */
  hosts?: Record<string, string>;
};
export const models = (catalog as Model[]).map((m) => ({
  ...m,
  name: modelName(m.name),
}));
export const modelById = (id: string) => models.find((m) => m.id === id)!;
export const ROUTING_KEY = "aurora.routing.v1";
/** How much to spend on an answer when the app picks the models. */
export type Depth = "light" | "auto" | "deep";
export type RoutingSettings = {
  analyzer: string;
  executor: string;
  depth: Depth;
  /** Let a model ask the app to look something up on the internet (desktop app only). */
  webSearch: boolean;
  /** The user's standing preferences, sent with every question of their own. Empty = none. */
  instructions: string;
  live: boolean;
  team: boolean;
  lead: string;
  /** With the automatic lead: the user's own lead ranking. Empty = measured order. */
  leadOrder: string[];
  worker: string;
  /** Team mode hands its tasks to other people's apps first (Pumasi). */
  pumasi: boolean;
  pumasiCopies: number;
};
const weightOf = (id: string) =>
  (weights.models as Record<string, number>)[id] ?? weights.default ?? 0;
/** Free models that can lead with the automatic lead, in measured order (strongest first). */
export const leadCandidates = models
  .filter((m) => m.free === true && m.provider !== "auto" && m.provider !== "ollama")
  .sort((a, b) => weightOf(b.id) - weightOf(a.id));
/** The lead ranking to show: the user's order first, then the rest in measured order. */
export function leadRanking(order: string[]) {
  const ids = [...order, ...leadCandidates.map((m) => m.id)];
  return [...new Set(ids)]
    .map((id) => leadCandidates.find((m) => m.id === id))
    .filter((m): m is (typeof models)[number] => !!m);
}
/** The longest standing preferences the settings box takes. */
export const INSTRUCTIONS_MAX = 1500;
const teamDefaults = {
  depth: "auto" as Depth,
  webSearch: true,
  instructions: "",
  team: false,
  pumasi: false,
  pumasiCopies: 2,
  // The free model ranked first leads; no paid model is needed.
  lead: "auto-free",
  leadOrder: [] as string[],
  worker: "gemini-flash-latest",
};
export const presets: Record<"openai" | "anthropic", RoutingSettings> = {
  openai: {
    analyzer: "gpt-6-luna",
    executor: "auto-free",
    live: false,
    ...teamDefaults,
  },
  anthropic: {
    analyzer: "claude-haiku-5-5",
    executor: "claude-sonnet-5-5",
    live: false,
    ...teamDefaults,
  },
};
export function readRouting(raw: string | null): RoutingSettings {
  try {
    const d = JSON.parse(raw ?? "null");
    if (
      d &&
      models.some((m) => m.id === d.analyzer) &&
      models.some((m) => m.id === d.executor) &&
      typeof d.live === "boolean"
    )
      return {
        ...teamDefaults,
        ...d,
        depth: d.depth === "light" || d.depth === "deep" ? d.depth : "auto",
        webSearch: d.webSearch !== false,
        instructions: typeof d.instructions === "string" ? d.instructions.slice(0, INSTRUCTIONS_MAX) : "",
        // The old team mode (a lead that plans, reviews and merges) measured worse and is gone.
        team: false,
        pumasi: d.pumasi === true,
        pumasiCopies: [1, 2, 3].includes(d.pumasiCopies) ? d.pumasiCopies : 2,
        lead: models.some((m) => m.id === d.lead) ? d.lead : teamDefaults.lead,
        leadOrder: Array.isArray(d.leadOrder)
          ? [...new Set(d.leadOrder as unknown[])].filter(
              (id): id is string =>
                typeof id === "string" && leadCandidates.some((m) => m.id === id),
            )
          : [],
        worker: models.some((m) => m.id === d.worker)
          ? d.worker
          : teamDefaults.worker,
      };
  } catch {}
  return { ...presets.openai };
}
export type FreeHost = "nvidia" | "groq" | "openrouter" | "google" | "custom";
export type ProviderStatus = Record<Provider, boolean> & {
  /** Per free model: whether any host with a key can serve it now. */
  models?: Record<string, boolean>;
  hosts?: Partial<Record<FreeHost, boolean>>;
  retryAt?: Record<string, number>;
};
/** Whether this model can be called with the keys present. */
export function modelReady(id: string, status: ProviderStatus) {
  const m = modelById(id);
  if (!m) return false;
  if (m.provider === "compat") return !!(status.models?.[id] ?? status.compat);
  return !!status[m.provider];
}
export type SecretName =
  | "OPENAI_API_KEY"
  | "ANTHROPIC_API_KEY"
  | "GEMINI_API_KEY"
  | "NVIDIA_API_KEY"
  | "GROQ_API_KEY"
  | "OPENROUTER_API_KEY"
  | "AURORA_OPENAI_COMPAT_KEY";
/** What the window may know about saved keys: set or not, and when. Never the value. */
export type SecretsState = {
  encryption: boolean;
  keys: Record<
    SecretName,
    { set: boolean; savedAt?: string | null; stale?: boolean }
  >;
  compatUrl: string;
  /** Web version: keys live in this browser's storage, not in an OS keychain. */
  browser?: boolean;
  /** Keys this version cannot use (a provider that refuses calls from web pages). */
  unusable?: SecretName[];
};
export type Completion = {
  text: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  incomplete: boolean;
  /** With Auto: the model that actually answered. */
  modelId?: string;
};
export type Analysis = Completion & {
  summary: string;
  reason: string;
  recommendedModel: string;
};
export type AIRequest = {
  action: "analyze" | "execute";
  model: string;
  text: string;
  /** images: pictures attached to that message, as data URLs. */
  context: { role: "user" | "assistant"; text: string; images?: string[] }[];
  /** Pictures attached to this question. Only models that read pictures answer it. */
  images?: string[];
  maxOutputTokens: number;
};
export type TeamProgress =
  | { stage: "pumasi"; open: number; working: number; done: number; total: number }
  | {
      stage: "plan" | "work" | "review" | "merge" | "done";
      round?: number;
      index?: number;
      total?: number;
      title?: string;
      model?: string;
    }
  | {
      stage: "worker";
      taskId: string;
      title?: string;
      round?: number;
      state:
        | "waiting"
        | "running"
        | "retry"
        | "switch"
        | "substituted"
        | "done"
        | "failed";
      model?: string;
      from?: string;
      attempt?: number;
      startedAt?: number;
      timeoutMs?: number;
      elapsedMs?: number;
      reason?:
        | "timeout"
        | "rate-limit"
        | "server"
        | "network"
        | "error"
        | "empty"
        | "short"
        | "truncated";
      servedBy?: string;
      partial?: boolean;
      message?: string;
    };
export type TeamResult = {
  text: string;
  /** Tasks other people's apps answered. */
  pumasiTasks?: number;
  goal: string;
  tasks: { id: string; title: string; failed: boolean; incomplete: boolean }[];
  rounds: number;
  approved: boolean;
  warning: string;
  workersUsed: string[];
  usage: Record<"lead" | "worker", { in: number; out: number }>;
  lead: string;
  /** The model that actually led (with the automatic lead). */
  leadModel?: string;
  /** The runner-up's check, asked only when the lead was not sure. */
  secondOpinion?: { model: string; approved: boolean } | null;
  worker: string;
  substitutions?: { requested: string; servedBy: string | null }[];
};
/** Free hosts whose key a helper may lend to Pumasi. Paid keys are never lent. */
export type PumasiHost = "nvidia" | "groq" | "openrouter" | "google";
export const PUMASI_HOSTS: PumasiHost[] = ["nvidia", "openrouter", "groq", "google"];
export type PumasiState = {
  server: string;
  joined: boolean;
  donate: Partial<Record<PumasiHost, boolean>>;
  dailyCap: number;
  usedToday: number;
  /** Take other users' requests without being asked, while the app is open. */
  auto: boolean;
  /** Show other users' requests as they arrive, to accept or let pass. */
  notify?: boolean;
  /** The window may join by itself once a free key is connected. */
  autoJoin?: boolean;
  /** Whether the system opens the app at login; null where the app cannot set that. */
  openAtLogin: boolean | null;
  /** Which hosts have a saved key on this device. */
  keys: Record<PumasiHost, boolean>;
  /** Points from the relay, when it answered. */
  me?: { credits: number; helped: number; used: number; /** Other apps helping by themselves right now. */ helpers?: number; /** Other apps showing requests to their user right now. */ watching?: number; /** The GitHub name this device is signed in under. */ account?: string; /** How the answers given were rated. */ likes?: number; dislikes?: number };
  /** Why the relay could not be reached, if it could not. */
  error?: string;
};
/** What anyone can see about a signed-in person: their public GitHub profile and their help here. */
export type PumasiProfile = {
  login: string;
  name?: string;
  avatar?: string;
  bio?: string;
  repos?: number;
  helped: number;
  likes: number;
  dislikes: number;
};
export type CodeFolder = { root: string; name: string };
/** What the code agent did, step by step. File text and command output come from the user's folder. */
export type AgentEvent =
  | { type: "thinking"; step: number }
  | { type: "draft"; text: string }
  | { type: "say"; text: string; model?: string }
  | { type: "tool"; id: number; kind: "list" | "read" | "search"; path?: string; query?: string; count?: number; lines?: number }
  | { type: "tool-error"; id: number; kind: string; arg: string; error: string }
  | { type: "edit"; id: number; path: string; before: string; after: string; existed?: boolean }
  | { type: "edit-done"; id: number; saved: boolean }
  | { type: "run"; id: number; command: string }
  | { type: "run-done"; id: number; code?: number | null; output?: string; declined?: boolean }
  | { type: "retry"; reason: string }
  | { type: "stopped" }
  | { type: "limit"; steps: number }
  | { type: "done"; usage: { in: number; out: number }; steps: number };
export type CodeEntry = { path: string; name: string; dir: boolean };
/** preview: the public request text, when the asker posted one for people to read. */
export type PumasiSlot = { slotId: string; size: number; postedAt: number; preview?: string; /** The asker's GitHub name, when they showed it. */ by?: string };
/** What a helper's window hears while its app works: states and token counts. */
export type PumasiProgress = {
  slotId: string;
  state: "claimed" | "working" | "done";
  tokens?: number;
};
export type AskResult = {
  text: string;
  mode: "direct" | "split" | "roles";
  effort: "low" | "mid" | "high";
  depth?: Depth;
  model?: string;
  incomplete?: boolean;
  /** The answer is what a program printed, not something a model worked out in its head. */
  computed?: boolean;
  /** Team: how many models' programs printed the same result. */
  agreed?: number;
  /** Team: the models' programs printed different results and none won. */
  disputed?: boolean;
  /** Focus: the two results differed, and matched after each model saw the other's work. */
  reconciled?: boolean;
  /** Focus: the answer was computed, but no other model gave a result to compare it with. */
  alone?: boolean;
  /** The app searched the internet for this answer: the words and the pages it was given. */
  searched?: { query: string; sources: { title: string; url: string }[] };
  /** The app opened a page the request named. */
  opened?: { url: string; sources: { title: string; url: string }[] };
  parts?: { title: string; model: string | null; failed: boolean; skipped: boolean; incomplete: boolean; computed?: boolean; agreed?: number; disputed?: boolean; alone?: boolean }[];
  check?: { model: string; verdict: "right" | "wrong" | "unsure"; revised: boolean } | null;
  usage: Record<"route" | "work" | "check", { in: number; out: number }>;
};
/** What is happening right now while a question is being answered. */
export type AskProgress =
  | { stage: "route" }
  | { stage: "plan"; mode: AskResult["mode"]; effort: AskResult["effort"]; parts?: string[] }
  | {
      stage: "part";
      id: string;
      title: string;
      state: "waiting" | "running" | "retry" | "switch" | "substituted" | "computing" | "comparing" | "reconciling" | "searching" | "reading" | "done" | "failed" | "skipped";
      model?: string;
      /** state "searching": the words being searched for. */
      query?: string;
      from?: string;
      reason?: string;
      startedAt?: number;
      text?: string;
      partial?: boolean;
      message?: string;
    }
  /** The model's own reasoning so far for one part ("answer" when there is a single answer). */
  | { stage: "think"; id: string; text: string }
  | { stage: "check"; model: string }
  | { stage: "revise"; model: string }
  | { stage: "done" };
export interface AIBridge {
  /** Code mode: files inside the one folder the user picked. */
  /** The web version: there is no main process, and keys live in this browser. */
  web?: boolean;
  code?: {
    /** false where commands cannot be run and git cannot be asked (the web). */
    canRun?: boolean;
    open(): Promise<CodeFolder | null>;
    /** Open a folder the user picked before, for a saved conversation. Null when it cannot be. */
    reopen(root: string): Promise<CodeFolder | null>;
    current(): Promise<CodeFolder | null>;
    list(rel: string): Promise<CodeEntry[]>;
    read(rel: string): Promise<{ path: string; text: string; size: number }>;
    run(payload: {
      text: string;
      history: { role: "user" | "assistant"; text: string }[];
      model?: string;
      autoOrder?: string[];
      /** Save every file change of this request without asking. Commands are still asked about. */
      saveAll?: boolean;
    }): Promise<{ usage: { in: number; out: number }; steps: number }>;
    answer(id: number, allow: boolean, all?: boolean): Promise<void>;
    undo(id: number): Promise<boolean>;
    gitStatus(): Promise<{ state: string; path: string }[] | null>;
    gitDiff(rel: string): Promise<string>;
    stop(): Promise<void>;
    onEvent(fn: (e: AgentEvent) => void): () => void;
  };
  pumasi?: {
    /** The web version: keys and the device key live in this browser, and sign-in shows a link. */
    web?: boolean;
    /** false where the app cannot help by itself (the web: a tab is not kept running). */
    canAuto?: boolean;
    /** The web version: whether this browser can ask at all, and why not when it cannot. */
    usable?(): Promise<{ ok: boolean; why?: string }>;
    state(): Promise<PumasiState>;
    update(patch: {
      server?: string;
      donate?: Partial<Record<PumasiHost, boolean>>;
      dailyCap?: number;
      auto?: boolean;
      notify?: boolean;
      openAtLogin?: boolean;
    }): Promise<PumasiState>;
    join(invite: string): Promise<PumasiState>;
    /** watch: the list is being shown to the user as cards, which the relay tells askers about. */
    open(watch?: boolean): Promise<PumasiSlot[]>;
    /** request and text come back for a public request: what was asked and what this app sent. */
    help(slotId: string): Promise<{ tokens: number; slot?: string; request?: string; text?: string }>;
    /** How the answers this person gave were rated, by slot. */
    given?(): Promise<{ slot: string; rating: 1 | -1 | 0 }[]>;
    /** Read one public web page (desktop app). */
    readPage?(url: string): Promise<{ url: string; title: string; text: string }>;
    onProgress(fn: (e: PumasiProgress) => void): () => void;
    /** The user's model writes the public request; blocked says why it may not be posted. */
    prepare(payload: { question: string; context?: string }): Promise<{ text?: string; blocked?: string }>;
    /** checked: a model looked the answer over. recomputed: the app worked the value out again. */
    /** by: the helper's GitHub name, when they are signed in. */
    /** slot: which answer this was, for rating it. */
    ask(text: string, options?: { anonymous?: boolean; fallback?: boolean; preferredHost?: string; waitLonger?: boolean }): Promise<{ text: string; local?: boolean; checked: boolean; recomputed: boolean; tries: number; slot?: string; by?: string }>;
    /** Rate an answer this app received: 1 good, -1 not good, 0 take the rating back. */
    rate?(slot: string, value: 1 | -1 | 0): Promise<{ ok: boolean }>;
    /** A signed-in person's public card. */
    profile?(login: string): Promise<PumasiProfile>;
    login(): Promise<PumasiState>;
    loginCancel(): Promise<void>;
    logout(): Promise<PumasiState>;
    onLoginCode(fn: (e: { userCode: string; uri: string }) => void): () => void;
    askCancel(): Promise<void>;
    onAskProgress(fn: (e: { state: "waiting" | "working" | "reviewing" | "local"; tries: number }) => void): () => void;
  };
  team?(payload: {
    lead: string;
    worker: string;
    text: string;
    context: AIRequest["context"];
    maxRounds?: number;
    /** Send tasks to other people's apps first; each task goes to this many helpers. */
    pumasi?: { copies: number };
    /** With lead "auto-free": the user's lead ranking. */
    leadOrder?: string[];
  }): Promise<TeamResult>;
  onTeamProgress?(fn: (e: TeamProgress) => void): () => void;
  onAnswerDelta?(fn: (text: string) => void): () => void;
  /** Desktop: the main process asks the window to run a program in its sandboxed frame. */
  onRunCode?(
    fn: (code: string) => Promise<{ ok: boolean; out: string; error?: string }>,
  ): () => void;
  /** Ask a question; the app decides whether to answer directly, split it, or solve and check. */
  ask?(payload: {
    text: string;
    context: AIRequest["context"];
    images?: string[];
    model: string;
    autoOrder?: string[];
    depth?: Depth;
    /** false = never search the internet for this request. */
    search?: boolean;
    /** The user's standing preferences for answers. */
    instructions?: string;
  }): Promise<AskResult>;
  /** Whether this app can search the internet (the desktop app can; a web page cannot). */
  canSearch?: boolean;
  askControl?(action: "stop" | "finish" | "skip", partId?: string): Promise<void>;
  onAskProgress?(fn: (e: AskProgress) => void): () => void;

  status(): Promise<ProviderStatus>;
  setLang?(lang: "ko" | "en"): Promise<void>;
  secrets?: {
    list(): Promise<SecretsState>;
    set(name: SecretName, value: string): Promise<SecretsState>;
    /** Sign in on openrouter.ai and keep the key it gives back (desktop: resolves when done). */
    openRouterLogin?(): Promise<SecretsState>;
    openRouterCancel?(): Promise<void>;
    /** Web: the outcome of a sign-in that just returned to this page, once. */
    openRouterResult?(): Promise<{ saved: boolean; error?: string } | null>;
    /** Paste any key: the provider is worked out from its shape and the key is checked first. */
    add?(value: string): Promise<{
      name: SecretName;
      provider: string;
      check: "ok" | "unknown";
      state: SecretsState;
    }>;
    remove(name: SecretName): Promise<SecretsState>;
    setCompatUrl(url: string): Promise<SecretsState>;
    openSignup(
      host: FreeHost | "gemini" | "openai" | "anthropic",
    ): Promise<void>;
  };
  request(payload: AIRequest): Promise<Completion | Analysis>;
}
declare global {
  interface Window {
    auroraAI?: AIBridge;
  }
}
