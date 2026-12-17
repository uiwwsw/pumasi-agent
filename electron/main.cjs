const {
  app,
  BrowserWindow,
  protocol,
  net,
  session,
  ipcMain,
  dialog,
  Menu,
  safeStorage,
  shell,
} = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
const providers = require("./providers.cjs");
const { createSecretStore, redact } = require("./secrets.cjs");
const { tr } = require("./i18n.cjs");
app.setName("Pumasi Agent");
app.setAppUserModelId("com.uiwwsw.aurora");
// The app was called Aurora until 0.1.8 and AI Pumasi in 0.1.9. Keep using the older folder so
// conversations, settings and saved keys carry over; new installs get a folder under the new name.
const legacyData = ["Aurora", "AI Pumasi"]
  .map((name) => path.join(app.getPath("appData"), name))
  .find((dir) => fs.existsSync(dir));
if (!process.env.AURORA_QA_DATA && legacyData) {
  app.setPath("userData", legacyData);
  app.setPath("sessionData", legacyData);
}
const envFile = app.isPackaged
  ? path.join(app.getPath("userData"), ".env")
  : path.join(__dirname, "../.env");
if (!process.env.AURORA_DISABLE_ENV_FILE && fs.existsSync(envFile))
  process.loadEnvFile(envFile);

protocol.registerSchemesAsPrivileged([
  {
    scheme: "aurora",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);
// QA data and caches stay on the external build volume. Normal app data uses the OS app directory.
if (process.env.AURORA_QA_DATA) {
  app.setPath("userData", process.env.AURORA_QA_DATA);
  app.setPath("sessionData", path.join(process.env.AURORA_QA_DATA, "session"));
}
// show: false makes a window nobody sees. Helping automatically needs one to run programs in
// after the user has closed theirs.
// Pages drawn by their own scripts are drawn in a hidden, walled-off window before being read.
let renderer = null;
const pageRenderer = () =>
  (renderer ??= require("./render.cjs").createRenderer({
    BrowserWindow,
    session,
    publicUrl: require("./search.cjs").publicUrl,
  }));

function createWindow({ show = true } = {}) {
  const win = new BrowserWindow({
    show,
    title: "Pumasi Agent",
    width: 1440,
    height: 940,
    minWidth: 800,
    minHeight: 620,
    backgroundColor: "#faf9f6",
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 20, y: 22 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // A program run for someone else must not slow to a crawl because the window is hidden.
      backgroundThrottling: false,
    },
  });
  // Links in an answer open in the user's browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.loadURL("aurora://app/index.html");
  return win;
}
/** Bring the app in front of the user: the window they had, the hidden one, or a new one. */
function showWindow() {
  const current = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
  if (!current) return createWindow();
  if (current.isMinimized()) current.restore();
  current.show();
  current.focus();
  return current;
}
// pumasi-agent:// links open this app; the OpenRouter sign-in comes back through one.
const LINK_SCHEME = require("./openrouter-login.cjs").SCHEME;
if (app.isPackaged) app.setAsDefaultProtocolClient(LINK_SCHEME);
else if (process.argv[1])
  app.setAsDefaultProtocolClient(LINK_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
let orLogin = null;
const takeLink = (link) => orLogin?.receive(link);
// macOS hands the link to the running app; Windows starts a second copy with the link in argv.
app.on("open-url", (event, link) => {
  event.preventDefault();
  takeLink(link);
});
const ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();
else
  app.whenReady().then(() => {
    // Dialogs before the window loads follow the system language; the window then sets its choice.
    require("./i18n.cjs").setLang(/^ko\b/i.test(app.getLocale()) ? "ko" : "en");
    app.on("second-instance", (_event, argv) => {
      const link = argv.find((a) => a.startsWith(`${LINK_SCHEME}://`));
      if (link) takeLink(link);
      showWindow();
    });
    const authorized = (event) =>
      event.senderFrame?.url === "aurora://app/index.html" &&
      BrowserWindow.fromWebContents(event.sender);
    const forbiddenError = () => new Error(tr("Forbidden"));
    const inFlight = new Set();
    // Keys saved in Settings, encrypted by the OS keychain. Decrypted here only, per call.
    const secrets = createSecretStore({
      file: path.join(app.getPath("userData"), "secrets.json"),
      safeStorage,
    });
    // Exact saved values never leave the main process, even inside an error or a model result.
    const scrub = (value, env) => {
      if (typeof value === "string")
        return redact(value, env, { patterns: false });
      if (Array.isArray(value)) return value.map((v) => scrub(v, env));
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value).map(([k, v]) => [k, scrub(v, env)]),
        );
      return value;
    };
    const guarded = async (env, fn) => {
      try {
        return scrub(await fn(), env);
      } catch (error) {
        throw Object.assign(new Error(redact(error?.message ?? String(error), env)), { blocked: error?.blocked === true });
      }
    };
    ipcMain.handle("aurora:secrets-list", (event) => {
      if (!authorized(event)) throw forbiddenError();
      return secrets.list();
    });
    ipcMain.handle("aurora:secrets-set", (event, name, value) => {
      if (!authorized(event)) throw forbiddenError();
      try {
        return secrets.set(name, value);
      } catch (error) {
        throw new Error(
          redact(error?.message ?? tr("저장하지 못했습니다."), {
            [name]: value,
          }),
        );
      }
    });
    // "Start with OpenRouter": sign in on openrouter.ai and keep the key it gives back.
    ipcMain.handle("aurora:openrouter-login", async (event) => {
      if (!authorized(event)) throw forbiddenError();
      orLogin?.cancel();
      const login = require("./openrouter-login.cjs").startLogin({
        open: (url) => shell.openExternal(url),
      });
      orLogin = login;
      try {
        const key = await login.promise;
        BrowserWindow.fromWebContents(event.sender)?.focus();
        return secrets.set("OPENROUTER_API_KEY", key);
      } catch (error) {
        throw new Error(redact(error?.message ?? String(error), secrets.env()));
      } finally {
        // A newer sign-in may have replaced this one; leave that one in place.
        if (orLogin === login) orLogin = null;
      }
    });
    ipcMain.handle("aurora:openrouter-cancel", (event) => {
      if (!authorized(event)) throw forbiddenError();
      orLogin?.cancel();
    });
    // One paste box: work out the provider, check the key with it, then save it.
    ipcMain.handle("aurora:secrets-add", async (event, value) => {
      if (!authorized(event)) throw forbiddenError();
      try {
        const r = await providers.addKey(value, { save: async (name, v) => secrets.set(name, v) });
        return { name: r.name, provider: r.provider, check: r.check, state: r.state };
      } catch (error) {
        throw new Error(redact(error?.message ?? tr("저장하지 못했습니다."), {
            [providers.detectKey(value) ?? "OPENAI_API_KEY"]: String(value ?? ""),
          }));
      }
    });
    ipcMain.handle("aurora:secrets-remove", (event, name) => {
      if (!authorized(event)) throw forbiddenError();
      return secrets.remove(name);
    });
    // Where each provider hands out keys. The window names a provider; it never passes a URL.
    const SIGNUP = {
      nvidia: "https://build.nvidia.com/settings/api-keys",
      groq: "https://console.groq.com/keys",
      openrouter: "https://openrouter.ai/settings/keys",
      gemini: "https://aistudio.google.com/apikey",
      openai: "https://platform.openai.com/api-keys",
      anthropic: "https://console.anthropic.com/settings/keys",
    };
    ipcMain.handle("aurora:open-signup", (event, host) => {
      if (!authorized(event)) throw forbiddenError();
      if (!Object.hasOwn(SIGNUP, host))
        throw new Error(tr("알 수 없는 제공자입니다."));
      return shell.openExternal(SIGNUP[host]);
    });
    ipcMain.handle("aurora:secrets-compat-url", (event, url) => {
      if (!authorized(event)) throw forbiddenError();
      return secrets.setCompatUrl(url);
    });
    // Pumasi. Task and result text stays in this process: the window only gets states and counts.
    let pumasiParts;
    const pumasi = () => {
      if (!pumasiParts) {
        const mod = require("./pumasi.cjs");
        const settings = mod.createSettings(
          path.join(app.getPath("userData"), "pumasi.json"),
        );
        const identity = mod.loadIdentity(
          path.join(app.getPath("userData"), "pumasi-identity.json"),
          safeStorage,
        );
        pumasiParts = { mod, settings, identity };
      }
      const { mod, settings, identity } = pumasiParts;
      const api = mod.createClient({ server: settings.get().server, identity });
      return { mod, settings, api };
    };
    // Opening at login is the system's setting, kept by the system. Only an installed app that
    // is not a store package can change it.
    const loginItem =
      app.isPackaged &&
      !process.env.AURORA_QA_DATA &&
      process.windowsStore !== true &&
      process.mas !== true &&
      require("../package.json").auroraDistribution !== "store";
    const pumasiState = async () => {
      const { mod, settings, api } = pumasi();
      const s = settings.get();
      const env = secrets.env();
      const keys = Object.fromEntries(
        Object.entries(mod.DONATABLE).map(([h, name]) => [h, !!env[name]]),
      );
      const out = {
        server: s.server,
        joined: s.joined,
        donate: s.donate,
        dailyCap: s.dailyCap,
        usedToday: s.usedToday,
        auto: s.auto,
        notify: s.notify,
        // Whether the window may join by itself. Test profiles do not, unless a test asks for it:
        // a test run must not register itself on the public relay.
        autoJoin: !process.env.AURORA_QA_DATA || process.env.AURORA_QA_AUTOJOIN === "1",
        // Whether the system opens the app at login; null where the app cannot set that.
        openAtLogin: loginItem ? app.getLoginItemSettings().openAtLogin : null,
        keys,
      };
      if (!s.joined) return out;
      try {
        const me = await api("GET", "/v1/me");
        // Kept so helping by itself can tell, without asking the relay each round.
        if ((me.account ?? "") !== (s.account ?? "")) settings.update({ account: me.account ?? "" });
        return { ...out, me };
      } catch (error) {
        return { ...out, error: error.message };
      }
    };
    // Code mode: one folder the user picked in the system dialog. The window never names a folder itself.
    const workspace = require("./workspace.cjs").createWorkspace();
    const codeCall = (name, fn) =>
      ipcMain.handle(name, (event, ...args) => {
        if (!authorized(event)) throw forbiddenError();
        return fn(event, ...args);
      });
    const codeFolders = require("./code-folders.cjs").createFolderList(
      path.join(app.getPath("userData"), "code-folders.json"),
    );
    // A running request keeps working in the folder it started in.
    const openFolder = (root) => {
      if (agentBusy) throw new Error(tr("작업이 끝난 뒤에 폴더를 바꿀 수 있습니다."));
      const folder = workspace.allow(root);
      savedEdits.clear();
      codeFolders.add(folder.root);
      return folder;
    };
    let qaFolderTurn = 0;
    codeCall("aurora:code-open", async (event) => {
      // Automated UI checks cannot click the system dialog; they name folders instead, taken in turn.
      if (process.env.AURORA_QA_DATA && process.env.AURORA_QA_FOLDER) {
        const names = process.env.AURORA_QA_FOLDER.split(path.delimiter);
        return openFolder(names[qaFolderTurn++ % names.length]);
      }
      if (agentBusy) throw new Error(tr("작업이 끝난 뒤에 폴더를 바꿀 수 있습니다."));
      const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
        properties: ["openDirectory", "createDirectory"],
      });
      if (r.canceled || !r.filePaths[0]) return null;
      return openFolder(r.filePaths[0]);
    });
    // Open a folder again for a saved conversation: only one the user picked before, if it is still there.
    codeCall("aurora:code-reopen", (_e, root) => {
      if (typeof root !== "string" || !codeFolders.has(root)) return null;
      if (workspace.current()?.root === root) return workspace.current();
      try {
        return openFolder(root);
      } catch (error) {
        if (agentBusy) throw error;
        return null;
      }
    });
    codeCall("aurora:code-current", () => workspace.current());
    codeCall("aurora:code-list", (_e, rel) => workspace.list(String(rel ?? "")));
    codeCall("aurora:code-read", (_e, rel) => workspace.read(String(rel ?? "")));
    // The agent works in that folder. Saving and running commands wait for the user's answer.
    const pendingAsks = new Map(); // id -> {kind, resolve(boolean)}
    let agentStop = false;
    let agentBusy = false;
    // "Save all" for the rest of one request: later file changes in it are saved without asking.
    let saveAllEdits = false;
    // Saved changes the user may undo: id -> {path, before, after, existed}. Cleared with the folder.
    const savedEdits = new Map();
    // Action numbers keep counting across requests, so a card in the window names one action only.
    let actionId = 0;
    const runCommand = (command) =>
      require("./run-command.cjs").runCommand(command, { root: workspace.current()?.root });
    codeCall("aurora:agent-run", async (event, payload) => {
      if (agentBusy) throw new Error(tr("이미 요청을 처리 중입니다."));
      const text = String(payload?.text ?? "").slice(0, 20000);
      if (!text.trim()) throw new Error(tr("요청 형식 또는 출력 한도가 올바르지 않습니다."));
      const history = (Array.isArray(payload?.history) ? payload.history : [])
        .filter((m) => m && ["user", "assistant"].includes(m.role) && typeof m.text === "string")
        .map((m) => ({ role: m.role, text: m.text.slice(0, 20000) }));
      const model = typeof payload?.model === "string" ? payload.model : "auto-free";
      const autoOrder = Array.isArray(payload?.autoOrder) ? payload.autoOrder : null;
      agentBusy = true;
      agentStop = false;
      // The user chose beforehand to have file changes in this folder saved without asking.
      saveAllEdits = payload?.saveAll === true;
      const env = secrets.env();
      try {
        return await guarded(env, () =>
          require("./agent.cjs").runAgent(
            { text, history, model, autoOrder },
            {
              workspace,
              exec: runCommand,
              stopped: () => agentStop,
              nextId: () => ++actionId,
              request: ({ autoOrder: order, ...req }, extra = {}) =>
                providers.request(req, {
                  env,
                  autoOrder: order,
                  timeoutMs: 300000,
                  allowPaid: true,
                  onDelta: extra.onDelta,
                  signal: extra.signal,
                }),
              saved: (e) => savedEdits.set(e.id, e),
              emit: (e) => {
                if (!event.sender.isDestroyed())
                  event.sender.send("aurora:agent-event", scrub(e, env));
              },
              ask: ({ id, kind }) =>
                new Promise((resolve) => {
                  if (agentStop) return resolve(false);
                  if (kind === "edit" && saveAllEdits) return resolve(true);
                  pendingAsks.set(id, { kind, resolve });
                }),
            },
          ),
        );
      } finally {
        agentBusy = false;
        saveAllEdits = false;
        for (const a of pendingAsks.values()) a.resolve(false);
        pendingAsks.clear();
      }
    });
    codeCall("aurora:agent-answer", (_e, id, allow, all) => {
      const a = pendingAsks.get(id);
      pendingAsks.delete(id);
      // "Save all" covers file changes only, never commands.
      if (allow === true && all === true && a?.kind === "edit") saveAllEdits = true;
      a?.resolve(allow === true);
    });
    codeCall("aurora:agent-stop", () => {
      agentStop = true;
      for (const a of pendingAsks.values()) a.resolve(false);
      pendingAsks.clear();
    });
    // Undo one saved change, only if the file still holds exactly what was saved.
    codeCall("aurora:code-undo", (_e, id) => {
      const e = savedEdits.get(id);
      if (!e) throw new Error(tr("되돌릴 변경을 찾지 못했습니다."));
      let now = null;
      try {
        now = workspace.read(e.path).text;
      } catch {}
      if (now !== e.after)
        throw new Error(tr("저장한 뒤 파일이 바뀌어 되돌리지 않았습니다."));
      if (e.existed) workspace.write(e.path, e.before);
      else workspace.remove(e.path);
      savedEdits.delete(id);
      return true;
    });
    // What git sees as changed in the folder. Read-only, fixed arguments, no shell.
    const git = (args) =>
      new Promise((resolve) => {
        const root = workspace.current()?.root;
        if (!root) return resolve({ ok: false, output: tr("먼저 폴더를 열어 주세요.") });
        require("node:child_process").execFile(
          "git",
          ["-c", "core.quotepath=off", ...args],
          { cwd: root, timeout: 15000, maxBuffer: 4_000_000, windowsHide: true },
          (error, stdout) =>
            resolve(error && !stdout ? { ok: false, output: "" } : { ok: true, output: stdout }),
        );
      });
    codeCall("aurora:code-git-status", async () => {
      const r = await git(["status", "--porcelain=v1", "--untracked-files=all"]);
      if (!r.ok) return null; // not a git repository, or git is missing
      return r.output
        .split("\n")
        .filter(Boolean)
        .slice(0, 500)
        .map((line) => ({ state: line.slice(0, 2), path: line.slice(3).replace(/^.* -> /, "") }));
    });
    codeCall("aurora:code-git-diff", async (_e, rel) => {
      const file = String(rel ?? "");
      if (!file || file.startsWith("-")) return "";
      const r = await git(["diff", "--no-color", "HEAD", "--", file]);
      return r.ok ? r.output.slice(0, 400000) : "";
    });
    ipcMain.handle("aurora:pumasi-state", (event) => {
      if (!authorized(event)) throw forbiddenError();
      return pumasiState();
    });
    ipcMain.handle("aurora:pumasi-update", (event, patch) => {
      if (!authorized(event)) throw forbiddenError();
      const clean = {};
      if (patch && typeof patch === "object") {
        if (typeof patch.server === "string") clean.server = patch.server;
        if (patch.donate && typeof patch.donate === "object")
          clean.donate = patch.donate;
        if (patch.dailyCap !== undefined) clean.dailyCap = patch.dailyCap;
        if (typeof patch.auto === "boolean") clean.auto = patch.auto;
        if (typeof patch.notify === "boolean") clean.notify = patch.notify;
        if (typeof patch.openAtLogin === "boolean" && loginItem)
          app.setLoginItemSettings({ openAtLogin: patch.openAtLogin });
      }
      pumasi().settings.update(clean);
      return pumasiState();
    });
    ipcMain.handle("aurora:pumasi-join", async (event, invite) => {
      if (!authorized(event)) throw forbiddenError();
      const { api, settings } = pumasi();
      await api("POST", "/v1/join", {
        invite: String(invite ?? "").trim().slice(0, 200),
      });
      settings.update({ joined: true });
      return pumasiState();
    });
    // watch: the window will show these requests to the user, so askers can be told someone sees them.
    let watchRoute = "/v1/open?watch=1";
    ipcMain.handle("aurora:pumasi-open", async (event, watch) => {
      if (!authorized(event)) throw forbiddenError();
      const { mod, api } = pumasi();
      let listed;
      try {
        listed = await api("GET", watch === true ? watchRoute : "/v1/open");
      } catch (error) {
        // An older relay does not know ?watch=1: ask it the plain way from then on.
        if (watch !== true || error?.status !== 404 || watchRoute === "/v1/open") throw error;
        watchRoute = "/v1/open";
        listed = await api("GET", "/v1/open");
      }
      const { slots } = listed;
      // A public request that looks private is not shown to anyone here, whatever sent it.
      const shown = slots.filter((slot) => typeof slot.preview !== "string" || !mod.privateReason(slot.preview));
      for (const slot of shown) if (typeof slot.preview === "string") previews.set(slot.slotId, slot.preview);
      return shown;
    });
    // Public request texts as the relay listed them. A request the user accepts is solved from
    // this copy, never from text the window hands back.
    const previews = new Map();
    // Requests this device took and could not send an answer for: not taken again by itself.
    const gaveUp = new Set();
    const thisDevice = () => {
      const os = require("node:os");
      let user = "";
      try {
        user = os.userInfo().username;
      } catch {
        // No account name to look for.
      }
      return { home: os.homedir(), user, host: os.hostname() };
    };
    let helping = false;
    // Answer one waiting request. `sender` is the window that runs programs and shows progress.
    // byHand: the user accepted this request, so every free key they connected may be used for it.
    const helpSlot = async (slotId, sender, { byHand = false, preview = previews.get(slotId) } = {}) => {
      const event = { sender };
      if (typeof slotId !== "string" || !/^[\w-]{1,64}$/.test(slotId))
        throw new Error(tr("알 수 없는 작업입니다."));
      if (helping) throw new Error(tr("한 번에 하나씩만 도울 수 있습니다."));
      helping = true;
      const env = secrets.env();
      try {
        const { mod, settings, api } = pumasi();
        const picked = Object.values(settings.get().donate).some(Boolean);
        return await guarded(env, () =>
          mod.help(slotId, {
            api,
            env,
            settings,
            preview: typeof preview === "string" ? preview : undefined,
            lend: byHand && !picked ? Object.fromEntries(Object.keys(mod.DONATABLE).map((h) => [h, true])) : undefined,
            device: thisDevice(),
            screenRequest: (text, { env: donated }) =>
              mod.screen(text, {
                call: async (prompt) =>
                  (
                    await providers.request(
                      { action: "work", model: "auto-free", text: prompt, context: [], maxOutputTokens: 2000 },
                      { env: donated, allowPaid: false, timeoutMs: 60_000 },
                    )
                  ).text,
              }),
            request: providers.request,
            // The helper's whole app answers, with the donated free keys and no paid fallback.
            solve: async (text, { env: donated }) => {
              const r = await require("./smart.cjs").run(
                { text, context: [], model: "auto-free" },
                // The relay drops a task after ten minutes; stop a little before that.
                {
                  env: donated,
                  stats: stats(),
                  allowPaid: false,
                  signal: AbortSignal.timeout(540_000),
                  runCode: runCodeIn(event.sender),
                },
              );
              const u = r.usage;
              return {
                text: r.text,
                inputTokens: u.route.in + u.work.in + u.check.in,
                outputTokens: u.route.out + u.work.out + u.check.out,
              };
            },
            sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
            onProgress: (e) =>
              event.sender.isDestroyed() ||
              event.sender.send("aurora:pumasi-progress", {
                slotId: e.slotId,
                state: e.state,
                tokens: e.tokens,
              }),
          }),
        );
      } catch (error) {
        if (error?.blocked) gaveUp.add(slotId);
        throw error;
      } finally {
        helping = false;
      }
    };
    ipcMain.handle("aurora:pumasi-help", async (event, slotId) => {
      if (!authorized(event)) throw forbiddenError();
      // Helping is for people who signed in with GitHub, so an asker knows who answered.
      if (!(await pumasiState()).me?.account) throw new Error(tr("GitHub로 로그인해야 도울 수 있습니다."));
      return helpSlot(slotId, event.sender, { byHand: true });
    });
    // Helping automatically: while a window is open and the user turned it on, look for a waiting
    // request every twenty seconds and answer it with the donated free keys.
    const AUTO_EVERY_MS = 20_000;
    const autoHelp = async () => {
      let wait = AUTO_EVERY_MS;
      try {
        // Read the switch first: a device that never turned this on gets no identity made for it.
        const on = require("./pumasi.cjs")
          .createSettings(path.join(app.getPath("userData"), "pumasi.json"))
          .get().auto;
        let sender = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())?.webContents;
        // The user closed the window but left the app running: keep helping from a hidden one.
        // It is used from the next round on, once its page has loaded.
        if (!sender && on) createWindow({ show: false });
        if (sender?.isLoading()) sender = null;
        if (sender && on) {
          const { mod, settings, api } = pumasi();
          await mod.autoOnce({
            api,
            env: secrets.env(),
            settings,
            busy: () => helping || !!asking,
            skip: (slotId) => gaveUp.has(slotId),
            helpOne: (slotId, preview) => helpSlot(slotId, sender, { preview }),
          });
        }
      } catch {
        // Someone else took it, the asker left, or the relay is unreachable: try again later.
        wait = AUTO_EVERY_MS * 3;
      }
      setTimeout(autoHelp, wait).unref();
    };
    setTimeout(autoHelp, 5000).unref();
    // Pumasi mode: one public request to other users. The user's own model writes the request
    // from their question and refuses sensitive ones; the answer that comes back is looked over
    // here before the window gets it.
    const ownModel = (env, signal) => async (prompt) =>
      (
        await providers.request(
          { action: "work", model: "auto-free", text: prompt, context: [], maxOutputTokens: 2000 },
          { env, allowPaid: true, timeoutMs: 60_000, signal },
        )
      ).text;
    let prepared = "";
    ipcMain.handle("aurora:pumasi-prepare", async (event, payload) => {
      if (!authorized(event)) throw forbiddenError();
      const env = secrets.env();
      try {
        const r = await require("./pumasi.cjs").prepare(String(payload?.question ?? ""), {
          call: ownModel(env),
          context: typeof payload?.context === "string" ? payload.context : "",
        });
        prepared = r.text;
        return { text: scrub(r.text, env) };
      } catch (error) {
        if (error?.blocked) return { blocked: redact(String(error.why ?? ""), env) };
        throw new Error(redact(error?.message ?? String(error), env));
      }
    });
    let asking = null;
    // Signing in with GitHub: the window shows the code, the browser opens GitHub's page for it,
    // and the token goes to the relay once and is dropped.
    let signingIn = null;
    ipcMain.handle("aurora:pumasi-login", async (event) => {
      if (!authorized(event)) throw forbiddenError();
      if (signingIn) throw new Error(tr("이미 로그인하는 중입니다."));
      const { mod, settings, api } = pumasi();
      signingIn = new AbortController();
      try {
        const token = await mod.githubToken({
          signal: signingIn.signal,
          sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
          onCode: (code) => {
            if (!event.sender.isDestroyed()) event.sender.send("aurora:pumasi-login-code", code);
            void shell.openExternal(code.uri);
          },
        });
        if (!settings.get().joined) {
          await api("POST", "/v1/join", {});
          settings.update({ joined: true });
        }
        await api("POST", "/v1/account/github", { token });
        return pumasiState();
      } catch (error) {
        throw new Error(redact(error?.message ?? String(error), secrets.env()));
      } finally {
        signingIn = null;
      }
    });
    ipcMain.handle("aurora:pumasi-login-cancel", (event) => {
      if (!authorized(event)) throw forbiddenError();
      signingIn?.abort();
    });
    ipcMain.handle("aurora:pumasi-logout", async (event) => {
      if (!authorized(event)) throw forbiddenError();
      await pumasi().api("POST", "/v1/account/signout", {});
      return pumasiState();
    });
    ipcMain.handle("aurora:pumasi-ask", async (event, text, options) => {
      if (!authorized(event)) throw forbiddenError();
      if (asking) throw new Error(tr("이미 도움을 요청하는 중입니다."));
      const { mod, settings, api } = pumasi();
      asking = new AbortController();
      const env = secrets.env();
      const signal = asking.signal;
      try {
        // A request the user edited is looked at again before it goes out.
        if (!(await pumasiState()).me?.account) throw new Error(tr("GitHub로 로그인해야 푸마시를 요청할 수 있습니다."));
        if (String(text ?? "").trim() !== prepared.trim()) await mod.screen(String(text ?? ""), { call: ownModel(env, signal) });
        // The first request joins by itself; a relay that still wants an invite says so.
        if (!settings.get().joined) {
          await api("POST", "/v1/join", {});
          settings.update({ joined: true });
        }
        const r = await mod.ask(text, {
          api,
          anonymous: options?.anonymous === true,
          fallback: options?.fallback === true ? async (question) => {
            const reply = await providers.request(
              { action: "work", model: "auto-free", text: question, context: [], maxOutputTokens: 2000 },
              { env, allowPaid: false, signal, timeoutMs: 60_000 },
            );
            return reply.text;
          } : undefined,
          signal,
          sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
          review: (request, answer) =>
            mod.review(request, answer, {
              call: ownModel(env, signal),
              recompute: async (request) => {
                const done = await require("./smart.cjs").run(
                  { text: request, context: [], model: "auto-free" },
                  { env, stats: stats(), allowPaid: true, signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]), runCode: runCodeIn(event.sender) },
                );
                // Only what a program printed counts as a second calculation.
                return done.computed ? String(done.text).split("\n\n")[0] : null;
              },
            }),
          onProgress: (e) =>
            event.sender.isDestroyed() ||
            event.sender.send("aurora:pumasi-ask-progress", { state: e.state, tries: e.tries }),
          preferredHost: options?.preferredHost,
          acceptMs: options?.waitLonger === true ? 180000 : 45000,
        });
        return { text: scrub(r.text, env), local: r.local === true, checked: r.review.checked === true, recomputed: r.review.recomputed === true, tries: r.tries, slot: r.slot, by: typeof r.by === "string" ? r.by.slice(0, 60) : undefined };
      } catch (error) {
        throw new Error(redact(error?.message ?? String(error), env));
      } finally {
        asking = null;
      }
    });
    // Rate an answer this app received: 1, -1, or 0 to take it back.
    ipcMain.handle("aurora:pumasi-rate", async (event, slot, value) => {
      if (!authorized(event)) throw forbiddenError();
      if (typeof slot !== "string" || !/^[\w-]{8,64}$/.test(slot) || ![1, -1, 0].includes(value)) throw new Error("bad rating");
      return pumasi().api("POST", `/v1/answers/${slot}/rate`, { value });
    });
    ipcMain.handle("aurora:pumasi-given", async (event) => {
      if (!authorized(event)) throw forbiddenError();
      if (!pumasi().settings.get().joined) return [];
      return (await pumasi().api("GET", "/v1/answers/given")).answers;
    });
    // The side panel's page reader: one public page the user typed, read the way the tool reads it.
    ipcMain.handle("aurora:read-page", async (event, url) => {
      if (!authorized(event)) throw forbiddenError();
      if (typeof url !== "string" || url.length > 2000) throw new Error(tr("주소가 올바르지 않습니다."));
      try {
        return await require("./search.cjs").readPage(url, { render: pageRenderer() });
      } catch (error) {
        throw new Error(
          /not a public page/.test(error?.message) ? tr("내 컴퓨터나 내부 네트워크 주소는 읽지 않습니다.") : tr("이 페이지를 읽지 못했습니다."),
        );
      }
    });
    // Someone's public card, by their GitHub name.
    ipcMain.handle("aurora:pumasi-profile", async (event, login) => {
      if (!authorized(event)) throw forbiddenError();
      if (typeof login !== "string" || !/^[A-Za-z0-9-]{1,39}$/.test(login)) throw new Error("bad name");
      return pumasi().api("GET", `/v1/profiles/${login}`);
    });
    ipcMain.handle("aurora:pumasi-ask-cancel", (event) => {
      if (!authorized(event)) throw forbiddenError();
      asking?.abort();
    });
    let workerStats;
    // Per-model success and latency only: model ids and numbers, never keys or prompts.
    const stats = () =>
      (workerStats ??= require("./worker-stats.cjs").createStatsStore({
        file: path.join(app.getPath("userData"), "worker-stats.json"),
      }));
    ipcMain.handle("aurora:set-lang", (event, lang) => {
      if (!authorized(event)) throw forbiddenError();
      require("./i18n.cjs").setLang(lang);
    });
    ipcMain.handle("aurora:ai-status", (event) => {
      if (!authorized(event)) throw forbiddenError();
      return providers.status(secrets.env());
    });
    ipcMain.handle("aurora:ai-request", async (event, payload) => {
      if (!authorized(event)) throw forbiddenError();
      const id = event.sender.id;
      if (inFlight.has(id)) throw new Error(tr("이미 요청을 처리 중입니다."));
      inFlight.add(id);
      try {
        const env = secrets.env();
        // Send the answer so far to the window as it streams, at most ~15 times a second.
        // Keys are masked the same way as in the final answer.
        let last = 0;
        let timer = null;
        let latest = "";
        const push = () => {
          timer = null;
          last = Date.now();
          if (!event.sender.isDestroyed())
            event.sender.send("aurora:ai-delta", scrub(latest, env));
        };
        const onDelta = (text) => {
          latest = text;
          if (timer) return;
          const wait = Math.max(0, 66 - (Date.now() - last));
          timer = setTimeout(push, wait);
        };
        try {
          return await guarded(env, () =>
            providers.request(payload, {
              env,
              allowPaid: true,
              onDelta,
            }),
          );
        } finally {
          if (timer) clearTimeout(timer);
        }
      } finally {
        inFlight.delete(id);
      }
    });
    // Programs written by a model run in the asking window's sandboxed frame (public/sandbox.html):
    // its own origin, no network, no way back into the app. This process never runs them.
    const codeRuns = new Map();
    ipcMain.on("aurora:code-ran", (event, id, result) => {
      const waiting = codeRuns.get(id);
      if (!waiting || waiting.sender !== event.sender || !authorized(event)) return;
      waiting.done({
        ok: result?.ok === true,
        out: String(result?.out ?? "").slice(0, 8000),
        ...(result?.error ? { error: String(result.error).slice(0, 500) } : {}),
      });
    });
    const runCodeIn = (sender) => (code) =>
      new Promise((resolve) => {
        if (sender.isDestroyed()) return resolve({ ok: false, out: "", error: "no window" });
        const id = require("node:crypto").randomUUID();
        const done = (result) => {
          clearTimeout(timer);
          codeRuns.delete(id);
          resolve(result);
        };
        const timer = setTimeout(() => done({ ok: false, out: "", error: "timeout" }), 25000);
        codeRuns.set(id, { sender, done });
        sender.send("aurora:run-code", id, String(code).slice(0, 100000));
      });
    // Ask: the app decides how to work on the question (direct or split, computing by program).
    let askControl = null;
    ipcMain.handle("aurora:ask", async (event, payload) => {
      if (!authorized(event)) throw forbiddenError();
      const id = event.sender.id;
      if (inFlight.has(id)) throw new Error(tr("이미 요청을 처리 중입니다."));
      inFlight.add(id);
      const smart = require("./smart.cjs");
      const control = (askControl = smart.createControl());
      const env = secrets.env();
      // The answer so far goes to the window at most ~15 times a second, keys masked.
      let last = 0;
      let timer = null;
      let latest = "";
      const push = () => {
        timer = null;
        last = Date.now();
        if (!event.sender.isDestroyed())
          event.sender.send("aurora:ai-delta", scrub(latest, env));
      };
      try {
        return await guarded(env, () =>
          smart.run(
            {
              text: String(payload?.text ?? ""),
              context: Array.isArray(payload?.context) ? payload.context : [],
              images: Array.isArray(payload?.images) ? payload.images : undefined,
              model: typeof payload?.model === "string" ? payload.model : "auto-free",
              autoOrder: Array.isArray(payload?.autoOrder) ? payload.autoOrder : undefined,
              depth: ["light", "deep"].includes(payload?.depth) ? payload.depth : "auto",
              instructions: typeof payload?.instructions === "string" ? payload.instructions : undefined,
            },
            {
              env,
              stats: stats(),
              allowPaid: true,
              signal: control.signal,
              runCode: runCodeIn(event.sender),
              // Only the user's own questions may search; requests from other people never do.
              tools: require("./tools.cjs").forUser({ web: payload?.search !== false }),
              render: pageRenderer(),
              signalFor: control.signalFor,
              skipped: control.skipped,
              onProgress: (e) => {
                if (!event.sender.isDestroyed())
                  event.sender.send("aurora:ask-progress", scrub(e, env));
              },
              onDelta: (text) => {
                latest = text;
                if (timer) return;
                timer = setTimeout(push, Math.max(0, 66 - (Date.now() - last)));
              },
            },
          ),
        );
      } finally {
        if (timer) clearTimeout(timer);
        if (askControl === control) askControl = null;
        inFlight.delete(id);
      }
    });
    ipcMain.handle("aurora:ask-control", (event, action, partId) => {
      if (!authorized(event)) throw forbiddenError();
      if (action === "stop") askControl?.stop();
      else if (action === "finish") askControl?.finish();
      else if (action === "skip" && typeof partId === "string") askControl?.skip(partId);
    });
    ipcMain.handle("aurora:team-run", async (event, payload) => {
      if (!authorized(event)) throw forbiddenError();
      const id = event.sender.id;
      if (inFlight.has(id)) throw new Error(tr("이미 요청을 처리 중입니다."));
      inFlight.add(id);
      try {
        const env = secrets.env();
        const copies = [1, 2, 3].includes(payload?.pumasi?.copies)
          ? payload.pumasi.copies
          : 0;
        const remote = copies
          ? (prompts) => {
              const { mod, api } = pumasi();
              return mod.runRemote(prompts, {
                api,
                copies,
                sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
                onProgress: (e) =>
                  event.sender.send("aurora:team-progress", e),
              });
            }
          : undefined;
        const result = await guarded(env, () =>
          require("./team.cjs").orchestrate(payload, {
            env,
            remote,
            onProgress: (e) =>
              event.sender.send("aurora:team-progress", scrub(e, env)),
            stats: stats(),
          }),
        );
        return result;
      } finally {
        inFlight.delete(id);
      }
    });
    const root = path.resolve(__dirname, "../dist");
    protocol.handle("aurora", (request) => {
      const url = new URL(request.url);
      if (url.host !== "app") return new Response("Forbidden", { status: 403 });
      let target;
      try {
        target = path.resolve(root, "." + decodeURIComponent(url.pathname));
      } catch {
        return new Response("Bad request", { status: 400 });
      }
      if (
        !target.startsWith(root + path.sep) ||
        !fs.existsSync(target) ||
        !fs.statSync(target).isFile()
      ) {
        return new Response("Not found", { status: 404 });
      }
      return net.fetch(pathToFileURL(target).toString());
    });
    session.defaultSession.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false),
    );
    session.defaultSession.setPermissionCheckHandler(() => false);
    createWindow();
    require("./updates.cjs").setupUpdates({
      app,
      dialog,
      Menu,
      autoUpdater: require("electron-updater").autoUpdater,
      macSigned:
        require("../package.json").auroraAutoUpdate?.macSigned === true,
      disabled: !!process.env.AURORA_QA_DATA,
      channelStore: {
        read: () =>
          fs.readFileSync(path.join(app.getPath("userData"), "update-channel"), "utf8").trim(),
        write: (c) =>
          fs.writeFileSync(path.join(app.getPath("userData"), "update-channel"), c),
      },
      storeDistribution:
        process.windowsStore === true ||
        require("../package.json").auroraDistribution === "store",
    });
    app.on("activate", () => {
      // The only window may be the hidden one that helping automatically keeps.
      if (!BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible())) showWindow();
    });
  });
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
