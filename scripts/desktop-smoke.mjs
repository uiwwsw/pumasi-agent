import assert from "node:assert/strict";
import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
const profile = await mkdtemp(path.join(tmpdir(), "aurora-qa-"));
await mkdir("artifacts", { recursive: true });
const errors = [];
let app;
try {
  app = await electron.launch({
    // The checks below look for Korean labels; pin the UI language.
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
      NVIDIA_API_KEY: "",
      GROQ_API_KEY: "",
      OPENROUTER_API_KEY: "",
    },
  });
  const page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(e.message));
  const editor = page.getByRole("textbox", { name: "메시지", exact: true });
  const send = async (text) => {
    await editor.fill(text);
    await page.getByRole("button", { name: "보내기", exact: true }).click();
  };
  const settings = async (part) => {
    await page.locator(".account:not(.pumasi-status)").click();
    if (part) await page.locator(".settings-nav").getByRole("button", { name: part, exact: true }).click();
  };
  const close = () =>
    page.getByRole("button", { name: "닫기", exact: true }).click();
  // No keys: the app asks for one instead of offering a message box that cannot answer.
  await expect(page.getByRole("heading", { name: "API 키를 등록해 주세요" })).toBeVisible();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole("button", { name: "OpenRouter로 시작하기" })).toBeVisible();
  const status = await page.evaluate(() => window.auroraAI.status());
  expect(status).toMatchObject({
    openai: false,
    anthropic: false,
    gemini: false,
    ollama: false,
    compat: false,
    auto: false,
  });
  expect(Object.values(status.models).every((v) => v === false)).toBe(true);
  expect(Object.values(status.hosts).every((v) => v === false)).toBe(true);
  // A pasted value that is no provider's key shape is refused before anything is saved or sent.
  await page.getByText("또는 다른 회사 키 붙여 넣기", { exact: true }).click();
  const keyBox = page.getByLabel("API 키", { exact: true });
  await keyBox.fill("not-a-key");
  await page.getByRole("button", { name: "등록", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("어느 회사 키인지");
  await page.screenshot({ path: "artifacts/aurora-key-setup.png" });
  // Settings: keys first, models folded under Advanced with Auto as the default.
  await settings();
  // The running version is shown, and it is the one in package.json.
  await expect(page.locator(".app-version")).toHaveText(`푸마시 에이전트 ${JSON.parse(await readFile("package.json", "utf8")).version}`);
  // Settings show one part at a time, picked on the left.
  const nav = page.locator(".settings-nav");
  await expect(nav.getByRole("button")).toHaveText(["AI 키", "답하는 방식", "인터넷과 도구", "돕기", "화면", "대화 저장"]);
  await nav.getByRole("button", { name: "답하는 방식" }).click();
  await expect(nav.getByRole("button", { name: "답하는 방식" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("그대로 두면 알아서 고릅니다.", { exact: false })).toBeVisible();
  await expect(page.getByText("모델 순서", { exact: true })).toBeVisible();
  await expect(page.getByText("실제 API 사용", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: "artifacts/aurora-model-settings.png" });
  await close();
  // Mock only the IPC provider boundary. No real credentials or provider calls in QA.
  await app.evaluate(({ ipcMain }) => {
    globalThis.auroraTestCalls = [];
    ipcMain.removeHandler("aurora:ai-status");
    ipcMain.handle("aurora:ai-status", () => ({
      openai: true,
      anthropic: true,
      auto: true,
    }));
    ipcMain.removeHandler("aurora:ask");
    ipcMain.handle("aurora:ask", async (event, p) => {
      globalThis.auroraTestCalls.push(p);
      // Stream part of the answer first, the way the real handler does.
      const progress = (e) => event.sender.send("aurora:ask-progress", e);
      progress({ stage: "plan", mode: "direct", effort: "mid" });
      progress({ stage: "part", id: "answer", title: "", state: "running", model: "gpt-6.1-sol" });
      progress({ stage: "think", id: "answer", text: "모의 생각: 먼저 조건을 정리한다" });
      await new Promise((r) => setTimeout(r, 1200));
      event.sender.send("aurora:ai-delta", "모의 스트리밍 일부");
      await new Promise((r) => setTimeout(r, 1500));
      return {
        text: "모의 API 답변\n\n**굵은 글씨** 첫 줄<br>둘째 줄\n\n| 항목 | 값 |\n| --- | --- |\n| 가 | 1<br>2 |",
        mode: "direct",
        effort: "mid",
        model: p.model,
        usage: { route: { in: 0, out: 0 }, work: { in: 34, out: 45 }, check: { in: 0, out: 0 } },
      };
    });
  });
  await page.reload();
  // With a key that can answer, the chat is there.
  await expect(page.getByRole("heading", { name: "무엇을 도와드릴까요?" })).toBeVisible();
  await page.screenshot({ path: "artifacts/aurora-desktop.png" });
  // A program a model wrote runs in the window's sandboxed frame: it computes, but cannot reach
  // the network or the app, and a loop that never ends is cut off.
  const ranIn = (code) =>
    app.evaluate(
      ({ ipcMain, BrowserWindow }, program) =>
        new Promise((resolve) => {
          const id = `smoke-${Math.random()}`;
          const heard = (_event, got, result) => {
            if (got !== id) return;
            ipcMain.removeListener("aurora:code-ran", heard);
            resolve(result);
          };
          ipcMain.on("aurora:code-ran", heard);
          BrowserWindow.getAllWindows()[0].webContents.send("aurora:run-code", id, program);
        }),
      code,
    );
  expect(await ranIn("console.log('정답: ' + 123456789012345678n * 987654321098765432n)")).toEqual({
    ok: true,
    out: "정답: 121932631137021794322511812221002896",
  });
  expect(
    (await ranIn("try { await fetch('https://example.com/'); console.log('REACHED') } catch { console.log('no network') }")).out,
  ).toBe("no network");
  expect((await ranIn("console.log(typeof auroraAI, typeof localStorage, typeof document, typeof require)")).out).toBe(
    "undefined undefined undefined undefined",
  );
  expect(await ranIn("while (true) {}")).toMatchObject({ ok: false, error: "timeout" });
  expect(await page.locator("iframe").count()).toBe(0);
  // Enter sends right away: no confirmation dialog, no model to pick.
  await editor.fill("요약해 줘");
  await editor.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // While waiting: which model is thinking, for how long, and about what.
  await expect(page.locator(".ask-progress")).toContainText("생각하는 중");
  await expect(page.locator(".ask-thought")).toContainText("모의 생각");
  await page.screenshot({ path: "artifacts/aurora-thinking.png" });
  // The answer shows while it streams, before the call finishes.
  await expect(page.locator(".message.assistant")).toContainText("모의 스트리밍 일부");
  await page.screenshot({ path: "artifacts/aurora-streaming.png" });
  await expect(page.getByLabel("대화 내용")).toContainText("모의 API 답변");
  await expect(page.locator(".message.assistant")).toContainText("푸마시 하기");
  // Markdown is drawn, and <br> is a line break instead of text.
  await expect(page.locator(".message.assistant strong")).toHaveText("굵은 글씨");
  await expect(page.locator(".message.assistant td br")).toHaveCount(1);
  await expect(page.locator(".message.assistant").first()).not.toContainText("<br>");
  await expect(page.getByRole("button", { name: "답 복사", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "대화 공유", exact: true })).toBeVisible();
  await page.screenshot({ path: "artifacts/aurora-markdown.png" });
  await expect(editor).toHaveValue("");
  // Only reported numbers: nothing estimated before sending, real usage after.
  await expect(page.locator(".draft-estimate")).toHaveCount(0);
  // The tokens an answer took are on its own line; the side panel holds Pumasi and tools.
  await expect(page.locator(".message.assistant").last().locator(".message-meta")).toContainText("토큰 79");
  await page.getByRole("button", { name: "옆 패널 전환", exact: true }).click();
  await expect(page.locator(".side-tabs").getByRole("tab")).toHaveText(["푸마시", "페이지", "찾아본 곳"]);
  await expect(page.locator(".pumasi-log")).toContainText("아직 받은 도움이 없습니다.");
  // The page reader refuses an address inside this computer's network.
  await page.locator(".side-tabs").getByRole("tab", { name: "페이지" }).click();
  await page.getByLabel("페이지 주소").fill("http://192.168.0.1/");
  await page.getByRole("button", { name: "읽기", exact: true }).click();
  await expect(page.locator(".page-reader [role=alert]")).toContainText("내 컴퓨터나 내부 네트워크 주소는 읽지 않습니다.");
  await page.locator(".side-tabs").getByRole("tab", { name: "푸마시" }).click();
  await page.screenshot({ path: "artifacts/aurora-answer.png" });
  // The model is chosen in the menu under the message box.
  await page.locator(".mode-picker > button").click();
  await page.getByRole("menuitem", { name: /모델 고르기/ }).click();
  await page.getByRole("menuitemradio", { name: /GPT-6\.1 Sol/ }).click();
  await expect(page.locator(".mode-picker > button")).toContainText("GPT-6.1 Sol");
  // A text file rides along with the question: the model gets its content, the chat shows its name.
  await page.locator('input[type="file"]').setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("첨부 내용 한 줄"),
  });
  await expect(page.locator(".composer .attach-chip")).toContainText("notes.txt");
  await send("이어서 설명해 줘");
  // Wait for the streamed answer to be replaced by the finished one.
  await expect(page.locator(".message.assistant").nth(1)).toContainText("모의 API 답변");
  await expect(page.locator(".message")).toHaveCount(4);
  await expect(page.locator(".message.user .attach-chip")).toContainText("notes.txt");
  await expect(page.locator(".composer .attach-chip")).toHaveCount(0);
  let calls = await app.evaluate(() => globalThis.auroraTestCalls);
  expect(calls[1].text).toContain('<file name="notes.txt">\n첨부 내용 한 줄\n</file>');
  expect(calls.map((c) => c.model)).toEqual(["auto-free", "gpt-6.1-sol"]);
  // A failed call keeps the draft, shows the error and does not retry.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("aurora:ask");
    ipcMain.handle("aurora:ask", (_event, p) => {
      globalThis.auroraTestCalls.push(p);
      throw new Error("모의 API 오류");
    });
  });
  await send("추가 설명");
  await expect(page.getByRole("alert")).toContainText("모의 API 오류");
  await expect(editor).toHaveValue("추가 설명");
  await expect(page.locator(".message")).toHaveCount(4);
  expect(await app.evaluate(() => globalThis.auroraTestCalls.length)).toBe(3);
  await app.evaluate(({ ipcMain }) => {
    // A request the app splits in two: the first part finishes, the second keeps running until the
    // user finishes with what is done.
    let finish;
    ipcMain.removeHandler("aurora:ask-control");
    ipcMain.handle("aurora:ask-control", (_event, action) => {
      globalThis.auroraControls = [...(globalThis.auroraControls ?? []), action];
      finish?.(action);
    });
    ipcMain.removeHandler("aurora:ask");
    ipcMain.handle("aurora:ask", async (event, p) => {
      const send = (e) => event.sender.send("aurora:ask-progress", e);
      send({ stage: "plan", mode: "split", effort: "high", parts: ["문제 1", "문제 2"] });
      send({ stage: "part", id: "p1", title: "문제 1", state: "running", model: "gpt-6.1-sol", startedAt: Date.now() });
      send({ stage: "part", id: "p2", title: "문제 2", state: "running", model: "gpt-6.1-sol", startedAt: Date.now() });
      // The question that gets stopped has nothing written yet; a stop after some text keeps that text.
      if (p.text !== "멈출 질문")
        send({ stage: "part", id: "p1", title: "문제 1", state: "done", model: "gpt-6.1-sol", text: "첫 문제의 답" });
      const action = await new Promise((r) => (finish = r));
      if (action === "stop") throw new Error("stopped");
      return {
        text: "### 문제 1\n\n첫 문제의 답\n\n### 문제 2\n\n(건너뜀)",
        mode: "split",
        effort: "high",
        parts: [
          { title: "문제 1", model: "gpt-6.1-sol", failed: false, skipped: false, incomplete: false },
          { title: "문제 2", model: null, failed: false, skipped: true, incomplete: false },
        ],
        usage: { route: { in: 0, out: 0 }, work: { in: 1, out: 1 }, check: { in: 0, out: 0 } },
      };
    });
  });
  // The board says what is happening, shows the finished part at once, and can finish early.
  await send("두 문제를 풀어 줘");
  await expect(page.locator(".ask-progress")).toContainText("2개로 나눠 푸는 중 · 1개 끝남");
  await expect(page.locator(".ask-progress .mode-chip")).toHaveText("푸마시");
  await expect(page.locator(".message.assistant").last()).toContainText("첫 문제의 답");
  await page.waitForTimeout(400);
  await page.screenshot({ path: "artifacts/aurora-split.png" });
  await page.getByRole("button", { name: "지금까지로 마무리", exact: true }).click();
  await expect(page.locator(".message-meta").last()).toContainText("2개로 나눠 풂 · 1개 건너뜀");
  await expect(page.locator(".message")).toHaveCount(6);
  // Stop before anything is written ends the run, says so, and puts the question back.
  await send("멈출 질문");
  await page.getByRole("button", { name: "중지", exact: true }).click();
  await expect(editor).toHaveValue("멈출 질문");
  await expect(page.locator(".message")).toHaveCount(6);
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("aurora:ask");
    ipcMain.handle("aurora:ask", (_event, p) => ({
      text: "모의 API 답변",
      mode: "direct",
      effort: "mid",
      model: p.model,
      usage: { route: { in: 0, out: 0 }, work: { in: 1, out: 1 }, check: { in: 0, out: 0 } },
    }));
  });
  // Saving, separate conversations and search. The installed app saves on this device from the start.
  await settings("대화 저장");
  await expect(page.locator("label", { hasText: "이 기기에 대화 저장" }).locator("input")).toBeChecked();
  await close();
  await expect(page.locator(".chat-item")).toHaveCount(1);
  await page.locator(".new-chat").click();
  await expect(page.locator(".message")).toHaveCount(0);
  await send("첫 번째 코드 작업");
  await expect(page.locator(".message")).toHaveCount(2);
  await page.locator(".new-chat").click();
  await send("여행 요약 두 번째");
  await expect(page.locator(".message")).toHaveCount(2);
  await expect(page.locator(".chat-item")).toHaveCount(3);
  // The search box sits above the list and filters it as you type; ⌘K jumps to it.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByLabel("대화 검색", { exact: true })).toBeFocused();
  await page.keyboard.type("첫 번째");
  await expect(page.locator(".chat-item")).toHaveCount(1);
  await page.locator(".chat-open").first().click();
  await expect(page.getByLabel("대화 내용")).toContainText("첫 번째 코드 작업");
  await page.getByLabel("대화 검색", { exact: true }).fill("");
  await expect(page.locator(".chat-item")).toHaveCount(3);
  await page.screenshot({ path: "artifacts/aurora-chats.png" });
  // The first conversation is still whole when it is opened again.
  await page.locator(".chat-open").last().click();
  await expect(page.locator(".message")).toHaveCount(6);
  await settings("화면");
  await page.getByLabel("화면 테마").selectOption("dark");
  await close();
  await expect(page.locator(".message")).toHaveCount(6);
  await page.screenshot({ path: "artifacts/aurora-dark.png" });
  // Saved conversations survive a reload, which starts on a new conversation.
  await page.reload();
  await expect(page.locator(".chat-item")).toHaveCount(3);
  await expect(page.locator(".message")).toHaveCount(0);
  await page.locator(".chat-open").last().click();
  await expect(page.locator(".message")).toHaveCount(6);
  await page.setViewportSize({ width: 900, height: 700 });
  await page.screenshot({ path: "artifacts/aurora-compact.png" });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
  ).toBe(false);
  // Turning saving off clears the stored copy.
  await settings("대화 저장");
  await page.getByText("이 기기에 대화 저장", { exact: true }).click();
  await close();
  await page.reload();
  await expect(page.locator(".message")).toHaveCount(0);
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const p =
      BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return {
      sandbox: p.sandbox,
      nodeIntegration: p.nodeIntegration,
      contextIsolation: p.contextIsolation,
    };
  });
  expect(prefs).toEqual({
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
  });
  expect(errors).toEqual([]);
  await writeFile(
    "artifacts/smoke-result.json",
    JSON.stringify(
      {
        passed: true,
        errors,
        prefs,
        checks: [
          "key-setup-before-chat",
          "enter-sends-without-dialog",
          "answer-streams",
          "split-progress-finish-and-stop",
          "text-attachment",
          "auto-default-and-advanced-model",
          "real-usage-only",
          "API-error-retains-draft-no-retry",
          "conversation-search",
          "persistence/reload",
          "dark/compact",
          "sandbox",
        ],
      },
      null,
      2,
    ),
  );
  // With the sidebar closed on macOS, the top bar starts to the right of the window buttons.
  if (process.platform === "darwin") {
    await page.getByRole("button", { name: "사이드바 접기", exact: true }).click();
    const box = await page.getByRole("button", { name: "사이드바 열기", exact: true }).boundingBox();
    assert.ok(box && box.x >= 88, `sidebar button under the window buttons: x=${box?.x}`);
    await page.screenshot({ path: "artifacts/aurora-sidebar-closed.png" });
    await page.getByRole("button", { name: "사이드바 열기", exact: true }).click();
  }
  // A new question goes to the top of the view and its answer is written under it. A long answer
  // does not move the reader; a button brings the end back.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("aurora:ask");
    ipcMain.handle("aurora:ask", async (event, p) => {
      const progress = (e) => event.sender.send("aurora:ask-progress", e);
      progress({ stage: "plan", mode: "direct", effort: "mid" });
      progress({ stage: "part", id: "answer", title: "", state: "running", model: "gpt-6.1-sol" });
      await new Promise((r) => setTimeout(r, 300));
      progress({ stage: "think", id: "answer", text: "모의 생각: 먼저 조건을 정리한다" });
      await new Promise((r) => setTimeout(r, 1200));
      let text = "";
      for (let i = 1; i <= 60; i++) {
        const line = `긴 답의 ${i}번째 줄\n\n`;
        text += line;
        event.sender.send("aurora:ai-delta", text); // the window gets the whole text so far
        await new Promise((r) => setTimeout(r, i === 30 ? 1500 : 20));
      }
      await new Promise((r) => setTimeout(r, 1500));
      return { text, mode: "direct", effort: "mid", model: p.model, usage: { route: { in: 0, out: 0 }, work: { in: 1, out: 1 }, check: { in: 0, out: 0 } } };
    });
  });
  const gap = () =>
    page.evaluate(() => {
      const box = document.querySelector(".conversation");
      return box.scrollHeight - box.scrollTop - box.clientHeight;
    });
  const questionTop = () =>
    page.evaluate(() => {
      const box = document.querySelector(".conversation");
      const turn = document.querySelector(".last-turn");
      return Math.abs(turn.getBoundingClientRect().top - box.getBoundingClientRect().top);
    });
  const toEnd = page.getByRole("button", { name: "맨 아래로", exact: true });
  await editor.fill("길게 답해 줘");
  await editor.press("Enter");
  await expect.poll(questionTop, { message: "the new question did not go to the top" }).toBeLessThan(40);
  await expect(page.locator(".conversation")).toContainText("60번째 줄", { timeout: 15000 });
  assert.ok((await questionTop()) < 40, `the long answer moved the reader: ${await questionTop()}px`);
  assert.ok((await gap()) > 200, "the long answer pulled the reader to the bottom");
  await expect(toEnd).toBeVisible();
  await toEnd.click();
  // The button goes away within 160px of the end; the answer may still grow a little after the jump.
  await expect.poll(gap, { message: "the button did not bring the end back" }).toBeLessThan(160);
  await expect(toEnd).toHaveCount(0);
  // The mock holds the finished answer back for 1.5 s; send again only after it has landed.
  await page.waitForTimeout(2500);
  await editor.fill("한 번 더");
  await editor.press("Enter");
  await expect(page.locator(".conversation")).toContainText("한 번 더");
  await expect.poll(questionTop, { message: "a new message did not go to the top" }).toBeLessThan(40);
  // What the model is thinking appears right under the question, inside the view.
  await expect(page.locator(".ask-thought")).toBeInViewport();
  // The work log: each step that happened is listed with its time while the answer is on its way,
  // and stays with the answer afterwards, folded into one line.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler("aurora:ask");
    ipcMain.handle("aurora:ask", async (event, p) => {
      const progress = (e) => event.sender.send("aurora:ask-progress", e);
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const part = (state, extra = {}) => progress({ stage: "part", id: "answer", title: "", state, model: "gpt-6.1-sol", ...extra });
      progress({ stage: "plan", mode: "direct", effort: "mid" });
      part("running");
      await wait(1100);
      part("searching", { query: "Node.js latest LTS" });
      await wait(1100);
      part("running");
      await wait(1100);
      part("computing");
      await wait(2600);
      return {
        text: "최신 LTS는 26입니다 [1].",
        mode: "direct",
        effort: "mid",
        model: p.model,
        computed: true,
        searched: { query: "Node.js latest LTS", sources: [] },
        usage: { route: { in: 0, out: 0 }, work: { in: 1, out: 1 }, check: { in: 0, out: 0 } },
      };
    });
  });
  // The request before this one has to finish first.
  await expect(page.locator(".ask-progress")).toHaveCount(0, { timeout: 15000 });
  await editor.fill("Node.js 최신 LTS가 뭐야?");
  await editor.press("Enter");
  const log = page.locator(".ask-progress .work-log li");
  await expect(log).toHaveCount(3, { timeout: 10000 });
  await expect(log.nth(0)).toContainText("GPT-6.1 Sol에게 물음");
  await expect(log.nth(1)).toContainText("인터넷에서 찾음");
  await expect(log.nth(1)).toContainText("“Node.js latest LTS”");
  await expect(log.nth(2)).toContainText("찾은 내용으로 GPT-6.1 Sol에게 다시 물음");
  await expect(page.locator(".ask-headline")).toContainText("프로그램을 실행하는 중");
  await page.screenshot({ path: "artifacts/aurora-worklog-live.png" });
  // Afterwards: one line with the answer, and the steps on a click.
  const kept = page.locator(".message.assistant").last().locator("details.trail");
  await expect(kept).toBeVisible({ timeout: 10000 });
  await expect(kept.locator("li").first()).toBeHidden();
  await kept.locator("summary").click();
  await expect(kept.locator("li")).toHaveCount(4);
  await expect(kept.locator("li").nth(1)).toContainText("인터넷에서 찾음 “Node.js latest LTS”");
  await expect(kept.locator("li").nth(3)).toContainText("프로그램을 실행함");
  await page.screenshot({ path: "artifacts/aurora-worklog-kept.png" });
  console.log(
    "Desktop checks passed: send without a dialog, Auto by default, real usage only, errors keep the draft, separate conversations, storage, layout, the question at the top and the work log.",
  );
} finally {
  await app?.close();
  console.log(`QA profile retained: ${profile}`);
}
