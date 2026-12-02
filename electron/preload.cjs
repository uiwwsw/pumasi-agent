const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("auroraAI", {
  status: () => ipcRenderer.invoke("aurora:ai-status"),
  // The UI language, so main-process messages and dialogs match the window.
  setLang: (lang) => ipcRenderer.invoke("aurora:set-lang", lang),
  request: (payload) => ipcRenderer.invoke("aurora:ai-request", payload),
  team: (payload) => ipcRenderer.invoke("aurora:team-run", payload),
  // Write-only: the window can save, replace or remove a key and see whether one is set.
  // There is deliberately no way to read a saved key back.
  secrets: {
    list: () => ipcRenderer.invoke("aurora:secrets-list"),
    set: (name, value) => ipcRenderer.invoke("aurora:secrets-set", name, value),
    add: (value) => ipcRenderer.invoke("aurora:secrets-add", value),
    openRouterLogin: () => ipcRenderer.invoke("aurora:openrouter-login"),
    openRouterCancel: () => ipcRenderer.invoke("aurora:openrouter-cancel"),
    remove: (name) => ipcRenderer.invoke("aurora:secrets-remove", name),
    setCompatUrl: (url) => ipcRenderer.invoke("aurora:secrets-compat-url", url),
    openSignup: (host) => ipcRenderer.invoke("aurora:open-signup", host),
  },
  // Pumasi: a sealed task and its result never come to the window. A public request does: it is
  // shown to the user who may accept it, with the answer their app sent back.
  pumasi: {
    state: () => ipcRenderer.invoke("aurora:pumasi-state"),
    update: (patch) => ipcRenderer.invoke("aurora:pumasi-update", patch),
    join: (invite) => ipcRenderer.invoke("aurora:pumasi-join", invite),
    open: (watch) => ipcRenderer.invoke("aurora:pumasi-open", watch === true),
    help: (slotId) => ipcRenderer.invoke("aurora:pumasi-help", slotId),
    // Pumasi mode: the user's model writes a public request from the question, other users see
    // it, and the answer comes back to the asker after this app looked it over.
    prepare: (payload) => ipcRenderer.invoke("aurora:pumasi-prepare", payload),
    ask: (text, options) => ipcRenderer.invoke("aurora:pumasi-ask", text, options),
    // Sign in with GitHub: the code to type on github.com arrives through onLoginCode.
    login: () => ipcRenderer.invoke("aurora:pumasi-login"),
    loginCancel: () => ipcRenderer.invoke("aurora:pumasi-login-cancel"),
    logout: () => ipcRenderer.invoke("aurora:pumasi-logout"),
    onLoginCode: (fn) => {
      const h = (_e, data) => fn(data);
      ipcRenderer.on("aurora:pumasi-login-code", h);
      return () => ipcRenderer.removeListener("aurora:pumasi-login-code", h);
    },
    askCancel: () => ipcRenderer.invoke("aurora:pumasi-ask-cancel"),
    rate: (slot, value) => ipcRenderer.invoke("aurora:pumasi-rate", slot, value),
    given: () => ipcRenderer.invoke("aurora:pumasi-given"),
    readPage: (url) => ipcRenderer.invoke("aurora:read-page", url),
    profile: (login) => ipcRenderer.invoke("aurora:pumasi-profile", login),
    onAskProgress: (fn) => {
      const h = (_e, data) => fn(data);
      ipcRenderer.on("aurora:pumasi-ask-progress", h);
      return () => ipcRenderer.removeListener("aurora:pumasi-ask-progress", h);
    },
    onProgress: (fn) => {
      const h = (_e, data) => fn(data);
      ipcRenderer.on("aurora:pumasi-progress", h);
      return () => ipcRenderer.removeListener("aurora:pumasi-progress", h);
    },
  },
  // Code mode: files inside the one folder picked in the system dialog.
  code: {
    open: () => ipcRenderer.invoke("aurora:code-open"),
    reopen: (root) => ipcRenderer.invoke("aurora:code-reopen", root),
    current: () => ipcRenderer.invoke("aurora:code-current"),
    list: (rel) => ipcRenderer.invoke("aurora:code-list", rel),
    read: (rel) => ipcRenderer.invoke("aurora:code-read", rel),
    // The window cannot write files itself: the agent saves a change only after the user approves it.
    run: (payload) => ipcRenderer.invoke("aurora:agent-run", payload),
    answer: (id, allow, all) => ipcRenderer.invoke("aurora:agent-answer", id, allow, all),
    // Undo a change the agent saved; the main process restores what it kept, the window sends only the id.
    undo: (id) => ipcRenderer.invoke("aurora:code-undo", id),
    gitStatus: () => ipcRenderer.invoke("aurora:code-git-status"),
    gitDiff: (rel) => ipcRenderer.invoke("aurora:code-git-diff", rel),
    stop: () => ipcRenderer.invoke("aurora:agent-stop"),
    onEvent: (fn) => {
      const h = (_e, data) => fn(data);
      ipcRenderer.on("aurora:agent-event", h);
      return () => ipcRenderer.removeListener("aurora:agent-event", h);
    },
  },
  // The answer so far while it streams in (plain answers only).
  // The app decides how to work on a question; progress says what is actually happening.
  ask: (payload) => ipcRenderer.invoke("aurora:ask", payload),
  canSearch: true,
  // A program a model wrote is run in the window's sandboxed frame; the result goes back.
  onRunCode: (fn) => {
    const h = async (_e, id, code) => {
      let result;
      try {
        result = await fn(code);
      } catch (error) {
        result = { ok: false, out: "", error: String(error?.message ?? error) };
      }
      ipcRenderer.send("aurora:code-ran", id, result);
    };
    ipcRenderer.on("aurora:run-code", h);
    return () => ipcRenderer.removeListener("aurora:run-code", h);
  },
  askControl: (action, partId) => ipcRenderer.invoke("aurora:ask-control", action, partId),
  onAskProgress: (fn) => {
    const h = (_e, data) => fn(data);
    ipcRenderer.on("aurora:ask-progress", h);
    return () => ipcRenderer.removeListener("aurora:ask-progress", h);
  },
  onAnswerDelta: (fn) => {
    const h = (_e, text) => fn(text);
    ipcRenderer.on("aurora:ai-delta", h);
    return () => ipcRenderer.removeListener("aurora:ai-delta", h);
  },
  onTeamProgress: (fn) => {
    const h = (_e, data) => fn(data);
    ipcRenderer.on("aurora:team-progress", h);
    return () => ipcRenderer.removeListener("aurora:team-progress", h);
  },
});
