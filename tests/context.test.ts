import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { fitContext } = require("../electron/context.cjs");

type Msg = { role: string; text: string };
const makeMsg = (role: string, text: string): Msg => ({ role, text });

test("a short conversation is sent whole, as the same objects", () => {
  const input = [
    makeMsg("user", "hello"),
    makeMsg("assistant", "hi there"),
    makeMsg("user", "how are you"),
    makeMsg("assistant", "fine"),
  ];
  const result = fitContext(input, "new question");
  assert.deepEqual(result, input);
  assert.strictEqual(result[0], input[0]);
  assert.strictEqual(result[1], input[1]);
  assert.strictEqual(result[2], input[2]);
  assert.strictEqual(result[3], input[3]);
});

test("a long conversation keeps the newest messages and starts at a question", () => {
  const input: Msg[] = [];
  for (let i = 0; i < 40; i++) {
    input.push(makeMsg(i % 2 === 0 ? "user" : "assistant", "x".repeat(3000)));
  }
  const result = fitContext(input, "new question");
  const totalLen = result.reduce((sum: number, m: Msg) => sum + m.text.length, 0);
  assert.ok(totalLen <= 48000, `total length ${totalLen} exceeds budget`);
  assert.strictEqual(result[result.length - 1], input[input.length - 1]);
  assert.strictEqual(result[0].role, "user");
  assert.ok(result.length < 40, `expected fewer than 40 messages, got ${result.length}`);
});

test("an old long message is shortened to its start and end; the last two are kept whole", () => {
  const input = [
    makeMsg("user", "a".repeat(100)),
    makeMsg("assistant", "a".repeat(20000 - 3) + "END"),
    makeMsg("user", "b".repeat(100)),
    makeMsg("assistant", "c".repeat(9000)),
  ];
  const result = fitContext(input, "new question");
  assert.ok(result[1].text.includes("\n…\n"), "middle message should be shortened with ellipsis");
  assert.ok(result[1].text.endsWith("END"), "shortened message should end with END");
  assert.strictEqual(result[2], input[2], "third message should be same object");
  assert.strictEqual(result[3], input[3], "fourth message should be same object");
});

test("a huge question leaves no room for earlier messages", () => {
  const hugeText = "x".repeat(199000);
  const result = fitContext([makeMsg("user", "hello"), makeMsg("assistant", "hi")], hugeText);
  assert.deepEqual(result, []);
});

test("the input is not changed", () => {
  const input = [
    makeMsg("user", "hello"),
    makeMsg("assistant", "hi"),
    makeMsg("user", "how are you"),
    makeMsg("assistant", "fine"),
  ];
  const copy = JSON.parse(JSON.stringify(input));
  fitContext(input, "new question");
  assert.deepEqual(input, copy);
});

test("a message that only partly fits is cut and nothing older is kept", () => {
  const input = [
    makeMsg("user", "a".repeat(1000)),
    makeMsg("assistant", "b".repeat(1000)),
    makeMsg("user", "x".repeat(4000)),
    makeMsg("assistant", "y".repeat(3000)),
  ];
  const result = fitContext(input, "new question", { budget: 5000 });
  assert.strictEqual(result.length, 2);
  assert.strictEqual(result[1], input[3], "newest message kept whole");
  assert.ok(result[0].text.endsWith("\n…"), "older message cut with ellipsis");
  assert.ok(result[0].text.length <= 2000, "cut message should be around 2000 chars");
  assert.strictEqual(result[0].role, "user", "result should start with user message");
});

const file = (name: string, text: string) => `<file name="${name}">\n${text}\n</file>`;

test("a file attached earlier goes whole for as long as it fits; what was written around it is still cut", () => {
  const doc = file("회의록.txt", `${"안건 ".repeat(20000)}끝`);
  const input = [
    makeMsg("user", `이 파일 요약해 줘\n\n${doc}`),
    makeMsg("assistant", "요약입니다."),
    makeMsg("user", "둘째 안건만 자세히"),
    makeMsg("assistant", "a".repeat(9000)),
    makeMsg("user", "셋째는?"),
    makeMsg("assistant", "셋째 안건입니다."),
  ];
  const result = fitContext(input, "마지막 줄에는 뭐라고 써 있어?");
  // 60,000 characters of file, three exchanges back: sent as it was attached.
  assert.strictEqual(result[0], input[0]);
  assert.equal(result.length, 6);
  // An old long answer is shortened as before.
  assert.ok(result[3].text.length < 8000 && result[3].text.includes("\n…\n"));
});

test("a file that no longer fits is named and left out, and the model is told so", () => {
  const big = file("big.txt", "x".repeat(150000));
  const small = file("small.txt", "작은 파일");
  const input = [makeMsg("user", `두 파일 비교해 줘\n\n${big}\n\n${small}`), makeMsg("assistant", "비교했습니다.")];
  // The new question brings a long file of its own: the old big one cannot ride along.
  const result = fitContext(input, `이것도 봐 줘\n\n${file("new.txt", "y".repeat(100000))}`);
  assert.equal(result.length, 2);
  assert.match(result[0].text, /^두 파일 비교해 줘\n\n<file name="big\.txt">\n\[Not sent again: [^\n]+\]\n<\/file>\n\n<file name="small\.txt">\n작은 파일\n<\/file>$/);
  assert.strictEqual(result[1], input[1]);
  // Text that only looks like a file in the middle of a message is ordinary text.
  const odd = [makeMsg("user", `<file name="a.txt">\n내용\n</file>\n\n이건 뭐야?`), makeMsg("assistant", "파일 표시입니다.")];
  assert.deepEqual(fitContext(odd, "그렇구나"), odd);
});

test("a message with only a file and no words keeps its shape", () => {
  const only = file("a.txt", "내용");
  const input = [makeMsg("user", `\n\n${only}`), makeMsg("assistant", "읽었습니다."), makeMsg("user", "ㅇㅋ"), makeMsg("assistant", "네."), makeMsg("user", "하나 더"), makeMsg("assistant", "네.")];
  assert.deepEqual(fitContext(input, "요약"), input);
});

