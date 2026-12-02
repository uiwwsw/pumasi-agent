// Some pages are drawn by their own scripts: fetched plainly they come back nearly empty. Those are
// drawn in a hidden window of the app's own browser, then handed back as HTML to be read as text
// like any other page. The model never sees or touches the window.
//
// The window is kept apart from everything else in the app: its own in-memory session (no cookies
// or sign-ins of the user's), no Node, sandboxed, no pop-ups, downloads or permissions, and every
// request it makes, including ones the page's scripts make, must go to a public address.
const PARTITION = "pumasi-reader";
const LOAD_MS = 12000;
// After loading, scripts often still fetch and draw; this is how long they get.
const SETTLE_MS = 1500;
// Drawn at once at most; more wait their turn.
const AT_ONCE = 2;

/**
 * @param {{BrowserWindow: any, session: any, publicUrl: (url: string) => boolean}} electron
 * @returns {(url: string, io?: {signal?: AbortSignal}) => Promise<{url: string, title: string, html: string}>}
 */
function createRenderer({ BrowserWindow, session, publicUrl }) {
  let ses = null;
  const setUp = () => {
    if (ses) return ses;
    ses = session.fromPartition(PARTITION, { cache: false });
    ses.webRequest.onBeforeRequest((details, done) => {
      const ok = details.url.startsWith("data:") || details.url.startsWith("blob:") || publicUrl(details.url);
      done({ cancel: !ok });
    });
    ses.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on("will-download", (event) => event.preventDefault());
    // Look like an ordinary browser: some sites turn away anything that names Electron.
    ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|pumasi[\w-]*|aurora[\w-]*)\/\S+/gi, ""));
    return ses;
  };

  let running = 0;
  const waiting = [];
  const turn = () =>
    running < AT_ONCE ? (running++, Promise.resolve()) : new Promise((go) => waiting.push(go));
  const done = () => {
    const next = waiting.shift();
    if (next) next();
    else running--;
  };

  return async function render(url, io = {}) {
    if (!publicUrl(url)) throw new Error("not a public page");
    await turn();
    let win = null;
    try {
      if (io.signal?.aborted) throw new Error("stopped");
      win = new BrowserWindow({
        show: false,
        width: 1280,
        height: 900,
        webPreferences: {
          session: setUp(),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          images: false,
          spellcheck: false,
          backgroundThrottling: false,
        },
      });
      const contents = win.webContents;
      contents.setAudioMuted(true);
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("will-navigate", (event, next) => {
        if (!publicUrl(next)) event.preventDefault();
      });
      const stop = () => win && !win.isDestroyed() && win.destroy();
      io.signal?.addEventListener("abort", stop, { once: true });
      await Promise.race([
        // A redirect or a page that keeps loading rejects here; what was drawn is still read.
        win.loadURL(url).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, LOAD_MS)),
      ]);
      if (win.isDestroyed()) throw new Error("stopped");
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      if (win.isDestroyed()) throw new Error("stopped");
      const page = await contents.executeJavaScript(
        "({ url: location.href, title: document.title, html: document.documentElement.outerHTML })",
        false,
      );
      if (!page || !publicUrl(String(page.url))) throw new Error("not a public page");
      return { url: String(page.url), title: String(page.title ?? ""), html: String(page.html ?? "").slice(0, 2_000_000) };
    } finally {
      if (win && !win.isDestroyed()) win.destroy();
      done();
    }
  };
}

module.exports = { createRenderer };
