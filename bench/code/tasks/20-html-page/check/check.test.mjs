import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const link = (html, href) => new RegExp(`<a\\s[^>]*href=["']${href}["'][^>]*>([\\s\\S]*?)</a>`).exec(html);
test("index", () => {
  const html = readFileSync("index.html", "utf8");
  const nav = /<nav>([\s\S]*?)<\/nav>/.exec(html)[1];
  assert.match(link(nav, "contact\\.html")[1], /문의/);
  assert.ok(link(nav, "books\\.html"));
  assert.match(html, /낭독 모임/);
});
test("contact", () => {
  const html = readFileSync("contact.html", "utf8");
  assert.match(html, /<h1[^>]*>\s*문의\s*<\/h1>/);
  assert.match(html, /<link[^>]*href=["']style\.css["']/);
  assert.ok(link(html, "(\\./)?index\\.html"));
  assert.match(html, /<meta[^>]*charset/i);
});
