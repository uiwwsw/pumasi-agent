import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { search, readResults, pageText, publicUrl, asReference, pageLinks, relevant } = require("../electron/search.cjs");
const { run } = require("../electron/smart.cjs");
const { createStatsStore } = require("../electron/worker-stats.cjs");

const hit = (url: string, title: string, snippet: string) =>
  `<div class="result results_links results_links_deep web-result "><h2 class="result__title">` +
  `<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(url)}&amp;rut=x">${title}</a></h2>` +
  `<a class="result__snippet" href="#">${snippet}</a></div>`;

test("a results page becomes titles, real links and snippets; local addresses are dropped", () => {
  const html =
    hit("https://example.com/a?x=1&y=2", "First &amp; <b>best</b>", "About <b>A</b>") +
    hit("http://192.168.0.1/admin", "Router", "inside") +
    hit("https://example.com/a?x=1&y=2", "Repeat", "same link") +
    hit("https://example.org/b", "Second", "About B");
  assert.deepEqual(readResults(html), [
    { title: "First & best", url: "https://example.com/a?x=1&y=2", snippet: "About A" },
    { title: "Second", url: "https://example.org/b", snippet: "About B" },
  ]);
});

test("only ordinary public pages may be fetched", () => {
  for (const ok of ["https://example.com/x", "http://news.example.co.kr/"]) assert.equal(publicUrl(ok), true, ok);
  for (const no of [
    "http://localhost:3000/",
    "http://127.0.0.1/",
    "http://10.1.2.3/",
    "http://172.20.0.1/",
    "http://192.168.1.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/",
    "http://printer/",
    "https://nas.local/",
    "file:///etc/passwd",
    "https://user:pw@example.com/",
    "not a link",
  ])
    assert.equal(publicUrl(no), false, no);
});

test("page text leaves out scripts, styles and menus", () => {
  const text = pageText(
    "<html><head><style>p{}</style><script>steal()</script></head><body><nav>Menu</nav><h1>제목</h1><p>본문 &lt;1&gt;</p><footer>바닥</footer></body></html>",
  );
  assert.equal(text, "제목\n본문 <1>");
});

test("search reads the first pages, survives one that fails, and never follows a redirect inside", async () => {
  const asked: string[] = [];
  const page = (body: string, url: string, type = "text/html") => ({
    ok: true,
    status: 200,
    url,
    headers: { get: () => type },
    text: async () => body,
  });
  const fetchImpl = async (url: string) => {
    asked.push(url);
    if (url.startsWith("https://html.duckduckgo.com/html/"))
      return page(
        hit("https://a.example/1", "A", "snippet A") +
          hit("https://b.example/2", "B", "snippet B") +
          hit("https://c.example/3", "C", "snippet C") +
          hit("https://d.example/4", "D", "snippet D"),
        url,
      );
    if (url === "https://a.example/1") return page("<p>page A says 42</p>", url);
    if (url === "https://b.example/2") throw new Error("down");
    // Sent on to an address inside the network: not read.
    if (url === "https://c.example/3") return page("<p>secret</p>", "http://192.168.0.10/");
    throw new Error(`unexpected ${url}`);
  };
  const found = await search("  what  is it ", { fetchImpl });
  assert.equal(found.query, "what is it");
  assert.ok(asked[0].endsWith("?q=what%20is%20it"));
  // Only the first three pages are opened.
  assert.equal(asked.includes("https://d.example/4"), false);
  assert.deepEqual(
    found.results.map((r: any) => r.text),
    ["page A says 42", "", "", ""],
  );
  const ref = asReference(found);
  assert.match(ref, /\[1\] A\nhttps:\/\/a\.example\/1\npage A says 42/);
  assert.match(ref, /\[2\] B\nhttps:\/\/b\.example\/2\nsnippet B/);
});

const env = { NVIDIA_API_KEY: "k", AURORA_OLLAMA: "0" };
const reply = (text: string) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
});
function model(answer: (user: string) => string) {
  const users: string[] = [];
  const fetchImpl = async (_url: string, init: any) => {
    const user = String(JSON.parse(init.body).messages?.at(-1)?.content ?? "");
    users.push(user);
    return reply(answer(user));
  };
  return { users, io: { env, fetchImpl, stats: createStatsStore(), sleep: async () => {} } };
}

test("a model that asks to search gets what was found and answers with the pages listed", async () => {
  const w = model((user) => (user.includes("The app searched the internet") ? "최신 LTS는 26입니다 [1]." : "// SEARCH: node.js latest LTS"));
  const queries: string[] = [];
  const deltas: string[] = [];
  const events: any[] = [];
  const r = await run(
    { text: "Node.js 최신 LTS가 뭐야?", context: [], model: "auto-free" },
    {
      ...w.io,
      onDelta: (t: string) => deltas.push(t),
      onProgress: (e: any) => events.push(e),
      search: async (q: string) => {
        queries.push(q);
        return { query: q, results: [{ title: "Node [LTS]", url: "https://nodejs.org/en/download", snippet: "v26 LTS", text: "Get Node.js v26 LTS" }] };
      },
    },
  );
  assert.deepEqual(queries, ["node.js latest LTS"]);
  assert.equal(w.users.length, 2);
  // The first request offers searching; the second carries the results and does not offer it again.
  assert.match(w.users[0], /\/\/ SEARCH: <search words>/);
  assert.match(w.users[1], /\[1\] Node \[LTS\]\nhttps:\/\/nodejs\.org\/en\/download\nGet Node\.js v26 LTS/);
  assert.doesNotMatch(w.users[1], /<search words>/);
  assert.equal(r.text, "최신 LTS는 26입니다 [1].\n\n찾아본 곳:\n\n1. [Node LTS](https://nodejs.org/en/download)");
  assert.deepEqual(r.searched, { query: "node.js latest LTS", sources: [{ title: "Node [LTS]", url: "https://nodejs.org/en/download" }] });
  assert.ok(events.some((e) => e.state === "searching" && e.query === "node.js latest LTS"));
  // The request line that streamed is cleared before the answer.
  assert.ok(deltas.includes(""));
});

test("no search is offered when the app cannot search or it is turned off; a failed search still answers", async () => {
  const plain = model(() => "서울입니다.");
  const r = await run({ text: "한국의 수도는?", context: [], model: "auto-free" }, plain.io);
  assert.equal(r.text, "서울입니다.");
  assert.doesNotMatch(plain.users[0], /SEARCH/);
  assert.equal(r.searched, undefined);

  // With search available, a question that needs none costs one call and no search.
  const none = model(() => "서울입니다.");
  let searched = 0;
  const r2 = await run({ text: "한국의 수도는?", context: [], model: "auto-free" }, { ...none.io, search: async () => (searched++, { query: "", results: [] }) });
  assert.equal(r2.text, "서울입니다.");
  assert.equal(none.users.length, 1);
  assert.equal(searched, 0);

  const down = model((user) => (user.includes("did not return anything") ? "확인하지 못했지만 아마 26입니다." : "// SEARCH: node lts"));
  const r3 = await run(
    { text: "Node.js 최신 LTS가 뭐야?", context: [], model: "auto-free" },
    { ...down.io, search: async () => { throw new Error("offline"); } },
  );
  assert.equal(r3.text, "확인하지 못했지만 아마 26입니다.");
  assert.deepEqual(r3.searched, { query: "node lts", sources: [] });
});

test("page links are absolute, public, unique, without hashes, and not the page itself", () => {
  const html = `
    <head><title>Test</title></head>
    <body>
      <a href="/page1">첫 페이지</a>
      <a href="/page1">중복된 페이지</a>
      <a href="/page2">두 번째 페이지</a>
      <a href="#hash">해시만 있는 링크</a>
      <a href="/page3#section">해시가 있는 페이지</a>
      <a href="http://192.168.0.1/router">라우터</a>
      <a href="/page1">빈 텍스트 <></a>
      <a href="/page4">   공백 텍스트   </a>
    </body>
  `;
  const links = pageLinks(html, "https://example.com");
  assert.deepEqual(links, [
    { text: "첫 페이지", url: "https://example.com/page1" },
    { text: "두 번째 페이지", url: "https://example.com/page2" },
    { text: "해시가 있는 페이지", url: "https://example.com/page3" },
    { text: "공백 텍스트", url: "https://example.com/page4" },
  ]);
});

test("a link back to the page itself is left out", () => {
  const html = `
    <head></head>
    <body>
      <a href="/same">같은 페이지</a>
      <a href="/other">다른 페이지</a>
    </body>
  `;
  const links = pageLinks(html, "https://example.com/same");
  assert.deepEqual(links, [
    { text: "다른 페이지", url: "https://example.com/other" },
  ]);
});

test("relative links are resolved against the page address", () => {
  const html = `<body><a href="about.html">About</a></body>`;
  const links = pageLinks(html, "https://example.com/folder/page.html");
  assert.deepEqual(links, [
    { text: "About", url: "https://example.com/folder/about.html" },
  ]);
});

test("a short text is kept whole", () => {
  const text = "짧은 글";
  assert.equal(relevant(text, "짧은", 100), text);
});

test("a long text keeps its first line and the lines that share words with the question", () => {
  const text = "제목\n\n" + "x".repeat(50) + "\n\n" + "맥미니 가격에 관한 설명이 들어갑니다.\n\n" + "y".repeat(50) + "\n\n네째 문단 다른 내용";
  const result = relevant(text, "맥미니 가격", 60);
  assert.ok(result.includes("제목"));
  assert.ok(result.includes("맥미니 가격"));
  assert.ok(result.length <= 60);
});

test("Korean words match with endings attached", () => {
  const text = "맥미니의 가격은 매우 높습니다.\n" + "x".repeat(50) + "\n다른 제품도 있습니다.";
  const result = relevant(text, "맥미니 가격", 40);
  assert.ok(result.includes("맥미니의 가격"));
});

test("the kept text fits the limit", () => {
  const text = "제목\n\n" + "x".repeat(100) + "\n\n" + "y".repeat(100) + "\n\n" + "z".repeat(100);
  const result = relevant(text, "제목", 50);
  assert.ok(result.length <= 50);
});

test("left-out lines are marked with …", () => {
  const text = "첫째\n\n둘째\n\n셋째\n\n넷째\n\n다섯째";
  const result = relevant(text, "넷째", 10);
  assert.ok(result.includes("…"));
  assert.ok(result.includes("첫째"));
  assert.ok(result.includes("넷째"));
  assert.ok(result.length <= 10);
});

test("search results are drawn too, and a slow drawing falls back to the fetched text", async () => {
  const page = (body: string, url: string) => ({ ok: true, status: 200, url, headers: { get: () => "text/html" }, text: async () => body });
  const fetchImpl = async (url: string) =>
    url.includes("duckduckgo")
      ? page(hit("https://shop.example.com/mini", "맥 미니", "가격") + hit("https://slow.example.com/x", "느린 곳", "x"), url)
      : page(`<p>${"맥 미니 소개 ".repeat(80)}</p>`, url);
  const stopped: string[] = [];
  const render = (url: string, io: any) =>
    url.includes("slow")
      ? new Promise((_, no) => io.signal.addEventListener("abort", () => (stopped.push(url), no(new Error("stopped")))))
      : Promise.resolve({ url, title: "", html: `<p>${"맥 미니 소개 ".repeat(80)}</p><p>가격 ₩1,499,000부터</p>` });
  const found = await search("맥 미니 가격", { fetchImpl, render, drawMs: 50 });
  assert.match(found.results[0].text, /₩1,499,000/);
  assert.match(found.results[1].text, /^맥 미니 소개/);
  assert.deepEqual(stopped, ["https://slow.example.com/x"]);
});
