import test from "node:test";
import assert from "node:assert/strict";
import { chatTitle, groupByDay } from "../src/chat-list";

test("a title is the first line of the question, without list or heading marks", () => {
  assert.equal(chatTitle("\n\n## 파이썬 질문\n둘째 줄"), "파이썬 질문");
  assert.equal(chatTitle("1. 첫째   항목"), "첫째 항목");
  assert.equal(chatTitle("- [ ] x"), "x");
  assert.equal(chatTitle("   "), "");
});

test("a long title is cut at a word and marked", () => {
  const sentenceWithSpaces = "this is a very long sentence with many words separated by spaces and it goes on";
  // The last whole word that fits in 40 characters, not the first one past the middle.
  assert.equal(chatTitle(sentenceWithSpaces), "this is a very long sentence with many…");

  const noSpaces = "a".repeat(70);
  const result2 = chatTitle(noSpaces);
  assert.equal(result2, "a".repeat(40) + "…");
});

test("conversations are grouped by day, newest first", () => {
  const now = new Date(2026, 11, 2, 15, 0, 0).getTime(); // 2026-12-02 15:00
  const chats = [
    { id: "e" }, // no at
    { id: "d", at: new Date(2026, 9, 1).getTime() }, // 2026-10-01
    { id: "c", at: new Date(2026, 10, 27, 9, 0).getTime() }, // 2026-11-27
    { id: "b", at: new Date(2026, 11, 1, 23, 0).getTime() }, // 2026-12-01 23:00
    { id: "a", at: now - 3600000 } // 1 hour ago (today)
  ];

  const result = groupByDay(chats, now);

  assert.deepEqual(result.map(g => g.label), ["today", "yesterday", "week", "older"]);
  assert.deepEqual(result.map(g => g.items.map(i => i.id)), [["a"], ["b"], ["c"], ["d", "e"]]);
});

test("conversations without a time keep the latest created first", () => {
  const now = new Date(2026, 11, 2, 15, 0, 0).getTime();
  const chats = [
    { id: "1" },
    { id: "2" },
    { id: "3" }
  ];

  const result = groupByDay(chats, now);

  assert.deepEqual(result, [{ label: "older", items: [{ id: "3" }, { id: "2" }, { id: "1" }] }]);
});

test("empty groups are left out", () => {
  const now = new Date(2026, 11, 2, 15, 0, 0).getTime();
  const chats = [
    { id: "a", at: now - 3600000 }
  ];

  const result = groupByDay(chats, now);

  assert.deepEqual(result.length, 1);
  assert.deepEqual(result[0].label, "today");
  assert.deepEqual(result[0].items.map(i => i.id), ["a"]);
});