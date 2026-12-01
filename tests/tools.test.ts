import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const toolbox = require("../electron/tools.cjs");
const { readPage } = require("../electron/search.cjs");
const { run } = require("../electron/smart.cjs");
const { createStatsStore } = require("../electron/worker-stats.cjs");

test("a reply that is one tool line is a request; anything else is an answer", () => {
  const tools = toolbox.forUser();
  assert.deepEqual(toolbox.forUser({ web: false }), []);
  assert.equal(toolbox.request("// SEARCH: node lts", tools)?.tool.name, "search");
  assert.equal(toolbox.request("`// open: https://example.com/a`", tools)?.arg, "https://example.com/a");
  assert.equal(toolbox.request("// DELETE: everything", tools), null);
  assert.equal(toolbox.request("서울입니다.\n// SEARCH: x", tools), null);
  // Each tool is offered in one line, and the offer says to reply with that line only.
  const offer = toolbox.offer(tools, new Date("2026-12-01T03:00:00Z"));
  assert.match(offer, /^Today is 2026-12-01\./);
  assert.match(offer, /reply with ONLY that one line/);
  assert.match(offer, /\/\/ SEARCH: <search words>/);
  assert.match(offer, /\/\/ OPEN: <web address>/);
});

test("reading runs by itself; anything that touches the computer or sends needs a yes", async () => {
  const read = { name: "r", level: "read" };
  const local = { name: "save", level: "local" };
  const send = { name: "mail", level: "send" };
  assert.equal(await toolbox.permitted(read, "x", {}), true);
  // Nobody to ask: it does not run.
  assert.equal(await toolbox.permitted(local, "x", {}), false);
  assert.equal(await toolbox.permitted(send, "x", {}), false);
  const asked: any[] = [];
  const yes = { approve: async (a: any) => (asked.push(a), true) };
  assert.equal(await toolbox.permitted(local, "notes.txt", yes), true);
  assert.deepEqual(asked, [{ tool: "save", level: "local", arg: "notes.txt" }]);
  assert.equal(await toolbox.permitted(send, "x", { approve: async () => false }), false);
  // A truthy answer that is not a plain yes is not a yes.
  assert.equal(await toolbox.permitted(send, "x", { approve: async () => "ok" }), false);
});

test("a named page is read once it is a public address; local ones are refused", async () => {
  const page = (body: string, url: string, type = "text/html") => ({ ok: true, status: 200, url, headers: { get: () => type }, text: async () => body });
  const got = await readPage("example.com/post).", {
    fetchImpl: async (url: string) => page("<html><head><title>글 &amp; 제목</title></head><body><nav>메뉴</nav><p>본문입니다</p></body></html>", url),
  });
  assert.deepEqual(got, { url: "https://example.com/post", title: "글 & 제목", text: "본문입니다" });
  await assert.rejects(readPage("http://192.168.0.1/admin", { fetchImpl: async () => page("x", "") }), /not a public page/);
  await assert.rejects(readPage("https://example.com/a", { fetchImpl: async () => page("<p>x</p>", "http://localhost/secret") }), /not a public page/);
  await assert.rejects(readPage("https://example.com/a.pdf", { fetchImpl: async (u: string) => page("%PDF", u, "application/pdf") }), /not a text page/);
});

const env = { NVIDIA_API_KEY: "k", AURORA_OLLAMA: "0" };
const reply = (text: string) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
});

test("a model that asks to open a page gets the page and answers from it", async () => {
  const users: string[] = [];
  const fetchImpl = async (_url: string, init: any) => {
    const user = String(JSON.parse(init.body).messages?.at(-1)?.content ?? "");
    users.push(user);
    return reply(user.includes("The app opened") ? "이 글은 26 버전을 다룹니다 [1]." : "// OPEN: https://example.com/post");
  };
  const events: any[] = [];
  const open = { ...toolbox.OPEN, run: async (arg: string) => ({ arg, reference: `[1] 글\n${arg}\n26 버전 이야기`, sources: [{ title: "글", url: arg }] }) };
  const r = await run(
    { text: "https://example.com/post 이 글 요약해 줘", context: [], model: "auto-free" },
    { env, fetchImpl, stats: createStatsStore(), sleep: async () => {}, tools: [toolbox.SEARCH, open], onProgress: (e: any) => events.push(e) },
  );
  assert.equal(users.length, 2);
  assert.match(users[1], /The app opened https:\/\/example\.com\/post\./);
  assert.match(users[1], /26 버전 이야기/);
  assert.doesNotMatch(users[1], /<web address>/);
  assert.equal(r.text, "이 글은 26 버전을 다룹니다 [1].\n\n찾아본 곳:\n\n1. [글](https://example.com/post)");
  assert.deepEqual(r.opened, { url: "https://example.com/post", sources: [{ title: "글", url: "https://example.com/post" }] });
  assert.equal(r.searched, undefined);
  assert.ok(events.some((e) => e.state === "reading" && e.query === "https://example.com/post"));
});

test("a tool that needs a yes is not run for a model when nobody can be asked", async () => {
  let ran = 0;
  const save = { name: "save", marker: "SAVE", level: "local", state: "reading", hint: "`// SAVE: <name>`", found: () => "", failed: "Nothing was saved.", run: async () => (ran++, { arg: "x", reference: "", sources: [] }) };
  const fetchImpl = async (_url: string, init: any) => {
    const user = String(JSON.parse(init.body).messages?.at(-1)?.content ?? "");
    return reply(user.includes("Nothing was saved.") ? "저장하지 못했습니다." : "// SAVE: notes.txt");
  };
  const r = await run(
    { text: "메모로 저장해 줘", context: [], model: "auto-free" },
    { env, fetchImpl, stats: createStatsStore(), sleep: async () => {}, tools: [save] },
  );
  assert.equal(ran, 0);
  assert.equal(r.text, "저장하지 못했습니다.");
});
