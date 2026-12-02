import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const toolbox = require("../electron/tools.cjs");
const { readPage } = require("../electron/search.cjs");
const { run } = require("../electron/smart.cjs");
const { createStatsStore } = require("../electron/worker-stats.cjs");

test("a reply that ends in a tool line is a request, alone or after a few words; an answer is an answer", () => {
  const tools = toolbox.forUser();
  assert.deepEqual(toolbox.forUser({ web: false }), []);
  assert.equal(toolbox.request("// SEARCH: node lts", tools)?.tool.name, "search");
  assert.equal(toolbox.request("`// open: https://example.com/a`", tools)?.arg, "https://example.com/a");
  assert.equal(toolbox.request("```\n// SEARCH: node lts\n```", tools)?.arg, "node lts");
  assert.equal(toolbox.request("// DELETE: everything", tools), null);
  // A small model often says a sentence first: it is still asking.
  assert.equal(toolbox.request("최신 정보가 필요합니다.\n\n// SEARCH: vite 8.4.1 changelog", tools)?.arg, "vite 8.4.1 changelog");
  // A line in the middle is not a request.
  assert.equal(toolbox.request("// SEARCH: x\n서울입니다.", tools), null);
  // A whole answer that ends with such a line is an answer, and the line is not part of it.
  const body = "서울은 대한민국의 수도입니다. ".repeat(20).trim();
  assert.equal(toolbox.request(`${body}\n// SEARCH: 서울`, tools), null);
  assert.equal(toolbox.withoutRequestLine(`${body}\n// SEARCH: 서울`, tools), body);
  assert.equal(toolbox.withoutRequestLine("이렇게 씁니다.\n// 주석: 그대로 둔다", tools), "이렇게 씁니다.\n// 주석: 그대로 둔다");
  assert.equal(toolbox.withoutRequestLine("// SEARCH: x", tools), "// SEARCH: x");
  // Each tool is offered in one line, and the offer says to reply with that line only.
  const offer = toolbox.offer(tools, new Date("2026-12-01T03:00:00Z"));
  assert.match(offer, /^Today is 2026-12-01\./);
  assert.match(offer, /reply with ONLY that one line/);
  assert.match(offer, /\/\/ SEARCH: <search words>/);
  assert.match(offer, /\/\/ OPEN: <web address>/);
});

test("a reply that gives up instead of searching is noticed, and the question's own words are searched", () => {
  const tools = toolbox.forUser();
  const gaveUp =
    "Vite 8.4.1에서 고쳐진 정확한 사항은 제 훈련 데이터에 최신 정보가 없으며, 확인하려면 인터넷 검색이 필요합니다. `// SEARCH` 도구를 사용하면 찾을 수 있습니다.";
  assert.equal(toolbox.shouldHaveSearched(gaveUp, tools), true);
  assert.equal(toolbox.shouldHaveSearched("저는 실시간으로 인터넷을 검색할 수 없습니다.", tools), true);
  assert.equal(toolbox.shouldHaveSearched("I cannot browse the internet, so I can't confirm the latest release.", tools), true);
  assert.equal(toolbox.shouldHaveSearched("서울은 대한민국의 수도입니다.", tools), false);
  // An answer about searching as a subject is not giving up.
  assert.equal(toolbox.shouldHaveSearched("이진 검색은 정렬된 배열에서 절반씩 줄여 가며 찾는 방법입니다.", tools), false);
  // Without a search tool there is nothing to fall back on.
  assert.equal(toolbox.shouldHaveSearched(gaveUp, [toolbox.OPEN]), false);
  assert.equal(toolbox.shouldHaveSearched(gaveUp, []), false);
  assert.equal(
    toolbox.searchWords('## 질문\nVite 8.4.1에서 고쳐진 것 하나만 알려줘\n\n<file name="a.txt">\n내용\n</file>'),
    "질문 Vite 8.4.1에서 고쳐진 것 하나만 알려줘",
  );
  assert.equal(toolbox.searchWords("가".repeat(300)).length, 120);
});

test("a model that says it cannot look gets a search with the question's own words", async () => {
  const users: string[] = [];
  const fetchImpl = async (_url: string, init: any) => {
    const user = String(JSON.parse(init.body).messages?.at(-1)?.content ?? "");
    users.push(user);
    return reply(
      user.includes("The app searched")
        ? "8.4.1은 HMR이 멈추는 문제를 고쳤습니다 [1]."
        : "제 훈련 데이터에는 최신 정보가 없어 알 수 없습니다. `// SEARCH`를 쓰면 찾을 수 있습니다.",
    );
  };
  const searched: string[] = [];
  const search = async (q: string) => (searched.push(q), { query: q, results: [{ title: "Vite 8.4.1", url: "https://example.com/vite", snippet: "HMR fix" }] });
  const r = await run(
    { text: "Vite 8.4.1에서 고쳐진 것 하나만 알려줘", context: [], model: "auto-free" },
    { env, fetchImpl, stats: createStatsStore(), sleep: async () => {}, tools: [toolbox.searchWith(search)] },
  );
  assert.deepEqual(searched, ["Vite 8.4.1에서 고쳐진 것 하나만 알려줘"]);
  assert.equal(users.length, 2);
  assert.match(r.text, /^8\.4\.1은 HMR이 멈추는 문제를 고쳤습니다 \[1\]\.\n\n찾아본 곳:/);
  assert.equal(r.searched?.query, "Vite 8.4.1에서 고쳐진 것 하나만 알려줘");
  // An answer that does not give up is never searched for behind the model's back.
  searched.length = 0;
  const plain = await run(
    { text: "한국의 수도는?", context: [], model: "auto-free" },
    { env, fetchImpl: async () => reply("서울입니다."), stats: createStatsStore(), sleep: async () => {}, tools: [toolbox.searchWith(search)] },
  );
  assert.equal(plain.text, "서울입니다.");
  assert.deepEqual(searched, []);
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
  assert.deepEqual(got, { url: "https://example.com/post", title: "글 & 제목", text: "본문입니다", links: [] });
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

test("a page its scripts draw is drawn in the app's browser, and its links come back", async () => {
  const page = (body: string, url: string) => ({ ok: true, status: 200, url, headers: { get: () => "text/html" }, text: async () => body });
  const drawn: string[] = [];
  const render = async (url: string) => {
    drawn.push(url);
    const body = `<p>${"맥미니 M4 가격은 85만 원부터입니다. ".repeat(20)}</p><a href="/spec">사양</a><a href="http://10.0.0.1/">공유기</a>`;
    return { url, title: "", html: `<html><head><title>맥미니</title></head><body>${body}</body></html>` };
  };
  const got = await readPage("https://shop.example.com/mac", {
    fetchImpl: async (url: string) => page(`<html><body><div id="root"></div><script>app()</script></body></html>`, url),
    render,
  });
  assert.deepEqual(drawn, ["https://shop.example.com/mac"]);
  assert.match(got.text, /85만 원/);
  assert.deepEqual(got.links, [{ text: "사양", url: "https://shop.example.com/spec" }]);
  // A page named on its own is drawn even when fetching gave text, and the fuller one is used.
  drawn.length = 0;
  const full = await readPage("https://example.com/a", { fetchImpl: async (u: string) => page(`<p>${"글 ".repeat(210)}</p>`, u), render });
  assert.deepEqual(drawn, ["https://example.com/a"]);
  assert.match(full.text, /85만 원/);
  drawn.length = 0;
  const kept = await readPage("https://example.com/a", { fetchImpl: async (u: string) => page(`<p>${"긴 글 ".repeat(900)}</p>`, u), render });
  assert.match(kept.text, /^긴 글/);
  drawn.length = 0;
  await readPage("https://example.com/b", { fetchImpl: async (u: string) => ({ ...page("", u), ok: false, status: 403 }), render });
  assert.deepEqual(drawn, ["https://example.com/b"]);
  // A local address is never drawn either.
  await assert.rejects(readPage("http://127.0.0.1/", { render }), /not a public page/);
  assert.deepEqual(drawn, ["https://example.com/b"]);
});

test("a model reads on by number: it searches, opens a result, and cites it by that number", async () => {
  const users: string[] = [];
  const fetchImpl = async (_url: string, init: any) => {
    const user = String(JSON.parse(init.body).messages?.at(-1)?.content ?? "");
    users.push(user);
    if (user.includes("The app opened")) return reply("85만 원부터입니다 [2].");
    if (user.includes("The app searched")) return reply("// OPEN: 2");
    return reply("// SEARCH: 맥미니 가격");
  };
  const search = async (q: string) => ({
    query: q,
    results: [
      { title: "뉴스", url: "https://news.example.com/a", snippet: "맥미니 출시" },
      { title: "가게", url: "https://shop.example.com/mac", snippet: "맥미니" },
    ],
  });
  const opened: string[] = [];
  const open = {
    ...toolbox.OPEN,
    run: (arg: string, io: any) => {
      const n = Number(arg);
      const url = io.links[n - 1].url;
      opened.push(url);
      return Promise.resolve({ arg: url, reference: `[${n}] 가게\n${url}\n85만 원부터`, sources: [{ title: "가게", url }] });
    },
  };
  const events: any[] = [];
  const r = await run(
    { text: "맥미니 얼마야?", context: [], model: "auto-free" },
    { env, fetchImpl, stats: createStatsStore(), sleep: async () => {}, tools: [toolbox.searchWith(search), open], onProgress: (e: any) => events.push(e) },
  );
  assert.deepEqual(opened, ["https://shop.example.com/mac"]);
  assert.equal(users.length, 3);
  // While it still may read on, it is told how; the search results stay in front of it.
  assert.match(users[1], /\/\/ OPEN: <number>/);
  assert.match(users[2], /\[1\] 뉴스/);
  assert.match(users[2], /85만 원부터/);
  assert.ok(events.some((e) => e.state === "reading" && e.query === "https://shop.example.com/mac"));
  assert.match(r.text, /^85만 원부터입니다 \[2\]\.\n\n찾아본 곳:\n\n1\. \[뉴스\]/);
  assert.deepEqual(r.searched?.query, "맥미니 가격");
});

test("a model that keeps asking is made to answer after a few reads", async () => {
  let asked = 0;
  const users: string[] = [];
  const fetchImpl = async (_url: string, init: any) => {
    const user = String(JSON.parse(init.body).messages?.at(-1)?.content ?? "");
    users.push(user);
    if (user.includes("do not ask the app for anything else")) return reply("찾은 만큼으로 답합니다 [1].");
    asked++;
    return reply(`// SEARCH: 다른 말 ${asked}`);
  };
  const search = async (q: string) => ({ query: q, results: [{ title: q, url: `https://example.com/${encodeURIComponent(q)}`, snippet: "조금" }] });
  const r = await run(
    { text: "아무도 모르는 것", context: [], model: "auto-free" },
    { env, fetchImpl, stats: createStatsStore(), sleep: async () => {}, tools: [toolbox.searchWith(search)] },
  );
  assert.equal(asked, 2);
  assert.match(r.text, /^찾은 만큼으로 답합니다/);
  assert.match(users.at(-1)!, /\[2\] 다른 말 2/);
});

test("asking for the same search again does not search again; it answers", async () => {
  let searched = 0;
  const fetchImpl = async (_url: string, init: any) => {
    const user = String(JSON.parse(init.body).messages?.at(-1)?.content ?? "");
    if (user.includes("do not ask the app for anything else")) return reply("있는 것으로 답합니다 [1].");
    return reply("// SEARCH: vite 8.4.1 fixes");
  };
  const search = async (q: string) => (searched++, { query: q, results: [{ title: "a", url: "https://example.com/a", snippet: "x" }] });
  const r = await run(
    { text: "Vite 8.4.1에서 고쳐진 것", context: [], model: "auto-free" },
    { env, fetchImpl, stats: createStatsStore(), sleep: async () => {}, tools: [toolbox.searchWith(search)] },
  );
  assert.equal(searched, 1);
  assert.match(r.text, /^있는 것으로 답합니다/);
});
