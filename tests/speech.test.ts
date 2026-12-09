import test from "node:test";
import assert from "node:assert/strict";
import { speakable, speechChunks, speechLang } from "../src/speech";

test("speakable drops a fenced code block but keeps the sentences around it", () => {
  const input = "첫 문장입니다.\n\n```js\nconst x = 1;\n```\n\n둘째 문장입니다.";
  const output = speakable(input);
  assert.ok(!output.includes("```"));
  assert.ok(!output.includes("const x = 1"));
  assert.ok(output.includes("첫 문장입니다"));
  assert.ok(output.includes("둘째 문장입니다"));
});

test("speakable turns markdown formatting into plain text", () => {
  const input = "## 제목\n- **굵게** 한 [링크](https://a.b/c) 줄";
  const output = speakable(input);
  assert.equal(output, "제목\n굵게 한 링크 줄");
});

test("speakable removes a 찾아본 곳: section with its numbered links", () => {
  const input = "답변 내용입니다.\n\n찾아본 곳:\n1. https://example.com\n2. https://test.com";
  const output = speakable(input);
  assert.ok(!output.includes("찾아본 곳"));
  assert.ok(!output.includes("https://example.com"));
  assert.ok(!output.includes("https://test.com"));
  assert.ok(output.includes("답변 내용입니다"));
});

test("speakable removes a Sources: section", () => {
  const input = "Answer content.\n\nSources:\n1. https://example.com";
  const output = speakable(input);
  assert.ok(!output.includes("Sources"));
  assert.ok(!output.includes("https://example.com"));
  assert.ok(output.includes("Answer content"));
});

test("speakable removes $$x^2$$ formulas", () => {
  const input = "넓이는 $$x^2$$ 입니다.";
  const output = speakable(input);
  assert.ok(!output.includes("$$"));
  assert.ok(output.includes("넓이는"));
  assert.ok(output.includes("입니다"));
});

test("speakable removes images and converts links", () => {
  const input = "![대체 텍스트](https://img.png) 그리고 [링크](https://link.com) 있어요.";
  const output = speakable(input);
  assert.ok(!output.includes("![대체 텍스트]"));
  assert.ok(!output.includes("https://img.png"));
  assert.ok(output.includes("링크"));
  assert.ok(!output.includes("https://link.com"));
});

test("speakable removes bare URLs", () => {
  const input = "자세한 건 https://example.com/docs 에서 보세요.";
  const output = speakable(input);
  assert.ok(!output.includes("https://example.com/docs"));
  assert.ok(output.includes("자세한 건"));
  assert.ok(output.includes("에서 보세요"));
});

test("speakable removes heading, quote, list, task marks", () => {
  const input = "# 제목\n> 인용\n- 항목 1\n+ 항목 2\n1. 번호 항목\n- [ ] 할 일\n- [x] 완료";
  const output = speakable(input);
  assert.ok(!output.includes("#"));
  assert.ok(!output.includes(">"));
  assert.ok(!output.includes("- 항목"));
  assert.ok(!output.includes("+ 항목"));
  assert.ok(!output.includes("1."));
  assert.ok(!output.includes("[ ]"));
  assert.ok(!output.includes("[x]"));
  assert.ok(output.includes("제목"));
  assert.ok(output.includes("인용"));
  assert.ok(output.includes("항목 1"));
  assert.ok(output.includes("항목 2"));
  assert.ok(output.includes("번호 항목"));
  assert.ok(output.includes("할 일"));
  assert.ok(output.includes("완료"));
});

test("speakable removes emphasis marks", () => {
  const input = "**굵게** _기울임_ ~~취소~~ `코드`";
  const output = speakable(input);
  assert.equal(output, "굵게 기울임 취소 코드");
});

test("speakable converts table to plain text", () => {
  const input = "| 이름 | 값 |\n| --- | --- |\n| a | 1 |";
  const output = speakable(input);
  assert.ok(!output.includes("|"));
  assert.ok(!output.includes("---"));
  assert.ok(output.includes("이름 값"));
  assert.ok(output.includes("a 1"));
});

test("speakable removes horizontal rules", () => {
  const input = "첫 줄\n---\n둘째 줄\n***\n셋째 줄\n—\n넷째 줄";
  const output = speakable(input);
  assert.ok(!output.includes("---"));
  assert.ok(!output.includes("***"));
  assert.ok(!output.includes("—"));
  assert.ok(output.includes("첫 줄"));
  assert.ok(output.includes("둘째 줄"));
  assert.ok(output.includes("셋째 줄"));
  assert.ok(output.includes("넷째 줄"));
});

test("speakable removes HTML tags", () => {
  const input = "첫 줄<br>둘째 줄<div>셋째</div>";
  const output = speakable(input);
  assert.ok(!output.includes("<br>"));
  assert.ok(!output.includes("<div>"));
  assert.ok(!output.includes("</div>"));
  assert.ok(output.includes("첫 줄 둘째 줄 셋째"));
});

test("speakable collapses whitespace", () => {
  const input = "  첫 줄  \n\n\n  둘째 줄  \n   \n셋째 줄  ";
  const output = speakable(input);
  assert.equal(output, "첫 줄\n둘째 줄\n셋째 줄");
});

test("speakable returns empty string for only code block", () => {
  const input = "```js\nconst x = 1;\n```";
  const output = speakable(input);
  assert.equal(output, "");
});

test("speechChunks short text is one chunk", () => {
  const chunks = speechChunks("짧은 문장입니다.");
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0], "짧은 문장입니다.");
});

test("speechChunks packs several sentences up to the limit", () => {
  const text = "첫 번째 문장입니다. 두 번째 문장입니다. 세 번째 문장입니다.";
  const chunks = speechChunks(text, 50);
  assert.ok(chunks.length >= 1);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 50);
  }
  // All words should be preserved
  const joined = chunks.join(" ");
  assert.ok(joined.includes("첫"));
  assert.ok(joined.includes("번째"));
  assert.ok(joined.includes("문장"));
});

test("speechChunks none is longer than max", () => {
  const text = "아주 긴 문장입니다. ".repeat(10);
  const chunks = speechChunks(text, 100);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 100, `Chunk too long: ${chunk.length}`);
  }
});

test("speechChunks one very long sentence without spaces is hard-cut", () => {
  const longWord = "가".repeat(300);
  const chunks = speechChunks(longWord, 180);
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 180);
  }
});

test("speechChunks joined chunks contain every word of the input", () => {
  const text = "첫 번째 문장입니다. 두 번째 문장입니다! 세 번째 문장입니다? 네 번째 문장입니다。";
  const chunks = speechChunks(text, 50);
  const joined = chunks.join(" ");
  // All original words should appear
  assert.ok(joined.includes("첫"));
  assert.ok(joined.includes("번째"));
  assert.ok(joined.includes("문장"));
  assert.ok(joined.includes("두"));
  assert.ok(joined.includes("세"));
  assert.ok(joined.includes("네"));
});

test("speechChunks respects newlines as sentence breaks", () => {
  const text = "첫 줄\n둘째 줄\n셋째 줄";
  const chunks = speechChunks(text, 50);
  assert.ok(chunks.length >= 1);
  const joined = chunks.join(" ");
  assert.ok(joined.includes("첫"));
  assert.ok(joined.includes("둘째"));
  assert.ok(joined.includes("셋째"));
});

test("speechLang Korean returns ko-KR", () => {
  assert.equal(speechLang("한글 텍스트"), "ko-KR");
  assert.equal(speechLang("English with 한국어"), "ko-KR");
});

test("speechLang English returns en-US", () => {
  assert.equal(speechLang("English text"), "en-US");
  assert.equal(speechLang("123 numbers only"), "en-US");
  assert.equal(speechLang(""), "en-US");
});