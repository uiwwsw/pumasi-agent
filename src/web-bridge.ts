// The web version: the same bridge the desktop app gets from its main process, built in the
// browser. Calls go from this browser straight to each provider with the user's own keys; there is
// no server of ours in between. Keys are kept in this browser's storage only.
import providers from "../electron/providers.cjs";
import team from "../electron/team.cjs";
import smart from "../electron/smart.cjs";
import { runCode } from "./code-sandbox";
import i18n from "../electron/i18n.cjs";
import stats from "../electron/worker-stats.cjs";
import pumasiCore from "../electron/pumasi-core.cjs";
import redaction from "../electron/redact.cjs";
import * as pumasiWeb from "./pumasi-web";
import agent from "../electron/agent.cjs";
import { canOpenFolder, createWebWorkspace, type DirHandle } from "./web-workspace";
import type {
  AgentEvent,
  AIBridge,
  AIRequest,
  AskProgress,
  AskResult,
  Completion,
  PumasiState,
  SecretName,
  SecretsState,
  TeamProgress,
  TeamResult,
} from "./routing";

const STORE = "pumasi.web.keys.v1";
const NAMES: SecretName[] = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "NVIDIA_API_KEY",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "AURORA_OPENAI_COMPAT_KEY",
];
// NVIDIA's API refuses calls from web pages, so its key is not used here. The same Nemotron
// models come through OpenRouter.
export const WEB_BLOCKED: SecretName[] = ["NVIDIA_API_KEY"];
const SIGNUP: Record<string, string> = {
  nvidia: "https://build.nvidia.com/settings/api-keys",
  groq: "https://console.groq.com/keys",
  openrouter: "https://openrouter.ai/settings/keys",
  gemini: "https://aistudio.google.com/apikey",
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
};

type Saved = {
  keys: Partial<Record<SecretName, { value: string; savedAt: string }>>;
  compatUrl: string;
};
function load(): Saved {
  try {
    const d = JSON.parse(localStorage.getItem(STORE) ?? "null");
    if (d && typeof d === "object" && d.keys) return { keys: d.keys, compatUrl: d.compatUrl ?? "" };
  } catch {}
  return { keys: {}, compatUrl: "" };
}
function save(s: Saved) {
  localStorage.setItem(STORE, JSON.stringify(s));
}
function state(): SecretsState {
  const s = load();
  return {
    // No OS keychain in a browser; saving still works and the settings say where keys go.
    encryption: true,
    browser: true,
    unusable: WEB_BLOCKED,
    keys: Object.fromEntries(
      NAMES.map((n) => [n, { set: !!s.keys[n], savedAt: s.keys[n]?.savedAt ?? null }]),
    ) as SecretsState["keys"],
    compatUrl: s.compatUrl,
  };
}
function env(): Record<string, string> {
  const s = load();
  const out: Record<string, string> = { AURORA_OLLAMA: "0" };
  for (const n of NAMES)
    if (s.keys[n] && !WEB_BLOCKED.includes(n)) out[n] = s.keys[n]!.value;
  if (s.compatUrl) out.AURORA_OPENAI_COMPAT_URL = s.compatUrl;
  return out;
}
const tidy = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));

// "Start with OpenRouter" on the web: the sign-in page sends the browser back to /app/ with a
// one-time code; this page trades it for the user's key. The verifier waits in sessionStorage.
const PKCE_STORE = "pumasi.web.openrouter.v1";
let loginResult: { saved: boolean; error?: string } | null = null;
async function finishOpenRouterLogin(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  if (!code) return;
  let saved: { verifier: string; state: string } | null = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(PKCE_STORE) ?? "null");
    sessionStorage.removeItem(PKCE_STORE);
  } catch {}
  // Drop the code from the address bar whatever happens next.
  history.replaceState(null, "", location.pathname);
  if (!saved || params.get("state") !== saved.state) {
    loginResult = { saved: false, error: i18n.tr("OpenRouter 로그인을 마치지 못했습니다. 다시 시도해 주세요.") };
    return;
  }
  try {
    const key = await providers.openRouterExchange(code, saved.verifier);
    const s = load();
    s.keys.OPENROUTER_API_KEY = { value: key, savedAt: new Date().toISOString() };
    save(s);
    loginResult = { saved: true };
  } catch (e) {
    loginResult = { saved: false, error: tidy(e).message };
  }
}

// Pumasi on the web. A request is written, screened, sealed and signed in this page, with the
// same rules as the desktop app (electron/pumasi-core.cjs), and goes straight to the relay.
// Helping works the same way for a request the user accepts by hand: this page solves it with
// the free keys kept in this browser. Helping by itself is left to the desktop app, which keeps
// running when its window is closed; a background tab is slowed down by the browser.
const JOINED_STORE = "pumasi.web.joined.v1";
const RELAY_STORE = "pumasi.web.relay.v1";
const HELP_STORE = "pumasi.web.help.v1";
type HelpSettings = { notify: boolean; donate: Record<string, boolean>; dailyCap: number; day: string; usedToday: number };
const HELP_DEFAULTS: HelpSettings = { notify: true, donate: {}, dailyCap: 50000, day: "", usedToday: 0 };
/** What this browser lends and how much, kept like the desktop app keeps it in its settings file. */
const helpSettings = {
  get(): HelpSettings {
    let s = { ...HELP_DEFAULTS };
    try {
      const d = JSON.parse(localStorage.getItem(HELP_STORE) ?? "null");
      if (d && typeof d === "object") s = { ...s, ...d, donate: { ...(d.donate ?? {}) } };
    } catch {}
    const today = new Date().toISOString().slice(0, 10);
    if (s.day !== today) Object.assign(s, { day: today, usedToday: 0 });
    return s;
  },
  set(s: HelpSettings) {
    localStorage.setItem(HELP_STORE, JSON.stringify(s));
    return s;
  },
  addUsed(tokens: number) {
    const s = this.get();
    s.usedToday += Math.max(0, Number(tokens) || 0);
    return this.set(s);
  },
};
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** The relay to use. Only a page served from this machine (development, tests) may point elsewhere. */
function relayUrl(): string {
  if (LOCAL_HOSTS.includes(location.hostname))
    try {
      const url = new URL(localStorage.getItem(RELAY_STORE) ?? "");
      if (url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname))) return url.origin;
    } catch {}
  return pumasiCore.DEFAULT_SERVER;
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function webPumasi(parts: { runCode: typeof runCode; workerStats: unknown }): NonNullable<AIBridge["pumasi"]> {
  const askListeners = new Set<(e: { state: "waiting" | "working" | "reviewing" | "local"; tries: number }) => void>();
  let identity: Promise<pumasiWeb.WebIdentity> | null = null;
  let prepared = "";
  let asking: AbortController | null = null;
  let signingIn: AbortController | null = null;
  const codeListeners = new Set<(e: { userCode: string; uri: string }) => void>();
  const progressListeners = new Set<(e: { slotId: string; state: "claimed" | "working" | "done"; tokens?: number }) => void>();
  // Public request texts as the relay listed them: an accepted request is solved from this copy.
  const previews = new Map<string, string>();
  let helping = false;
  let watchRoute = "/v1/open?watch=1";
  const hosts = Object.keys(pumasiCore.DONATABLE) as string[];
  const usable = async () => {
    if (!(await pumasiWeb.supported()))
      return { ok: false, why: i18n.tr("이 브라우저는 푸마시에 필요한 암호화(Ed25519, X25519)를 지원하지 않습니다. 브라우저를 최신 버전으로 올리거나 데스크톱 앱을 쓰세요.") };
    try {
      await (identity ??= pumasiWeb.loadIdentity(pumasiWeb.browserStore));
      return { ok: true };
    } catch {
      identity = null;
      return { ok: false, why: i18n.tr("이 창에서는 기기 열쇠를 저장할 수 없어 푸마시를 쓸 수 없습니다. 사생활 보호 창이 아닌 일반 창에서 열거나 데스크톱 앱을 쓰세요.") };
    }
  };
  const client = async () => {
    const can = await usable();
    if (!can.ok) throw new Error(can.why);
    return pumasiCore.createClient({ server: relayUrl(), identity: await identity!, digest: pumasiWeb.sha256Hex });
  };
  const joined = () => localStorage.getItem(JOINED_STORE) === relayUrl();
  const ownModel = (signal?: AbortSignal) => async (prompt: string) =>
    (
      await providers.request(
        { action: "work", model: "auto-free", text: prompt, context: [], maxOutputTokens: 2000 },
        { env: env(), allowPaid: true, timeoutMs: 60_000, signal },
      )
    ).text as string;
  const clean = (e: unknown) => new Error(redaction.redact(tidy(e).message, env()));
  const state = async (): Promise<PumasiState> => {
    const out: PumasiState = {
      server: relayUrl(),
      joined: joined(),
      donate: {},
      dailyCap: 0,
      usedToday: 0,
      auto: false,
      notify: false,
      autoJoin: true,
      openAtLogin: null,
      keys: { nvidia: false, groq: false, openrouter: false, google: false },
    };
    const mine = env();
    const kept = helpSettings.get();
    for (const host of hosts) (out.keys as Record<string, boolean>)[host] = !!mine[pumasiCore.DONATABLE[host]];
    out.donate = Object.fromEntries(hosts.map((h) => [h, kept.donate[h] === true]));
    out.dailyCap = kept.dailyCap;
    out.usedToday = kept.usedToday;
    out.notify = kept.notify;
    if (!out.joined) return out;
    try {
      out.me = await (await client())("GET", "/v1/me");
    } catch (e) {
      out.error = clean(e).message;
    }
    return out;
  };
  return {
    web: true,
    canAuto: false,
    usable,
    state,
    update: async (patch) => {
      if (patch?.auto === true) throw new Error(i18n.tr("자동으로 돕기는 설치 앱에서 켤 수 있습니다. 웹에서는 뜨는 요청을 수락해 돕습니다."));
      const s = helpSettings.get();
      if (typeof patch?.notify === "boolean") s.notify = patch.notify;
      if (patch?.donate && typeof patch.donate === "object")
        s.donate = Object.fromEntries(hosts.map((h) => [h, (patch.donate as Record<string, boolean>)[h] === true]));
      if (patch?.dailyCap !== undefined) {
        const cap = Math.floor(Number(patch.dailyCap));
        if (!Number.isFinite(cap) || cap < 0 || cap > 10_000_000) throw new Error(i18n.tr("하루 한도가 올바르지 않습니다."));
        s.dailyCap = cap;
      }
      helpSettings.set(s);
      return state();
    },
    join: async (invite) => {
      try {
        await (await client())("POST", "/v1/join", { invite: String(invite ?? "").trim().slice(0, 200) });
        localStorage.setItem(JOINED_STORE, relayUrl());
        return state();
      } catch (e) {
        throw clean(e);
      }
    },
    // watch: the list is shown to the user as cards, which the relay tells askers about.
    open: async (watch) => {
      const api = await client();
      let listed;
      try {
        listed = await api("GET", watch === true ? watchRoute : "/v1/open");
      } catch (e: any) {
        if (watch !== true || e?.status !== 404 || watchRoute === "/v1/open") throw clean(e);
        watchRoute = "/v1/open";
        listed = await api("GET", "/v1/open");
      }
      // A public request that looks private is not shown to anyone here, whatever sent it.
      const shown = (listed.slots as { slotId: string; preview?: unknown }[]).filter(
        (slot) => typeof slot.preview !== "string" || !pumasiCore.privateReason(slot.preview),
      );
      for (const slot of shown) if (typeof slot.preview === "string") previews.set(slot.slotId, slot.preview);
      return shown as never;
    },
    // The user accepted one request: this page solves it with the free keys in this browser.
    help: async (slotId) => {
      if (typeof slotId !== "string" || !/^[\w-]{1,64}$/.test(slotId)) throw new Error(i18n.tr("알 수 없는 작업입니다."));
      if (helping) throw new Error(i18n.tr("한 번에 하나씩만 도울 수 있습니다."));
      helping = true;
      const mine = env();
      try {
        // Helping is for people who signed in with GitHub, so an asker knows who answered.
        if (!(await state()).me?.account) throw new Error(i18n.tr("GitHub로 로그인해야 도울 수 있습니다."));
        const kept = helpSettings.get();
        const picked = Object.values(kept.donate).some(Boolean);
        const preview = previews.get(slotId);
        return await pumasiCore.help(slotId, {
          api: await client(),
          box: { boxKeys: pumasiWeb.boxKeys, seal: pumasiWeb.seal, open: pumasiWeb.open },
          env: mine,
          settings: helpSettings,
          preview,
          // Accepted by hand: every free key connected here may be used for this one request.
          lend: picked ? undefined : Object.fromEntries(hosts.map((h) => [h, true])),
          // A page knows nothing of the machine it runs on, so there is no such thing to leak.
          device: {},
          screenRequest: (text: string, { env: donated }: { env: Record<string, string> }) =>
            pumasiCore.screen(text, {
              call: async (prompt: string) =>
                (
                  await providers.request(
                    { action: "work", model: "auto-free", text: prompt, context: [], maxOutputTokens: 2000 },
                    { env: { ...donated, AURORA_OLLAMA: "0" }, allowPaid: false, timeoutMs: 60_000 },
                  )
                ).text as string,
            }),
          request: providers.request,
          // The whole app answers, with the lent free keys and no paid fallback.
          solve: async (text: string, { env: donated }: { env: Record<string, string> }) => {
            const r = await smart.run(
              { text, context: [], model: "auto-free" },
              // The relay drops a task after ten minutes; stop a little before that.
              { env: { ...donated, AURORA_OLLAMA: "0" }, stats: parts.workerStats, allowPaid: false, signal: AbortSignal.timeout(540_000), runCode: parts.runCode },
            );
            const u = r.usage;
            return { text: r.text, inputTokens: u.route.in + u.work.in + u.check.in, outputTokens: u.route.out + u.work.out + u.check.out };
          },
          sleep,
          onProgress: (e: { slotId: string; state: "claimed" | "working" | "done"; tokens?: number }) =>
            progressListeners.forEach((fn) => fn({ slotId: e.slotId, state: e.state, tokens: e.tokens })),
        });
      } catch (e) {
        throw clean(e);
      } finally {
        helping = false;
      }
    },
    onProgress: (fn) => {
      progressListeners.add(fn);
      return () => progressListeners.delete(fn);
    },
    // Signing in with GitHub through the relay: GitHub does not let a web page call its sign-in
    // endpoints. The page shows the code; the relay waits for GitHub and keeps the token to itself.
    login: async () => {
      if (signingIn) throw new Error(i18n.tr("이미 로그인하는 중입니다."));
      const control = (signingIn = new AbortController());
      try {
        const api = await client();
        if (!joined()) {
          await api("POST", "/v1/join", {});
          localStorage.setItem(JOINED_STORE, relayUrl());
        }
        const start = await api("POST", "/v1/account/github/code", {});
        codeListeners.forEach((fn) => fn({ userCode: start.userCode, uri: start.uri }));
        let wait = Math.max(5, Number(start.interval) || 5) * 1000;
        const until = Date.now() + 15 * 60_000;
        while (Date.now() < until) {
          await sleep(wait);
          if (control.signal.aborted) throw new Error(i18n.tr("로그인을 그만두었습니다."));
          const r = await api("POST", "/v1/account/github/wait", { ticket: start.ticket });
          if (!r.waiting) return state();
          if (r.slower) wait += 5000;
        }
        throw new Error(i18n.tr("시간 안에 코드가 입력되지 않았습니다. 다시 로그인해 보세요."));
      } catch (e) {
        throw clean(e);
      } finally {
        if (signingIn === control) signingIn = null;
      }
    },
    loginCancel: async () => signingIn?.abort(),
    logout: async () => {
      await (await client())("POST", "/v1/account/signout", {});
      return state();
    },
    onLoginCode: (fn) => {
      codeListeners.add(fn);
      return () => codeListeners.delete(fn);
    },
    prepare: async (payload) => {
      try {
        const r = await pumasiCore.prepare(String(payload?.question ?? ""), {
          call: ownModel(),
          context: typeof payload?.context === "string" ? payload.context : "",
        });
        prepared = r.text;
        return { text: redaction.redact(r.text, env(), { patterns: false }) };
      } catch (e: any) {
        if (e?.blocked) return { blocked: redaction.redact(String(e.why ?? ""), env()) };
        throw clean(e);
      }
    },
    ask: async (text, options) => {
      if (asking) throw new Error(i18n.tr("이미 도움을 요청하는 중입니다."));
      const control = (asking = new AbortController());
      const signal = control.signal;
      try {
        const api = await client();
        // A request the user edited is looked at again before it goes out.
        if (String(text ?? "").trim() !== prepared.trim()) await pumasiCore.screen(String(text ?? ""), { call: ownModel(signal) });
        // The first request joins by itself; a relay that still wants an invite says so.
        if (!joined()) {
          await api("POST", "/v1/join", {});
          localStorage.setItem(JOINED_STORE, relayUrl());
        }
        const r = await pumasiCore.ask(text, {
          api,
          box: { boxKeys: pumasiWeb.boxKeys, seal: pumasiWeb.seal, open: pumasiWeb.open },
          anonymous: options?.anonymous === true,
          fallback: options?.fallback === true ? async (question: string) => {
            const reply = await providers.request(
              { action: "work", model: "auto-free", text: question, context: [], maxOutputTokens: 2000 },
              { env: env(), allowPaid: false, signal, timeoutMs: 60_000 },
            );
            return reply.text;
          } : undefined,
          signal,
          sleep,
          review: (request: string, answer: string) =>
            pumasiCore.review(request, answer, {
              call: ownModel(signal),
              recompute: async (question: string) => {
                const done = await smart.run(
                  { text: question, context: [], model: "auto-free" },
                  { env: env(), stats: parts.workerStats, allowPaid: true, signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]), runCode: parts.runCode },
                );
                // Only what a program printed counts as a second calculation.
                return done.computed ? String(done.text).split("\n\n")[0] : null;
              },
            }),
          onProgress: (e: { state: "waiting" | "working" | "reviewing" | "local"; tries: number }) =>
            askListeners.forEach((fn) => fn({ state: e.state, tries: e.tries })),
          preferredHost: options?.preferredHost,
          acceptMs: options?.waitLonger === true ? 180000 : 45000,
        });
        return {
          text: redaction.redact(r.text, env(), { patterns: false }),
          local: r.local === true, checked: r.review.checked === true,
          recomputed: r.review.recomputed === true,
          tries: r.tries,
          slot: r.slot,
          by: typeof r.by === "string" ? r.by.slice(0, 60) : undefined,
        };
      } catch (e) {
        throw clean(e);
      } finally {
        if (asking === control) asking = null;
      }
    },
    askCancel: async () => asking?.abort(),
    // The web can ask, so it can also rate what it got back and look at who answered.
    rate: async (slot, value) => {
      if (!/^[\w-]{8,64}$/.test(slot) || ![1, -1, 0].includes(value)) throw new Error("bad rating");
      return (await client())("POST", `/v1/answers/${slot}/rate`, { value });
    },
    profile: async (login) => {
      if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) throw new Error("bad name");
      return (await client())("GET", `/v1/profiles/${login}`);
    },
    onAskProgress: (fn) => {
      askListeners.add(fn);
      return () => askListeners.delete(fn);
    },
  };
}

// What the model is told when it asks to run a command here. A page has no shell.
const NO_RUN =
  "Commands cannot be run in the web version. Nothing was run. Check your change by reading the code instead, and do not ask to run anything again.";

/**
 * Code mode on the web: the same agent as the desktop app, working in a folder the user picked in
 * the browser's folder dialog. Files are read and changed the same way, each change after the
 * user's answer. Commands are not run: that needs the desktop app. Only browsers that can open a
 * folder for writing get this (Chrome, Edge); elsewhere there is no code bridge.
 */
function webCode(): AIBridge["code"] {
  if (!canOpenFolder()) return undefined;
  const workspace = createWebWorkspace();
  const listeners = new Set<(e: AgentEvent) => void>();
  const pending = new Map<number, { kind: string; resolve: (allow: boolean) => void }>();
  // Saved changes the user may undo: id -> {path, before, after, existed}. Cleared with the folder.
  const savedEdits = new Map<number, { path: string; before: string; after: string; existed: boolean }>();
  let busy = false;
  let stop = false;
  let saveAll = false;
  let actionId = 0;
  const scrub = (value: unknown, keys: Record<string, string>): unknown =>
    typeof value === "string"
      ? redaction.redact(value, keys, { patterns: false })
      : Array.isArray(value)
        ? value.map((v) => scrub(v, keys))
        : value && typeof value === "object"
          ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, keys)]))
          : value;
  const settle = () => {
    for (const a of pending.values()) a.resolve(false);
    pending.clear();
  };
  return {
    canRun: false,
    open: async () => {
      if (busy) throw new Error(i18n.tr("작업이 끝난 뒤에 폴더를 바꿀 수 있습니다."));
      let handle: DirHandle;
      try {
        handle = await (window as any).showDirectoryPicker({ mode: "readwrite" });
      } catch (e: any) {
        // Closing the dialog is not an error.
        if (e?.name === "AbortError") return null;
        throw tidy(e);
      }
      savedEdits.clear();
      return workspace.allow(handle);
    },
    // A page keeps no folder between visits: a saved conversation opens again only while its folder is the open one.
    reopen: async (root) => (workspace.current()?.root === root ? workspace.current() : null),
    current: async () => workspace.current(),
    list: (rel) => workspace.list(String(rel ?? "")),
    read: (rel) => workspace.read(String(rel ?? "")),
    run: async (payload) => {
      if (busy) throw new Error(i18n.tr("이미 요청을 처리 중입니다."));
      const text = String(payload?.text ?? "").slice(0, 20000);
      if (!text.trim()) throw new Error(i18n.tr("요청 형식 또는 출력 한도가 올바르지 않습니다."));
      const history = (Array.isArray(payload?.history) ? payload.history : [])
        .filter((m) => m && ["user", "assistant"].includes(m.role) && typeof m.text === "string")
        .map((m) => ({ role: m.role, text: m.text.slice(0, 20000) }));
      const model = typeof payload?.model === "string" ? payload.model : "auto-free";
      const autoOrder = Array.isArray(payload?.autoOrder) ? payload.autoOrder : null;
      busy = true;
      stop = false;
      saveAll = payload?.saveAll === true;
      const keys = env();
      try {
        return await agent.runAgent(
          { text, history, model, autoOrder },
          {
            workspace,
            noRun: NO_RUN,
            exec: async () => ({ code: 1, output: NO_RUN }),
            stopped: () => stop,
            nextId: () => ++actionId,
            request: ({ autoOrder: order, ...req }: any, extra: any = {}) =>
              providers.request(req, { env: keys, autoOrder: order, timeoutMs: 300000, allowPaid: true, onDelta: extra.onDelta, signal: extra.signal }),
            saved: (e: { id: number; path: string; before: string; after: string; existed: boolean }) => savedEdits.set(e.id, e),
            emit: (e: AgentEvent) => listeners.forEach((fn) => fn(scrub(e, keys) as AgentEvent)),
            ask: ({ id, kind }: { id: number; kind: string }) =>
              new Promise<boolean>((resolve) => {
                if (stop) return resolve(false);
                if (kind === "edit" && saveAll) return resolve(true);
                pending.set(id, { kind, resolve });
              }),
          },
        );
      } catch (e) {
        throw new Error(redaction.redact(tidy(e).message, keys));
      } finally {
        busy = false;
        saveAll = false;
        settle();
      }
    },
    answer: async (id, allow, all) => {
      const a = pending.get(id);
      pending.delete(id);
      // "Save all" covers file changes only.
      if (allow === true && all === true && a?.kind === "edit") saveAll = true;
      a?.resolve(allow === true);
    },
    // Undo one saved change, only if the file still holds exactly what was saved.
    undo: async (id) => {
      const e = savedEdits.get(id);
      if (!e) throw new Error(i18n.tr("되돌릴 변경을 찾지 못했습니다."));
      let now: string | null = null;
      try {
        now = (await workspace.read(e.path)).text;
      } catch {}
      if (now !== e.after) throw new Error(i18n.tr("저장한 뒤 파일이 바뀌어 되돌리지 않았습니다."));
      if (e.existed) await workspace.write(e.path, e.before);
      else await workspace.remove(e.path);
      savedEdits.delete(id);
      return true;
    },
    // git is a program on the computer; a page cannot ask it.
    gitStatus: async () => null,
    gitDiff: async () => "",
    stop: async () => {
      stop = true;
      settle();
    },
    onEvent: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** Install window.auroraAI for the browser. Does nothing inside the desktop app. */
export function installWebBridge() {
  if (window.auroraAI) return;
  const deltaListeners = new Set<(text: string) => void>();
  const teamListeners = new Set<(e: TeamProgress) => void>();
  const askListeners = new Set<(e: AskProgress) => void>();
  let askControl: any = null;
  const workerStats = stats.createStatsStore();
  // Finish a sign-in that just came back before anything reads the key state.
  const loginDone = finishOpenRouterLogin();
  const bridge: AIBridge = {
    web: true,
    status: async () => {
      await loginDone;
      return providers.status(env(), fetch);
    },
    setLang: async (lang) => i18n.setLang(lang),
    request: async (payload: AIRequest) => {
      try {
        return (await providers.request(payload, {
          env: env(),
          allowPaid: true,
          onDelta: (text: string) => deltaListeners.forEach((fn) => fn(text)),
        })) as Completion;
      } catch (e) {
        throw tidy(e);
      }
    },
    ask: async (payload) => {
      const control = (askControl = smart.createControl());
      try {
        return (await smart.run(payload, {
          env: env(),
          stats: workerStats,
          allowPaid: true,
          signal: control.signal,
          signalFor: control.signalFor,
          skipped: control.skipped,
          runCode,
          onProgress: (e: AskProgress) => askListeners.forEach((fn) => fn(e)),
          onDelta: (text: string) => deltaListeners.forEach((fn) => fn(text)),
        })) as AskResult;
      } catch (e) {
        throw tidy(e);
      } finally {
        if (askControl === control) askControl = null;
      }
    },
    askControl: async (action, partId) => {
      if (action === "stop") askControl?.stop();
      else if (action === "finish") askControl?.finish();
      else if (action === "skip" && partId) askControl?.skip(partId);
    },
    onAskProgress: (fn) => {
      askListeners.add(fn);
      return () => askListeners.delete(fn);
    },
    team: async (payload) => {
      try {
        return (await team.orchestrate(
          { ...payload, pumasi: undefined },
          {
            env: env(),
            stats: workerStats,
            onProgress: (e: TeamProgress) => teamListeners.forEach((fn) => fn(e)),
          },
        )) as TeamResult;
      } catch (e) {
        throw tidy(e);
      }
    },
    onAnswerDelta: (fn) => {
      deltaListeners.add(fn);
      return () => deltaListeners.delete(fn);
    },
    onTeamProgress: (fn) => {
      teamListeners.add(fn);
      return () => teamListeners.delete(fn);
    },
    pumasi: webPumasi({ runCode, workerStats }),
    code: webCode(),
    secrets: {
      list: async () => state(),
      set: async (name, value) => {
        const v = String(value ?? "").trim();
        if (!NAMES.includes(name) || !v || v.length > 500 || /\s/.test(v))
          throw new Error(i18n.tr("키 형식이 올바르지 않습니다."));
        const s = load();
        s.keys[name] = { value: v, savedAt: new Date().toISOString() };
        save(s);
        return state();
      },
      openRouterLogin: async () => {
        const pkce = await providers.openRouterPkce();
        sessionStorage.setItem(PKCE_STORE, JSON.stringify({ verifier: pkce.verifier, state: pkce.state }));
        location.assign(
          providers.openRouterAuthUrl({
            callbackUrl: `${location.origin}/app/`,
            challenge: pkce.challenge,
            state: pkce.state,
          }),
        );
        // The page is leaving; this never settles.
        return new Promise<SecretsState>(() => {});
      },
      openRouterResult: async () => {
        await loginDone;
        const r = loginResult;
        loginResult = null;
        return r;
      },
      add: async (value) => {
        const r = await providers.addKey(value, {
          blocked: WEB_BLOCKED,
          save: async (name: SecretName, v: string) => {
            const s = load();
            s.keys[name] = { value: v, savedAt: new Date().toISOString() };
            save(s);
            return state();
          },
        });
        return r;
      },
      remove: async (name) => {
        const s = load();
        delete s.keys[name];
        save(s);
        return state();
      },
      setCompatUrl: async (url) => {
        const v = String(url ?? "").trim();
        if (v) {
          let u: URL;
          try {
            u = new URL(v);
          } catch {
            throw new Error(i18n.tr("주소 형식이 올바르지 않습니다."));
          }
          if (u.protocol !== "https:" || u.username || u.password)
            throw new Error(i18n.tr("https 주소여야 합니다."));
        }
        const s = load();
        s.compatUrl = v;
        save(s);
        return state();
      },
      openSignup: async (host) => {
        const url = SIGNUP[host];
        if (url) window.open(url, "_blank", "noopener");
      },
    },
  };
  window.auroraAI = bridge;
}
