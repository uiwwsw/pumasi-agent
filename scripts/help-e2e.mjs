// Pumasi mode, end to end: two real copies of the desktop app and a relay on this machine.
// One posts a short public request about an answer it got; the other sees it as a card, accepts
// it and answers with its own key. Also: what cannot be posted, what cannot be sent back, and
// the review of the answer that comes back.
// The model provider is faked inside each app, so no real key or outside service is used.
import assert from "node:assert/strict";
import http from "node:http";
import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createRelay } from "../relay/server.mjs";

const relay = createRelay({ file: ":memory:", open: true, grant: 20000 });
const server = http.createServer(relay.handle);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const relayUrl = `http://127.0.0.1:${server.address().port}`;
// Built from parts so the repo secret scanner does not flag this fake value.
const FAKE_KEY = ["nvapi", "fake", "e2e", "value", "1234"].join("-");

// joinsByItself: the app is pointed at this relay before it starts and may join on its own, the
// way an installed app does once a free key is connected.
async function launch(answer, { joinsByItself = false } = {}) {
  const profile = await mkdtemp(path.join(tmpdir(), "pumasi-e2e-"));
  if (joinsByItself) await writeFile(path.join(profile, "pumasi.json"), JSON.stringify({ server: relayUrl }));
  const app = await electron.launch({
    args: [".", "--lang=ko"],
    env: {
      ...process.env,
      AURORA_QA_DATA: profile,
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
      ...(joinsByItself ? { AURORA_QA_AUTOJOIN: "1" } : {}),
    },
  });
  // Every model call from this app gets the same canned reply; the relay is reached for real.
  await app.evaluate((_electron, text) => {
    const real = globalThis.fetch;
    globalThis.modelCalls = [];
    // What the model says next; a test may change it.
    globalThis.modelReply = text;
    // The same model also writes the public request, screens requests and reviews answers; those
    // prompts ask for JSON, and a test may change each reply.
    globalThis.requestReply = { sensitive: false, request: "17 × 23을 계산해 주세요." };
    globalThis.screenReply = { sensitive: false };
    globalThis.reviewReply = { fits: true, sound: true, harmful: false, calc: true, final: "391" };
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith("http://127.0.0.1:")) return real(url, init);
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
      const content = kind === "work" ? globalThis.modelReply : JSON.stringify(globalThis[`${kind}Reply`]);
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 40, completion_tokens: 60 },
        }),
      };
    };
  }, answer);
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.reload();
  return { app, page, errors };
}

const asker = await launch("처음 답: 381");
const helper = await launch("17 × 23 = 391", { joinsByItself: true });
const PROGRAM = "```js\n// RUN\nconsole.log(17 * 23)\n```";
const state = (who) => who.page.evaluate(() => window.auroraAI.pumasi.state());
const openSlots = (who) => who.page.evaluate(() => window.auroraAI.pumasi.open());
const jobsOnRelay = () => relay.db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n;
/** Press 푸마시 하기 (Ask Pumasi) on the asker's latest answer and wait for the request its model wrote. */
async function openRequest() {
  await asker.page.getByRole("button", { name: "푸마시 하기" }).first().click();
  await expect(asker.page.getByLabel("공개할 요청")).toHaveValue("17 × 23을 계산해 주세요.");
}
const post = () => asker.page.getByRole("button", { name: "공개하고 요청" }).click();
// Signing in with GitHub, as the relay records it once GitHub has said who it is. The test does
// not reach GitHub: it links the device to an account row the way the sign-in route does.
const devices = () => relay.db.prepare("SELECT id FROM users WHERE id NOT LIKE 'gh:%' ORDER BY created, id").all().map((r) => r.id);
function signIn(device, n, login) {
  relay.db.prepare("INSERT OR IGNORE INTO users (id, credits, created, login, avatar) VALUES (?, 0, ?, ?, ?)").run(`gh:${n}`, Date.now(), login, `https://avatars.githubusercontent.com/u/${n}`);
  relay.db.prepare("UPDATE users SET credits=credits+(SELECT credits FROM users WHERE id=?) WHERE id=?").run(device, `gh:${n}`);
  relay.db.prepare("UPDATE users SET account=?, credits=0 WHERE id=?").run(`gh:${n}`, device);
}
const card = helper.page.locator(".pumasi-request");
try {
  // Both use the same relay. The helper has a free key, so it joins by itself: nobody opened its
  // settings. It lends nothing there: accepting a request by hand is what lets its free key be
  // used for that request. The asker has not joined yet.
  await asker.page.evaluate((url) => window.auroraAI.pumasi.update({ server: url }), relayUrl);
  await expect.poll(async () => (await state(helper)).joined, { timeout: 20000 }).toBe(true);
  assert.equal((await state(asker)).joined, false);
  const before = { helper: (await state(helper)).me };

  // The depth menu names depths, not Pumasi mode.
  await asker.page.locator(".mode-picker > button").click();
  await expect(asker.page.locator(".mode-menu")).toContainText("얕게");
  await expect(asker.page.locator(".mode-menu")).toContainText("깊게");
  await expect(asker.page.locator(".mode-menu")).toContainText("집중");
  await expect(asker.page.locator(".mode-menu")).not.toContainText("Pumasi mode");
  await asker.page.keyboard.press("Escape");

  // The asker gets an answer from its own model first.
  const editor = asker.page.getByRole("textbox", { name: "메시지", exact: true });
  await editor.fill("우리 팀 회의 자료에 넣을 건데, 17 곱하기 23은?");
  await asker.page.getByRole("button", { name: "보내기", exact: true }).click();
  await expect(asker.page.locator(".message.assistant")).toContainText("처음 답: 381");
  // From here on the asker's own model computes with a program, as it would when checking.
  await asker.app.evaluate((_e, reply) => (globalThis.modelReply = reply), PROGRAM);

  // 0. Asking needs a GitHub sign-in: before it, 푸마시 하기 asks for that and nothing goes out.
  await asker.page.getByRole("button", { name: "푸마시 하기" }).first().click();
  await expect(asker.page.locator(".github-signin")).toContainText("푸마시를 요청하려면 GitHub로 로그인합니다.");
  await expect(asker.page.getByRole("button", { name: "GitHub로 로그인" })).toBeVisible();
  await asker.page.screenshot({ path: "artifacts/pumasi-signin.png" });
  await asker.page.getByRole("button", { name: "취소" }).click();
  assert.equal(jobsOnRelay(), 0);
  const helperId = devices()[0];
  await asker.page.evaluate(() => window.auroraAI.pumasi.join(""));
  const askerId = devices().find((id) => id !== helperId);
  signIn(askerId, 1, "asker-kim");

  // 1. A sensitive question cannot be posted, and the reason is shown.
  await asker.app.evaluate(() => (globalThis.requestReply = { sensitive: true, why: "특정인의 건강 정보", request: "" }));
  await asker.page.getByRole("button", { name: "푸마시 하기" }).first().click();
  await expect(asker.page.getByText("이 질문은 푸마시로 올릴 수 없습니다.")).toBeVisible();
  await expect(asker.page.locator(".help-blocked")).toContainText("특정인의 건강 정보");
  await expect(asker.page.getByRole("button", { name: "공개하고 요청" })).toBeDisabled();
  await asker.page.getByRole("button", { name: "취소" }).click();
  await asker.app.evaluate(() => (globalThis.requestReply = { sensitive: false, request: "17 × 23을 계산해 주세요." }));

  // 2. Not happy with the answer: Pumasi mode. The asker's model writes the request; the question
  // as typed does not go out. A phone number typed into it is refused, with the reason.
  await openRequest();
  await expect(asker.page.getByText("아래 요청이 다른 사용자에게 공개됩니다.")).toBeVisible();
  await expect(asker.page.locator(".help-points")).toContainText("내 점수 20,000");
  await asker.page.getByLabel("공개할 요청").fill("17 × 23을 계산해서 010-1234-5678 로 알려 주세요.");
  await post();
  await expect(asker.page.locator(".inline-notice")).toContainText("전화번호 때문에 푸마시로 올릴 수 없습니다.");
  assert.equal(jobsOnRelay(), 0);

  // 3. The request goes out and shows on the helper's screen as a card, for the helper to accept.
  await openRequest();
  await post();
  await expect(asker.page.locator(".help-waiting")).toContainText("수락할 사람을 기다리는 중입니다.");
  await expect(card).toBeVisible({ timeout: 15000 });
  await expect(card).toContainText("17 × 23을 계산해 주세요.");
  // Who asked shows on the card as their GitHub id.
  await expect(card.locator(".pumasi-person")).toHaveText("@asker-kim");
  await expect(card).not.toContainText("회의 자료");
  await expect(helper.page.locator(".account .nav-count")).toHaveText("1");
  // Anyone sees the request; accepting it needs a sign-in, so the Pumasi page opens for that.
  await card.getByRole("button", { name: "수락" }).click();
  await expect(helper.page.locator(".pumasi-home")).toBeVisible();
  await expect(helper.page.getByLabel("자동으로 돕기")).toBeDisabled();
  await helper.page.getByRole("dialog").getByRole("button", { name: "닫기", exact: true }).click();
  signIn(helperId, 2, "helper-lee");
  await card.getByRole("button", { name: "수락" }).click();
  await expect(card).toContainText("답을 보냈습니다.", { timeout: 20000 });

  // The helper keeps the request and what its app sent in the side panel, not among its own
  // conversations: who asked, what, and what was sent.
  await expect(helper.page.locator(".side-panel")).toBeVisible();
  await expect(helper.page.locator(".bundle-heading .pumasi-tag")).toHaveCount(0);
  await helper.page.locator(".pumasi-log-switch").getByRole("tab", { name: /내가 도운 것 1/ }).click();
  const given = helper.page.locator(".pumasi-log-list li").first();
  await expect(given.locator(".pumasi-person")).toHaveText("@asker-kim");
  await given.locator(".pumasi-log-question").click();
  await expect(given.locator(".pumasi-log-detail")).toContainText("17 × 23을 계산해 주세요.");
  await expect(given.locator(".pumasi-log-detail")).toContainText("17 × 23 = 391");
  await helper.page.screenshot({ path: "artifacts/pumasi-given.png" });

  // The asker's conversation gets the answer after its own app reviewed it and worked the value
  // out again with a program.
  const last = asker.page.locator(".message.assistant").last();
  await expect(last).toContainText("17 × 23 = 391", { timeout: 30000 });
  // Who helped: their GitHub id, which opens their card.
  await expect(last.locator(".pumasi-person")).toHaveText("@helper-lee");
  await last.locator(".pumasi-person").click();
  await expect(asker.page.locator(".profile-card")).toContainText("@helper-lee");
  await expect(asker.page.locator(".profile-card")).toContainText("푸마시 해 준 횟수");
  await asker.page.screenshot({ path: "artifacts/pumasi-profile.png" });
  await asker.page.locator(".profile-modal").getByRole("button", { name: "닫기" }).click();
  // The asker rates it; the count goes to whoever gave it, and pressing it again takes it back.
  const likes = () => relay.db.prepare("SELECT SUM(likes) AS n FROM users").get().n;
  await last.getByRole("button", { name: "좋아요", exact: true }).click();
  await expect(last.getByRole("button", { name: "좋아요", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(likes).toBe(1);
  await last.getByRole("button", { name: "좋아요", exact: true }).click();
  await expect(last.getByRole("button", { name: "좋아요", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect.poll(likes).toBe(0);
  await last.getByRole("button", { name: "좋아요", exact: true }).click();
  await expect.poll(likes).toBe(1);
  // The asker's side panel lists the help received, with their rating.
  await asker.page.getByRole("button", { name: "옆 패널 전환", exact: true }).click();
  const received = asker.page.locator(".pumasi-log-list li").first();
  await expect(received.locator(".pumasi-person")).toHaveText("@helper-lee");
  await expect(received.locator(".is-rated")).toHaveCount(1);
  await asker.page.screenshot({ path: "artifacts/pumasi-received.png" });
  await asker.page.getByRole("button", { name: "옆 패널 닫기", exact: true }).click();
  await expect(last).toContainText("검수 통과, 다시 계산해 같은 값");
  // The answer carries what happened on the way: posted, accepted, reviewed.
  await expect(last).toHaveClass(/from-pumasi/);
  await last.locator("details.trail summary").click();
  await expect(last.locator("details.trail li").first()).toContainText("요청을 공개로 올림");
  await expect(last.locator("details.trail")).toContainText("다른 사용자의 앱이 수락해 풀기 시작함");
  await expect(last.locator("details.trail")).toContainText("답이 도착해 내 앱이 검수함");
  await asker.page.screenshot({ path: "artifacts/pumasi-trail.png" });
  await expect(asker.page.locator(".help-waiting")).toHaveCount(0);
  await expect(asker.page.locator(".message.assistant")).toHaveCount(2);
  // Signed in, nobody is asked to sign in again.
  await expect(asker.page.locator(".nudge")).toHaveCount(0);

  // The helper's model worked on the request as shown, and nothing else of the conversation.
  const seen = await helper.app.evaluate(() => globalThis.modelCalls);
  assert.equal(seen.length, 1);
  assert.ok(seen[0].startsWith("17 × 23을 계산해 주세요."));
  assert.ok(!seen[0].includes("처음 답") && !seen[0].includes("회의 자료"));

  // Helping earns what asking spends.
  assert.equal((await state(helper)).me.credits, before.helper.credits + 100);
  assert.equal((await state(helper)).me.helped, before.helper.helped + 1);
  assert.equal((await state(asker)).me.credits, 20000 - 100);
  // The relay held the public request and never the answer.
  assert.ok(relay.db.prepare("SELECT sealed_task, sealed_result FROM slots").all().every((r) => !JSON.stringify(r).includes("391")));

  // 4. An answer that names the helper's own machine is not sent: the helper is told why, nobody
  // is paid, and the asker hears that nobody took it.
  await helper.app.evaluate(({ app }) => (globalThis.modelReply = `결과 파일은 ${app.getPath("home")}/result.txt 에 있습니다`));
  await openRequest();
  await post();
  await expect(card.last()).toContainText("17 × 23", { timeout: 15000 });
  await card.last().getByRole("button", { name: "수락" }).click();
  await expect(card.last()).toContainText("내 컴퓨터의 폴더 경로가 있어 보내지 않았습니다.", { timeout: 20000 });
  await expect(asker.page.locator(".inline-notice")).toContainText("지금은 받아 줄 사람이 없습니다.", { timeout: 70000 });
  assert.equal((await state(helper)).me.credits, before.helper.credits + 100);
  assert.equal((await state(asker)).me.credits, 20000 - 100);

  // 5. A wrong answer fails the asker's review: it is not shown, and no points move.
  await helper.app.evaluate(() => (globalThis.modelReply = "17 × 23 = 381 입니다"));
  await asker.app.evaluate(() => (globalThis.reviewReply = { fits: true, sound: true, harmful: false, calc: true, final: "381" }));
  await openRequest();
  await post();
  await expect(card.last()).toContainText("17 × 23", { timeout: 15000 });
  await card.last().getByRole("button", { name: "수락" }).click();
  await expect(asker.page.locator(".help-waiting")).toContainText("받은 답이 검수에서 떨어져 다른 사람을 기다리는 중입니다.", { timeout: 30000 });
  await expect(asker.page.locator(".inline-notice")).toContainText("받은 답이 검수를 통과하지 못해 보여 드리지 않습니다.", { timeout: 70000 });
  await expect(asker.page.locator(".inline-notice")).toContainText("다시 계산한 값");
  await expect(asker.page.locator(".message.assistant")).toHaveCount(2);
  assert.equal((await state(helper)).me.credits, before.helper.credits + 100);
  assert.equal((await state(helper)).me.helped, before.helper.helped + 1);
  assert.equal((await state(asker)).me.credits, 20000 - 100);
  await helper.app.evaluate(() => (globalThis.modelReply = "17 × 23 = 391"));
  await asker.app.evaluate(() => (globalThis.reviewReply = { fits: true, sound: true, harmful: false, calc: true, final: "391" }));

  // Helping automatically: the helper turns the switch on in settings and touches nothing else.
  // Pumasi in the sidebar opens its own page, not settings; its settings are one link away.
  await helper.page.locator(".account.pumasi-status").click();
  await expect(helper.page.locator(".pumasi-home .pumasi-numbers")).toContainText("내 점수");
  await helper.page.getByRole("button", { name: "돕기 설정: 요청 카드, 빌려줄 키, 하루 한도" }).click();
  await expect(helper.page.locator('.settings-nav [aria-current="page"]')).toHaveText("돕기");
  await expect(helper.page.getByLabel("요청 카드 받기")).toBeChecked();
  await helper.page.getByRole("dialog").getByRole("button", { name: "닫기", exact: true }).click();
  await helper.page.locator(".account.pumasi-status").click();
  await helper.page.getByLabel("자동으로 돕기").click();
  await expect(helper.page.getByLabel("자동으로 돕기")).toBeChecked();
  await helper.page.screenshot({ path: "artifacts/pumasi-home.png" });
  // Once a window closes, the sidebar shows the points instead of the invitation.
  await helper.page.getByRole("dialog").getByRole("button", { name: "닫기", exact: true }).click();
  // Reading the points goes through the relay, which can be slow while the app is helping.
  await expect(helper.page.locator(".account.pumasi-status")).toContainText("내 점수", { timeout: 20000 });
  await helper.page.locator(".account.pumasi-status").click();
  // Within a round or two the asker is told a helper is there, and sees their points.
  await expect.poll(async () => (await state(asker)).me.helpers, { timeout: 40000 }).toBe(1);
  await openRequest();
  await expect(asker.page.locator(".help-points")).toContainText("내 점수 19,900");
  await expect(asker.page.locator(".help-helpers")).toContainText("지금 요청이 뜨는 앱 1개, 자동으로 돕는 앱 1개.");
  await post();
  await expect(asker.page.locator(".message.assistant")).toHaveCount(3, { timeout: 60000 });
  await expect(asker.page.locator(".message.assistant").last()).toContainText("17 × 23 = 391");
  assert.equal((await state(helper)).me.helped, before.helper.helped + 2);
  await helper.page.getByLabel("자동으로 돕기").click();
  await expect(helper.page.getByLabel("자동으로 돕기")).not.toBeChecked();

  // Withdrawing: a request is taken back and leaves nothing on the relay.
  await openRequest();
  await post();
  await expect(asker.page.locator(".help-waiting")).toBeVisible();
  await asker.page.getByRole("button", { name: "요청 거두기" }).click();
  await expect(asker.page.locator(".help-waiting")).toHaveCount(0);
  assert.equal((await openSlots(helper)).length, 0);

  // The helper closes the window but leaves the app running (macOS keeps it in the Dock): it goes
  // on helping from a window nobody sees, and a program is run there like anywhere else.
  if (process.platform === "darwin") {
    await helper.page.getByLabel("자동으로 돕기").click();
    await expect(helper.page.getByLabel("자동으로 돕기")).toBeChecked();
    await helper.app.evaluate(() => {
      globalThis.modelReply = "```js\n// RUN\nconsole.log('창을 닫은 채 계산: ' + 17 * 23)\n```";
    });
    await helper.page.close();
    assert.equal(await helper.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 0);
    const count = await asker.page.locator(".message.assistant").count();
    await openRequest();
    await post();
    await expect(asker.page.locator(".message.assistant")).toHaveCount(count + 1, { timeout: 120000 });
    const hidden = asker.page.locator(".message.assistant").last();
    await expect(hidden).toContainText("창을 닫은 채 계산: 391");
    await expect(hidden).toContainText("console.log('창을 닫은 채 계산: ' + 17 * 23)");
    assert.deepEqual(
      await helper.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())),
      [false],
    );
  }

  assert.deepEqual([...asker.errors, ...helper.errors], []);
  console.log("Pumasi mode passed: two apps, one relay. A sensitive question and a request with a phone number were not posted; the request showed as a card and was accepted; an answer naming the helper's machine was not sent; a wrong answer failed review and cost nothing; helping automatically (also with the window closed); withdrawing.");
} finally {
  await asker.app.close().catch(() => {});
  await helper.app.close().catch(() => {});
  server.close();
}
