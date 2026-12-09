import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown, markBreaks, markMath, tableText } from "../src/markdown";
import { canPreview, previewDoc, PREVIEW_CSP } from "../src/preview";
import type { Node } from "../src/markdown";

const html = (text: string) => renderToStaticMarkup(React.createElement(Markdown, { text }));

test("an answer's Markdown is drawn: headings, bold, lists, tables and code", () => {
  const out = html("## 제목\n\n**굵게** 그리고 `코드`\n\n- 하나\n- 둘\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```js\nconst x = 1;\n```");
  assert.match(out, /<h2>제목<\/h2>/);
  assert.match(out, /<strong>굵게<\/strong>/);
  assert.match(out, /<li>하나<\/li>/);
  assert.match(out, /<table>[\s\S]*<td>1<\/td>/);
  // A code block names its language, can be copied, and is coloured.
  assert.match(out, /<div class="md-code"><div class="md-code-head"><span>js<\/span><span class="md-code-actions"><button[^>]*aria-label="코드 복사"/);
  assert.match(out, /<pre><code class="hljs language-js"><span class="hljs-keyword">const<\/span> x = <span class="hljs-number">1<\/span>;/);
  // A block with no language or an unknown one is shown as written.
  assert.match(html("```\nplain <b>\n```"), /<span>코드<\/span>[\s\S]*<pre><code>plain &lt;b&gt;/);
  assert.match(html("```nosuchlang\nx = 1\n```"), /<span>nosuchlang<\/span>[\s\S]*x = 1/);
});

test("a tilde between numbers is a range, not struck-out text", () => {
  const out = html("서울→부산은 2시간 15분~2시간 40분, 서울→대전은 50분~1시간 걸립니다. ~~지운 글~~");
  assert.match(out, /15분~2시간 40분, 서울→대전은 50분~1시간/);
  assert.match(out, /<del>지운 글<\/del>/);
});

test("<br> becomes a line break, in a table cell too; inside code it stays as written", () => {
  const out = html("첫 줄<br>둘째 줄\n\n| 항목 | 설명 |\n| --- | --- |\n| A | 하나<br/>둘 |\n\n`a<br>b`");
  assert.match(out, /첫 줄<br\/>둘째 줄/);
  assert.match(out, /<td>하나<br\/>둘<\/td>/);
  assert.match(out, /<code>a&lt;br&gt;b<\/code>/);
  assert.equal(markBreaks("```\n<br>\n```"), "```\n<br>\n```");
});

test("other HTML in an answer is shown as text and never run; images are not fetched", () => {
  const out = html('<script>alert(1)</script> <img src="https://x.test/a.png">\n\n![그림](https://x.test/b.png) [링크](https://x.test)');
  assert.doesNotMatch(out, /<script|<img/);
  assert.match(out, /<a href="https:\/\/x\.test\/b\.png" target="_blank" rel="noreferrer noopener">그림<\/a>/);
  assert.match(out, /<a href="https:\/\/x\.test" target="_blank"/);
});

test("markMath converts formulas correctly", () => {
  // Inline $...$ that looks like a formula -> $$...$$
  assert.match(markMath("넓이는 $w = 2r$이고"), /\$\$w = 2r\$\$/);
  // \( ... \) -> $$...$$
  assert.equal(markMath("\\( A = \\pi r^2 \\)"), "$$A = \\pi r^2$$");
  // \[ ... \] -> \n$$\n...\n$$\n
  const displayMath = markMath("\\[ E = mc^2 \\]");
  assert.match(displayMath, /\n\$\$\nE = mc\^2\n\$\$\n/);
  // $5 and $10 -> unchanged (not a formula)
  assert.equal(markMath("$5와 $10 사이"), "$5와 $10 사이");
  // Multiple $...$ for prices -> unchanged
  assert.equal(markMath("비용은 $20 이고 할인은 $5 입니다"), "비용은 $20 이고 할인은 $5 입니다");
  // In code span -> unchanged
  assert.equal(markMath("`$a=b$` 코드"), "`$a=b$` 코드");
  // In fenced code block -> unchanged
  assert.equal(markMath("```\n$x = 1$\n```"), "```\n$x = 1$\n```");
  // Already $$...$$ -> unchanged
  assert.equal(markMath("$$E = mc^2$$"), "$$E = mc^2$$");
  // Single $...$ with single variable -> $$...$$
  assert.equal(markMath("값은 $x$ 입니다"), "값은 $$x$$ 입니다");
});

test("canPreview detects previewable HTML and SVG blocks", () => {
  // HTML language
  assert.ok(canPreview("html", "<p>a</p>"));
  // SVG language
  assert.ok(canPreview("svg", "<svg></svg>"));
  // XML with SVG content
  assert.ok(canPreview("xml", "<?xml version='1.0'?>\n<svg></svg>"));
  // No language, starts with <svg
  assert.ok(canPreview(undefined, "<svg viewBox='0 0 1 1'></svg>"));
  // No language, starts with <!doctype html
  assert.ok(canPreview(undefined, "<!doctype html>\n<html></html>"));
  // No language, starts with <html
  assert.ok(canPreview(undefined, "<html><body>hi</body></html>"));

  // JavaScript with SVG-like content should not preview
  assert.ok(!canPreview("js", "<svg>"));
  // XML but not SVG
  assert.ok(!canPreview("xml", "<note/>"));
  // HTML language but empty/whitespace code
  assert.ok(!canPreview("html", "  "));
  // Empty code
  assert.ok(!canPreview("html", ""));
});

test("previewDoc generates correct iframe srcdoc", () => {
  // HTML fragment: starts with doctype, CSP meta before fragment
  const frag = previewDoc("html", "<p>hello</p>");
  assert.match(frag, /^<!doctype html>/i);
  assert.match(frag, new RegExp(`<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP.replace(/"/g, '&quot;')}">`));
  assert.ok(frag.indexOf("<p>hello</p>") > frag.indexOf("Content-Security-Policy"));

  // Full HTML document with <head>: CSP meta right after <head>
  const withHead = previewDoc("html", "<html><head><title>T</title></head><body>hi</body></html>");
  const headIdx = withHead.indexOf("<head");
  const cspIdx = withHead.indexOf("Content-Security-Policy");
  const titleIdx = withHead.indexOf("<title>");
  assert.ok(headIdx >= 0);
  assert.ok(cspIdx > headIdx);
  assert.ok(cspIdx < titleIdx || titleIdx < 0);

  // SVG: xml declaration stripped, svg inside body
  const svgDoc = previewDoc("svg", "<?xml version='1.0'?>\n<svg viewBox='0 0 10 10'></svg>");
  assert.ok(!/<\?xml/.test(svgDoc));
  assert.match(svgDoc, /<body>[\s\S]*<svg viewBox='0 0 10 10'><\/svg>[\s\S]*<\/body>/);
  assert.ok(svgDoc.includes(PREVIEW_CSP));

  // Every result contains PREVIEW_CSP
  assert.ok(frag.includes(PREVIEW_CSP));
  assert.ok(withHead.includes(PREVIEW_CSP));
  assert.ok(svgDoc.includes(PREVIEW_CSP));
});

test("tableText extracts tab-separated text from a hast table node", () => {
  const tableNode: Node = {
    type: "element",
    tagName: "table",
    children: [
      {
        type: "element",
        tagName: "thead",
        children: [
          {
            type: "element",
            tagName: "tr",
            children: [
              { type: "element", tagName: "th", children: [{ type: "text", value: "이름" }] },
              { type: "element", tagName: "th", children: [{ type: "text", value: "값" }] },
            ],
          },
        ],
      },
      {
        type: "element",
        tagName: "tbody",
        children: [
          {
            type: "element",
            tagName: "tr",
            children: [
              {
                type: "element",
                tagName: "td",
                children: [
                  { type: "text", value: "a" },
                  { type: "element", tagName: "br", properties: {}, children: [] },
                  { type: "text", value: "b" },
                ],
              },
              { type: "element", tagName: "td", children: [{ type: "text", value: "1" }] },
            ],
          },
        ],
      },
    ],
  };
  const result = tableText(tableNode);
  assert.equal(result, "이름\t값\na b\t1");
});
