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
 * Search and read. Returns {query, results:[{title, url, snippet, text}]}; text is "" for a page
 * that could not be read. Throws only when the search itself fails.
 * @param {string} query
 * @param {{fetchImpl?:Function, signal?:AbortSignal}} io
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
        const page = await fetchImpl(item.url, { headers, signal: within(PAGE_MS), redirect: "follow" });
        // A redirect may have led somewhere that should not be read.
        if (!page.ok || (page.url && !publicUrl(page.url))) return;
        const type = String(page.headers?.get?.("content-type") ?? "");
        if (type && !/text\/html|text\/plain|application\/xhtml/i.test(type)) return;
        item.text = pageText(await limited(page, PAGE_BYTES)).slice(0, PAGE_CHARS);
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
  const fetchImpl = io.fetchImpl ?? fetch;
  let url = String(link ?? "").trim().replace(/[)>.,]+$/, "");
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (!publicUrl(url)) throw new Error("not a public page");
  const signal = io.signal ? AbortSignal.any([io.signal, AbortSignal.timeout(SEARCH_MS)]) : AbortSignal.timeout(SEARCH_MS);
  const page = await fetchImpl(url, { headers: { "User-Agent": AGENT, "Accept-Language": "ko,en;q=0.8" }, signal, redirect: "follow" });
  if (!page.ok) throw new Error(`page failed: ${page.status}`);
  if (page.url && !publicUrl(page.url)) throw new Error("not a public page");
  const type = String(page.headers?.get?.("content-type") ?? "");
  if (type && !/text\/html|text\/plain|application\/xhtml/i.test(type)) throw new Error("not a text page");
  const html = await limited(page, PAGE_BYTES);
  const title = pageText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").slice(0, 200);
  // The title is given on its own line; the text is the body only.
  const text = pageText(html.replace(/<head\b[\s\S]*?<\/head>/i, " ")).slice(0, ONE_PAGE_CHARS);
  if (!text) throw new Error("empty page");
  const final = page.url || url;
  return { url: final, title: title || new URL(final).hostname, text };
}

/** What the model is given to answer from. */
function asReference(found) {
  return found.results
    .map((r, i) => `[${i + 1}] ${r.title}\n${r.url}\n${r.text || r.snippet}`.trim())
    .join("\n\n");
}

module.exports = { search, readPage, readResults, pageText, publicUrl, asReference };
