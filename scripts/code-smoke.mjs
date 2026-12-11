// Code mode in the real window, with a scripted model: conversations survive leaving the tab and
// reloading, a request keeps waiting for its answer while the user is elsewhere, each folder has
// its own conversations, and an approved command runs.
import assert from "node:assert/strict";
import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";

const profile = await mkdtemp(path.join(tmpdir(), "aurora-qa-"));
const shop = path.join(await mkdtemp(path.join(tmpdir(), "code-qa-")), "shop");
const blog = path.join(await mkdtemp(path.join(tmpdir(), "code-qa-")), "blog");
await mkdir(path.join(shop, "src"), { recursive: true });
await mkdir(blog, { recursive: true });
await writeFile(path.join(shop, "src/a.js"), "let a = 1;\n");
await writeFile(path.join(blog, "post.md"), "# hello\n");
const errors = [];
let app;
try {
  app = await electron.launch({
    args: [".", "--lang=ko"],
    env: {
      ...process.env,
      AURORA_QA_DATA: profile,
      // "Open folder" takes these in turn instead of showing the system dialog.
      AURORA_QA_FOLDER: [shop, blog].join(path.delimiter),
      AURORA_DISABLE_ENV_FILE: "1",
      AURORA_OLLAMA: "0",
      OPENAI_API_KEY: "",
      ANTHROPIC_API_KEY: "",
      AURORA_OPENAI_COMPAT_URL: "",
      AURORA_OPENAI_COMPAT_KEY: "",
      GEMINI_API_KEY: "",
      GROQ_API_KEY: "",
      OPENROUTER_API_KEY: "",
      NVIDIA_API_KEY: "qa-key-not-real",
    },
  });
  // The model is scripted at the network edge: no provider is called.
  const script = (replies) =>
    app.evaluate((_e, list) => {
      globalThis.qaReplies = list;
      if (globalThis.qaFetch) return;
      globalThis.qaFetch = globalThis.fetch;
      globalThis.fetch = (url, init) => {
        if (!String(url).startsWith("https://integrate.api.nvidia.com")) return globalThis.qaFetch(url, init);
        const content = globalThis.qaReplies.shift() ?? "끝났습니다.";
        const data = { choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 5 } };
        return Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => data });
      };
    }, replies);
  const page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(e.message));
  const tab = (name) => page.getByRole("tab", { name, exact: true }).click();
  const box = page.getByLabel("요청", { exact: true });
  const send = async (text) => {
    await box.fill(text);
    await page.getByRole("button", { name: "보내기", exact: true }).click();
  };
  const talk = page.locator(".code-items");
  const side = page.locator(".code-chat-list");

  // A folder opened for the first time asks once how file changes are saved.
  const askBeforeSaving = async (name) => {
    await expect(page.getByRole("heading", { name: `${name}의 파일을 고칠 때 어떻게 할까요?` })).toBeVisible();
    await page.getByRole("button", { name: /고칠 때마다 묻기/ }).click();
  };

  await tab("코드");
  await page.getByRole("button", { name: "폴더 열기" }).first().click();
  await askBeforeSaving("shop");
  await expect(page.getByRole("heading", { name: "shop에서 무엇을 할까요?" })).toBeVisible();

  // A request: the model reads (with a sloppy action line, as free models write them), then changes a file.
  await script(["먼저 봅니다.\n<<<READ src/a.js", "<<<FILE src/a.js\nlet a = 2;\n>>>FILE", "**a**를 2로 바꿨습니다."]);
  await send("a를 2로 바꿔 줘");
  await expect(talk.getByRole("button", { name: "저장", exact: true })).toBeVisible();
  // Progress reads like the chat work log: timed lines, and the step under way as the last line.
  await expect(talk.locator(".work-log li time").first()).toHaveText(/^\d+:\d\d$/);
  await expect(talk.locator(".ask-headline")).toContainText("저장할지 답을 기다리는 중");
  await page.screenshot({ path: "artifacts/aurora-code-working.png" });
  // Leaving the tab while the change waits for an answer loses nothing.
  await tab("채팅");
  await expect(page.locator(".code-items")).toHaveCount(0);
  await tab("코드");
  await expect(talk).toContainText("a를 2로 바꿔 줘");
  await expect(talk).toContainText("src/a.js 읽음");
  await talk.getByRole("button", { name: "저장", exact: true }).click();
  await expect(talk).toContainText("저장했습니다");
  // The summary is shown as formatted text, not raw marks.
  await expect(talk.locator(".code-say strong", { hasText: "a" })).toBeVisible();
  await expect(talk).toContainText("3단계");
  assert.equal(await readFile(path.join(shop, "src/a.js"), "utf8"), "let a = 2;\n");
  await expect(side.locator(".chat-item")).toHaveCount(1);

  // A second conversation in the same folder; an approved command runs there.
  await page.getByRole("button", { name: "새 대화", exact: true }).click();
  await expect(page.getByRole("heading", { name: "shop에서 무엇을 할까요?" })).toBeVisible();
  await script(["<<<RUN echo code-smoke-ran>>>", "돌려 봤습니다."]);
  await send("명령을 하나 돌려 줘");
  await talk.getByRole("button", { name: "실행", exact: true }).click();
  await expect(talk).toContainText("code-smoke-ran");
  await expect(talk).toContainText("종료 코드 0");
  await expect(talk).toContainText("2단계");
  await expect(side.locator(".chat-item")).toHaveCount(2);
  // Back to the first one: its transcript is whole, and an action number from the second
  // request did not touch its cards.
  await side.getByRole("button", { name: "a를 2로 바꿔 줘", exact: true }).click();
  await expect(talk).toContainText("저장했습니다");
  await expect(talk).not.toContainText("code-smoke-ran");

  // Another folder gets its own list; picking an old conversation opens its folder again.
  await page.locator(".folder-chip").click();
  await askBeforeSaving("blog");
  await expect(page.getByRole("heading", { name: "blog에서 무엇을 할까요?" })).toBeVisible();
  await script(["글이 하나 있습니다."]);
  await send("무슨 글이 있어?");
  await expect(talk).toContainText("글이 하나 있습니다.");
  await expect(talk).toContainText("1단계");
  await expect(side.getByRole("region", { name: "blog" }).locator(".chat-item")).toHaveCount(1);
  await expect(side.getByRole("region", { name: "shop" }).locator(".chat-item")).toHaveCount(2);
  await side.getByRole("button", { name: "명령을 하나 돌려 줘", exact: true }).click();
  await expect(page.locator(".folder-chip")).toContainText("shop");
  await expect(talk).toContainText("code-smoke-ran");

  // Closing and opening the window brings the conversations and the folder back.
  await page.waitForTimeout(500); // the save is written a moment after the last change
  await page.reload();
  await expect(page.locator(".folder-chip")).toContainText("shop");
  await expect(talk).toContainText("code-smoke-ran");
  await expect(side.locator(".chat-item")).toHaveCount(3);
  await side.getByRole("button", { name: "a를 2로 바꿔 줘", exact: true }).click();
  await expect(talk).toContainText("저장했습니다");
  // A change from before the restart can be read but no longer undone from here.
  await expect(talk.getByRole("button", { name: "되돌리기" })).toHaveCount(0);

  // A conversation can be taken off the list.
  await page.screenshot({ path: "artifacts/aurora-code-conversations.png" });
  await page.getByRole("button", { name: "대화 지우기: 무슨 글이 있어?" }).click();
  await expect(side.locator(".chat-item")).toHaveCount(2);
  assert.deepEqual(errors, []);
  console.log("Code mode checks passed: tab switch, approvals, conversations per folder, commands, reload.");
} finally {
  await app?.close();
}
