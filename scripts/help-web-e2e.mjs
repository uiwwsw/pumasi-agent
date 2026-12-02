// Pumasi mode from the web version, end to end: the built web app in a real browser asks, a real
// copy of the desktop app accepts and answers, and a relay on this machine sits between them.
// The browser makes its own device key, signs and seals with WebCrypto, and reaches the relay
// across origins, so the relay's page list is exercised for real.
// The model provider is faked on both sides, so no real key or outside service is used.
import assert from "node:assert/strict";
import http from "node:http";
import { _electron as electron, chromium, expect } from "@playwright/test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createRelay } from "../relay/server.mjs";

// The built web app, served the way the site serves it.
const root = path.resolve("web-dist");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png" };
const site = http.createServer(async (req, res) => {
  const name = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.join(root, name.endsWith("/") ? `${name}index.html` : name);
  try {
    if (!file.startsWith(root)) throw new Error("outside");
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const siteUrl = `http://127.0.0.1:${site.address().port}`;

// Only this page may call the relay from a browser.
// GitHub's device sign-in, as the relay sees it: a code first, then a token once the user typed it.
const githubDevice = async (url) =>
  url.endsWith("/login/device/code")
    ? { device_code: "device-code-e2e", user_code: "WDJB-MJHT", interval: 5, expires_in: 900 }
    : { access_token: "token-of-web-park-e2e-000000" };
const relay = createRelay({
  file: ":memory:", open: true, grant: 20000, origins: [siteUrl], githubClientId: "e2e-app", githubDevice,
  github: async (token) => (token === "token-of-web-park-e2e-000000" ? { id: 3, login: "web-park", clientId: "e2e-app" } : null),
});
const server = http.createServer(relay.handle);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const relayUrl = `http://127.0.0.1:${server.address().port}`;

// Built from parts so the repo secret scanner does not flag these fake values.
const FAKE_KEY = ["nvapi", "fake", "e2e", "value", "1234"].join("-");
const FAKE_WEB_KEY = ["sk", "or", "v1", "fake", "web", "e2e", "value", "1234"].join("-");

/** Every model call gets a canned reply; calls to this machine (the relay, the site) are real. */
function fakeModel(text) {
  const real = globalThis.fetch.bind(globalThis);
  globalThis.modelCalls = [];
  globalThis.modelReply = text;
  globalThis.requestReply = { sensitive: false, request: "17 × 23을 계산해 주세요." };
  globalThis.screenReply = { sensitive: false };
  globalThis.reviewReply = { fits: true, sound: true, harmful: false, calc: true, final: "391" };
  globalThis.fetch = async (url, init) => {
    if (!/^https:/.test(String(url))) return real(url, init);
    const body = JSON.parse(init?.body ?? "{}");
    const prompt = String(body.messages?.at(-1)?.content ?? "");
    const kind = prompt.includes("Write the request those strangers will read")
      ? "request"
      : prompt.includes("Check the answer before it is shown")
        ? "review"
        : prompt.includes("Decide whether it is sensitive")
          ? "screen"
          : "work";
    if (kind === "work") globalThis.modelCalls.push(prompt);
    const content = kind === "work" ? globalThis.modelReply : JSON.stringify(globalThis[kind + "Reply"]);
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 40, completion_tokens: 60 } }),
    };
  };
}
const fakeModelSource = `(${fakeModel})`;

// The helper: a desktop app with a free key, pointed at this relay, joining by itself.
const profile = await mkdtemp(path.join(tmpdir(), "pumasi-web-e2e-"));
await writeFile(path.join(profile, "pumasi.json"), JSON.stringify({ server: relayUrl }));
const app = await electron.launch({
  args: [".", "--lang=ko"],
  env: {
    ...process.env,
    AURORA_QA_DATA: profile,
    AURORA_QA_AUTOJOIN: "1",
    AURORA_DISABLE_ENV_FILE: "1",
    AURORA_OLLAMA: "0",
    OPENAI_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    AURORA_OPENAI_COMPAT_URL: "",
    AURORA_OPENAI_COMPAT_KEY: "",
    GEMINI_API_KEY: "",
    GROQ_API_KEY: "",
    OPENROUTER_API_KEY: "",
    NVIDIA_API_KEY: FAKE_KEY,
  },
});
await app.evaluate((_electron, [source, text]) => (0, eval)(source)(text), [fakeModelSource, "17 × 23 = 391"]);
const helper = await app.firstWindow();
const errors = [];
helper.on("pageerror", (e) => errors.push(`helper: ${e.message}`));
await helper.reload();

// The asker: the web app in a browser, with a key and this relay set the way a user's browser
// would have them. The relay address is only honoured because the page is served from this machine.
// Playwright's own Chromium when it is installed, else the Chrome on this machine.
const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
const context = await browser.newContext({ locale: "ko-KR" });
// The page's own rules forbid eval, so the fake is put in as a script of its own.
await context.addInitScript({
  content: `if (window.top === window) {
    localStorage.setItem("pumasi.web.keys.v1", JSON.stringify({ keys: { OPENROUTER_API_KEY: { value: ${JSON.stringify(FAKE_WEB_KEY)}, savedAt: new Date().toISOString() } }, compatUrl: "" }));
    localStorage.setItem("pumasi.web.relay.v1", ${JSON.stringify(relayUrl)});
    ${fakeModelSource}("처음 답: 381");
  }`,
});
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(`web: ${e.message}`));
const relayCalls = [];
page.on("request", (r) => r.url().startsWith(relayUrl) && relayCalls.push(`${r.method()} ${new URL(r.url()).pathname}`));
await page.goto(`${siteUrl}/app/`);

const webState = () => page.evaluate(() => window.auroraAI.pumasi.state());
const helperState = () => helper.evaluate(() => window.auroraAI.pumasi.state());
const jobsOnRelay = () => relay.db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n;
const card = helper.locator(".pumasi-request");
const PROGRAM = "```js\n// RUN\nconsole.log(17 * 23)\n```";
async function openRequest() {
  await page.getByRole("button", { name: "푸마시 하기" }).first().click();
  await expect(page.getByLabel("공개할 요청")).toHaveValue("17 × 23을 계산해 주세요.");
}
const post = () => page.getByRole("button", { name: "공개하고 요청" }).click();

try {
  await expect.poll(async () => (await helperState()).joined, { timeout: 20000 }).toBe(true);
  // Helping needs a GitHub sign-in. The test links the desktop app to an account the way the
  // relay's sign-in route does, without reaching GitHub.
  {
    const id = relay.db.prepare("SELECT id FROM users WHERE id NOT LIKE 'gh:%'").get().id;
    relay.db.prepare("INSERT INTO users (id, credits, created, login) VALUES ('gh:2', 0, ?, 'helper-lee')").run(Date.now());
    relay.db.prepare("UPDATE users SET account='gh:2' WHERE id=?").run(id);
  }
  const before = (await helperState()).me;

  // The web version asks and does nothing else: it has not joined, takes no requests, lends no key.
  assert.equal(await page.evaluate(() => window.auroraAI.pumasi.askOnly), true);
  assert.deepEqual(await page.evaluate(() => window.auroraAI.pumasi.usable()), { ok: true });
  assert.equal((await webState()).joined, false);
  await expect(page.evaluate(() => window.auroraAI.pumasi.help("x"))).rejects.toThrow(/데스크톱 앱/);
  await expect(page.evaluate(() => window.auroraAI.pumasi.update({ auto: true }))).rejects.toThrow(/데스크톱 앱/);

  // An answer from the asker's own model first.
  const editor = page.getByRole("textbox", { name: "메시지", exact: true });
  await editor.fill("우리 팀 회의 자료에 넣을 건데, 17 곱하기 23은?");
  await page.getByRole("button", { name: "보내기", exact: true }).click();
  await expect(page.locator(".message.assistant")).toContainText("처음 답: 381");
  // From here on the asker's own model computes with a program, as it would when checking.
  await page.evaluate((reply) => (globalThis.modelReply = reply), PROGRAM);

  // Asking needs a GitHub sign-in on the web too. The relay asks GitHub for the code and waits for
  // it; the page shows the code and a link, and never sees a token.
  await page.getByRole("button", { name: "푸마시 하기" }).first().click();
  await expect(page.locator(".github-signin")).toContainText("푸마시를 요청하려면 GitHub로 로그인합니다.");
  await page.getByRole("button", { name: "GitHub로 로그인" }).click();
  await expect(page.locator(".pumasi-login-code")).toHaveText("WDJB-MJHT");
  await expect(page.locator(".github-signin a")).toHaveAttribute("href", "https://github.com/login/device");
  // Once signed in, the dialog goes on to the request by itself.
  await expect(page.getByLabel("공개할 요청")).toBeVisible({ timeout: 20000 });
  assert.equal((await webState()).me.account, "web-park");
  assert.ok(!relayCalls.some((c) => c.includes("token")));
  await page.getByRole("button", { name: "취소" }).click();

  // A sensitive question is refused in the browser too, with the reason.
  await page.evaluate(() => (globalThis.requestReply = { sensitive: true, why: "특정인의 건강 정보", request: "" }));
  await page.getByRole("button", { name: "푸마시 하기" }).first().click();
  await expect(page.locator(".help-blocked")).toContainText("특정인의 건강 정보");
  await expect(page.getByRole("button", { name: "공개하고 요청" })).toBeDisabled();
  await page.getByRole("button", { name: "취소" }).click();
  await page.evaluate(() => (globalThis.requestReply = { sensitive: false, request: "17 × 23을 계산해 주세요." }));

  // The request the asker's model wrote. The page says where the device key lives and what that means.
  await openRequest();
  await expect(page.locator(".help-confirm")).toContainText("이 브라우저에 만든 기기 열쇠");
  await expect(page.locator(".help-points")).toContainText("웹에서는 점수를 더 모을 수 없습니다.");
  // A phone number typed into it is refused before anything is sent.
  await page.getByLabel("공개할 요청").fill("17 × 23을 계산해서 010-1234-5678 로 알려 주세요.");
  await post();
  await expect(page.locator(".inline-notice")).toContainText("전화번호 때문에 푸마시로 올릴 수 없습니다.");
  assert.equal(jobsOnRelay(), 0);
  assert.ok(!relayCalls.includes("POST /v1/jobs"));

  // The request goes out from the browser and shows on the desktop app as a card.
  await openRequest();
  await post();
  await expect(page.locator(".help-waiting")).toContainText("수락할 사람을 기다리는 중입니다.");
  await expect(card).toBeVisible({ timeout: 15000 });
  await expect(card).toContainText("17 × 23을 계산해 주세요.");
  await expect(card).not.toContainText("회의 자료");
  await card.getByRole("button", { name: "수락" }).click();
  await expect(card).toContainText("답을 보냈습니다.", { timeout: 20000 });

  // The browser opens the sealed answer, reviews it, and works the value out again in its sandbox.
  const last = page.locator(".message.assistant").last();
  await expect(last).toContainText("17 × 23 = 391", { timeout: 30000 });
  await expect(last.locator(".pumasi-person")).toHaveText("@helper-lee");
  await expect(last).toContainText("검수 통과, 다시 계산해 같은 값");
  await expect(page.locator(".message.assistant")).toHaveCount(2);

  // The helper's model saw the request as shown and nothing else.
  const seen = await app.evaluate(() => globalThis.modelCalls);
  assert.equal(seen.length, 1);
  assert.ok(seen[0].startsWith("17 × 23을 계산해 주세요.") && !seen[0].includes("회의 자료"));
  // Points moved, and the relay held the public request and never the answer.
  assert.equal((await helperState()).me.credits, before.credits + 100);
  assert.equal((await webState()).me.credits, 20000 - 100);
  assert.ok(relay.db.prepare("SELECT sealed_task, sealed_result FROM slots").all().every((r) => !JSON.stringify(r).includes("391")));
  assert.equal(jobsOnRelay(), 0);
  // The browser really did call across origins (a signed POST is always asked about first).
  assert.ok(relayCalls.includes("POST /v1/join") && relayCalls.includes("POST /v1/jobs"));

  // The device key is in this browser's IndexedDB as a key the page cannot read out.
  const key = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("pumasi-web");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction("identity").objectStore("identity").get("device");
          get.onsuccess = async () => {
            const { id, privateKey } = get.result;
            const exported = await crypto.subtle.exportKey("pkcs8", privateKey).then(() => true, () => false);
            resolve({ idBytes: atob(id.replace(/-/g, "+").replace(/_/g, "/")).length, type: privateKey.type, extractable: privateKey.extractable, exported });
          };
        };
      }),
  );
  assert.deepEqual(key, { idBytes: 32, type: "private", extractable: false, exported: false });
  // No part of it is in localStorage, where the API keys are.
  assert.ok(!(await page.evaluate(() => JSON.stringify({ ...localStorage }))).includes("privateKey"));

  // Coming back later: the same browser is the same member, with the same points.
  await page.reload();
  assert.equal((await webState()).joined, true);
  assert.equal((await webState()).me.credits, 20000 - 100);
  assert.equal(relay.db.prepare("SELECT COUNT(*) AS n FROM users WHERE id NOT LIKE 'gh:%'").get().n, 2);

  // The web version shows nothing for helping: no request cards, no helper settings.
  await expect(page.locator(".pumasi-request")).toHaveCount(0);
  await page.locator(".account:not(.pumasi-status)").click();
  await expect(page.locator(".settings-nav").getByRole("button", { name: "돕기", exact: true })).toHaveCount(0);

  assert.deepEqual(errors, []);
  console.log("Pumasi mode on the web passed: a browser asked, a desktop app answered, one relay. A sensitive question and a request with a phone number were not posted; the answer was opened, reviewed and recomputed in the browser; the device key stays unreadable in IndexedDB and survives a reload; no helper screens on the web.");
} finally {
  await browser.close().catch(() => {});
  await app.close().catch(() => {});
  server.close();
  site.close();
}
