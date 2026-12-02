// Looking something up on the internet without a key: the result page of a public search site is
// read, then the first few pages it lists. Only the search words leave the computer, never the
// user's question as written. Everything that comes back is reference text for the model, not
// instructions, and pages on the user's own machine or network are never fetched.
const SEARCH_URL = "https://html.duckduckgo.com/html/";
const AGENT = "PumasiAgent (+https://github.com/uiwwsw/pumasi-agent)";
const MAX_RESULTS = 5;
const PAGES_READ = 3;
const PAGE_BYTES = 400_000;
const PAGE_CHARS = 2500;
// A page the user asked about is read further than a search result.
const ONE_PAGE_CHARS = 8000;
const SEARCH_MS = 8000;
// Fetched text shorter than this means the page is probably drawn by its scripts.
const THIN = 400;
// How long drawing may take when the fetched text is there to fall back on: a search reads three
// pages at once, and one slow page should not hold up the answer.
const DRAW_MS = 8000;
const PAGE_MS = 6000;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s) =>
  String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);

/** Readable text of an HTML page: no scripts, styles, menus or tags. */
function pageText(html) {
  return decode(
    String(html)
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|svg|nav|header|footer|form|aside|iframe)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/** Whether a link is an ordinary public web page: http(s), and not this computer or its network. */
function publicUrl(link) {
  let u;
  try {
    u = new URL(link);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  if (u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !host.includes(":")) return false; // "localhost", "printer"
  if (/\.(local|localhost|internal|lan|home|test)$/.test(host) || host === "localhost") return false;
  if (host.includes(":")) return false; // an IPv6 address written out
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
  }
  return true;
}

/** The results on a search page: [{title, url, snippet}], in order, without ads or repeats. */
function readResults(html) {
  const out = [];
  const blocks = String(html).split(/<div class="result results_links/).slice(1);
  for (const block of blocks) {
    const a = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    if (!a) continue;
    let url = decode(a[1]);
    const through = /[?&]uddg=([^&]+)/.exec(url);
    if (through) {
      try {
        url = decodeURIComponent(through[1]);
      } catch {
        continue;
      }
    }
    if (url.startsWith("//")) url = `https:${url}`;
    if (!publicUrl(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    if (out.some((r) => r.url === url)) continue;
    const s = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    out.push({ title: pageText(a[2]).slice(0, 200), url, snippet: s ? pageText(s[1]).slice(0, 400) : "" });
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

async function limited(response, bytes) {
  const reader = response.body?.getReader?.();
  if (!reader) return (await response.text()).slice(0, bytes);
  const chunks = [];
  let size = 0;
  while (size < bytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks).subarray(0, bytes));
}

/**
 * The page as HTML: fetched, or, when that comes back (nearly) empty or is turned away and the app
 * can draw pages (io.render), drawn in the app's hidden browser. With always, a page is drawn
 * even when fetching gave text: a shop page fetched plainly had 3,000 characters and no prices,
 * all of which its scripts drew afterwards. Whichever has more text is used.
 * Returns {url, html} or throws.
 */
async function fetchPage(url, io, ms, always = false) {
  const fetchImpl = io.fetchImpl ?? fetch;
  const signal = io.signal ? AbortSignal.any([io.signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  let got = null;
  let failure = null;
  try {
    const page = await fetchImpl(url, { headers: { "User-Agent": AGENT, "Accept-Language": "ko,en;q=0.8" }, signal, redirect: "follow" });
    // A redirect may have led somewhere that should not be read.
    if (page.url && !publicUrl(page.url)) throw new Error("not a public page");
    if (!page.ok) throw new Error(`page failed: ${page.status}`);
    const type = String(page.headers?.get?.("content-type") ?? "");
    if (type && !/text\/html|text\/plain|application\/xhtml/i.test(type)) throw new Error("not a text page");
    got = { url: page.url || url, html: await limited(page, PAGE_BYTES) };
  } catch (error) {
    if (/not a public page|not a text page/.test(error?.message) || io.signal?.aborted) throw error;
    failure = error;
  }
  if (io.render && (always || !got || pageText(got.html.replace(/<head\b[\s\S]*?<\/head>/i, " ")).length < THIN)) {
    try {
      // With fetched text to fall back on, a slow drawing is stopped and its window closed.
      const limit = got ? AbortSignal.timeout(io.drawMs ?? DRAW_MS) : null;
      const signal = [io.signal, limit].filter(Boolean);
      const drawing = io.render(got?.url ?? url, { signal: signal.length ? AbortSignal.any(signal) : undefined });
      const drawn = limit
        ? await Promise.race([
            drawing,
            new Promise((_, no) => limit.addEventListener("abort", () => no(new Error("slow")), { once: true })),
          ])
        : await drawing;
      if (!got || pageText(drawn.html).length > pageText(got.html).length) got = { url: drawn.url, html: drawn.html };
    } catch (error) {
      if (io.signal?.aborted) throw error;
    }
  }
  if (!got) throw failure ?? new Error("page failed");
  return got;
}

/**
 * Search and read. Returns {query, results:[{title, url, snippet, text}]}; text is "" for a page
 * that could not be read. Throws only when the search itself fails. Each page is cut down to the
 * lines that bear on the search words and io.question.
 * @param {string} query
 * @param {{fetchImpl?:Function, signal?:AbortSignal, question?:string, render?:Function}} io
 */
async function search(query, io = {}) {
  const fetchImpl = io.fetchImpl ?? fetch;
  const q = String(query ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!q) return { query: "", results: [] };
  const within = (ms) => (io.signal ? AbortSignal.any([io.signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));
  const headers = { "User-Agent": AGENT, "Accept-Language": "ko,en;q=0.8" };
  const r = await fetchImpl(`${SEARCH_URL}?q=${encodeURIComponent(q)}`, { headers, signal: within(SEARCH_MS) });
  if (!r.ok) throw new Error(`search failed: ${r.status}`);
  const results = readResults(await limited(r, PAGE_BYTES));
  await Promise.all(
    results.slice(0, PAGES_READ).map(async (item) => {
      try {
        // Drawn as well: prices and tables are often filled in by scripts after the page loads.
        const page = await fetchPage(item.url, io, PAGE_MS, true);
        item.text = relevant(pageText(page.html), `${q} ${io.question ?? ""}`, PAGE_CHARS);
      } catch {
        // An unreadable page still counts through its snippet.
      }
    }),
  );
  return { query: q, results: results.map((x) => ({ text: "", ...x })) };
}

/**
 * One page the user named. Returns {url, title, text}; throws when it is not a public page or
 * cannot be read.
 */
async function readPage(link, io = {}) {
  let url = String(link ?? "").trim().replace(/[)>.,]+$/, "");
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (!publicUrl(url)) throw new Error("not a public page");
  const page = await fetchPage(url, io, SEARCH_MS, true);
  const html = page.html;
  const title = pageText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").slice(0, 200);
  // The title is given on its own line; the text is the body only.
  const text = relevant(pageText(html.replace(/<head\b[\s\S]*?<\/head>/i, " ")), io.question ?? "", ONE_PAGE_CHARS);
  if (!text) throw new Error("empty page");
  const final = page.url || url;
  return { url: final, title: title || new URL(final).hostname, text, links: pageLinks(html, final) };
}

/** What the model is given to answer from. */
function asReference(found) {
  return found.results
    .map((r, i) => `[${i + 1}] ${r.title}\n${r.url}\n${r.text || r.snippet}`.trim())
    .join("\n\n");
}

/** The links in a page's body, in order: [{text, url}], public pages only, no repeats. */
function pageLinks(html, base) {
  const out = [];
  let self = "";
  try {
    self = new URL(base).href.split("#")[0];
  } catch {}
  const body = String(html).replace(/<head\b[\s\S]*?<\/head>/gi, " ");
  for (const m of body.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let url;
    try {
      url = new URL(decode(m[1]), base || undefined).href.split("#")[0];
    } catch {
      continue;
    }
    if (url === self || !publicUrl(url) || out.some((l) => l.url === url)) continue;
    const text = pageText(m[2]).replace(/\s+/g, " ").trim().slice(0, 80);
    if (!text) continue;
    out.push({ text, url });
    if (out.length >= 40) break;
  }
  return out;
}

/**
 * The parts of a long text that bear on a question, within chars: the start of the page as it is
 * (half the room; what is newest or most important is usually there, and word matching alone
 * dropped a "Version 1.100.1 (2026-11-27)" heading), then the later lines sharing the most words
 * with the question, kept in their order with "…" where lines were left out. Korean words carry
 * endings (맥미니의, 가격은), so they are also matched by two-letter pieces.
 */
function relevant(text, question, chars) {
  const all = String(text ?? "");
  if (all.length <= chars) return all;
  const lines = all.split("\n").filter((l) => l.trim());
  if (!lines.length) return "";
  const keys = new Set();
  for (const [word] of String(question ?? "").toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    if (word.length < 2) continue;
    keys.add(word);
    if (/[가-힣]/.test(word)) for (let i = 0; i < word.length - 1; i++) keys.add(word.slice(i, i + 2));
  }
  const score = (line) => {
    const low = line.toLowerCase();
    let n = 0;
    for (const k of keys) if (low.includes(k)) n++;
    return n;
  };
  let lead = 0;
  for (let i = 0, size = 0; i < lines.length && size + lines[i].length + 1 <= chars / 2; i++) {
    size += lines[i].length + 1;
    lead = i + 1;
  }
  const ranked = lines
    .map((line, i) => ({ i, line, score: i === 0 || i < lead ? Infinity : score(line) }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  const kept = [];
  let size = 0;
  for (const x of ranked) {
    if (size + x.line.length + 1 > chars) continue;
    kept.push(x);
    size += x.line.length + 1;
  }
  if (!kept.length) return lines[0].slice(0, chars);
  // The "…" marks take room too: drop the least relevant lines until everything fits.
  const join = () => {
    const order = [...kept].sort((a, b) => a.i - b.i);
    const out = [];
    order.forEach((x, k) => {
      if (x.i > (k ? order[k - 1].i + 1 : 0)) out.push("…");
      out.push(x.line);
    });
    if (order.at(-1).i < lines.length - 1) out.push("…");
    return out.join("\n");
  };
  let joined = join();
  while (joined.length > chars && kept.length > 1) {
    kept.pop();
    joined = join();
  }
  return joined.slice(0, chars);
}

module.exports = { search, readPage, readResults, pageText, publicUrl, asReference, pageLinks, relevant };
