import test from "node:test";
import assert from "node:assert/strict";
import {
  remainingPercent,
  resetText,
  parseStoredChats,
  makePreview,
  emptyWorkspace,
  restoreWorkspace,
  separate,
  withFiles,
  imagesOf,
  readAttachment,
  ATTACH_MAX,
} from "../src/domain.ts";
import type { Bundle, Workspace, Attachment } from "../src/domain.ts";
test("missing and invalid usage remain unknown; real percentages are clamped", () => {
  assert.equal(remainingPercent(null), null);
  assert.equal(remainingPercent(NaN), null);
  assert.equal(remainingPercent(28), 72);
  assert.equal(remainingPercent(120), 0);
  assert.equal(remainingPercent(-10), 100);
});
test("expired usage is not silently replenished", () => {
  assert.equal(resetText(0, 1), "초기화 확인 필요");
  assert.equal(resetText(null, 1), "초기화 시각 확인 안 됨");
  assert.equal(resetText(90 * 60000, 0), "1시간 30분 후 초기화");
});
test("local preview says nothing was sent and no tokens were used", () => {
  assert.ok(makePreview().includes("AI에 보내지 않았습니다"));
});
test("corrupt saved data is discarded instead of crashing the app", () => {
  assert.deepEqual(parseStoredChats("{broken"), []);
  assert.deepEqual(
    parseStoredChats(
      JSON.stringify([
        { id: "1", title: "bad", messages: [null], tier: "light" },
      ]),
    ),
    [],
  );
  const chat = { id: "1", title: "valid", messages: [], tier: "light" };
  assert.deepEqual(parseStoredChats(JSON.stringify([chat])), [chat]);
});
const bundle: Bundle = {
  id: "work",
  title: "코드 작업",
  status: "active",
  tier: "standard",
  messages: [{ id: "u", role: "user", text: "코드 버그를 수정해 줘" }],
};
test("the oldest saved conversations are still read", () => {
  const old = JSON.stringify([
    { id: "old", title: "기존", messages: [], tier: "light" },
  ]);
  const restored = restoreWorkspace(null, old);
  assert.equal(restored.mode, "legacy");
  assert.equal(restored.legacyChats[0].id, "old");
  assert.deepEqual(restored.bundles, []);
  assert.deepEqual(restoreWorkspace("{broken", null), emptyWorkspace());
});
test("work kept as one stream becomes separate conversations; nothing is dropped", () => {
  const helped: Bundle = { ...bundle, id: "helped", title: "받은 요청", pumasi: true };
  const kept = { id: "old", title: "기존", messages: [], tier: "light" as const };
  const saved: Workspace = {
    ...emptyWorkspace(),
    mode: "auto",
    save: true,
    bundles: [
      bundle,
      helped,
      { ...bundle, id: "archived", status: "archived" },
      { ...bundle, id: "trashed", status: "trashed" },
      { ...bundle, id: "empty", messages: [] },
    ],
    legacyChats: [kept],
  };
  const restored = restoreWorkspace(JSON.stringify(saved), null);
  assert.equal(restored.mode, "legacy");
  // Each stretch of work is now a conversation, after the ones that already were.
  assert.deepEqual(restored.legacyChats.map((c) => c.id), ["old", "work", "archived", "trashed"]);
  assert.deepEqual(restored.legacyChats[1], { id: "work", title: "코드 작업", tier: "standard", messages: bundle.messages });
  // What stays a bundle is a request answered for someone else.
  assert.deepEqual(restored.bundles, [helped]);
  // Doing it again changes nothing.
  assert.equal(separate(restored), restored);
  assert.deepEqual(restoreWorkspace(JSON.stringify(restored), null), restored);
});

test("attached files go to the model after the question, by name", () => {
  assert.equal(withFiles({ text: "요약해 줘" }), "요약해 줘");
  assert.equal(
    withFiles({ text: "요약해 줘", files: [{ name: 'a "b".txt', text: "내용" }] }),
    '요약해 줘\n\n<file name="a \'b\'.txt">\n내용\n</file>',
  );
});
test("only text files under the limit can be attached", async () => {
  const file = (name: string, text: string) => ({ name, size: text.length, text: async () => text });
  assert.deepEqual(await readAttachment(file("log.txt", "ok")), { name: "log.txt", text: "ok" });
  await assert.rejects(readAttachment(file("a.png", "PNG\u0000\u0001")), /텍스트 파일만/);
  await assert.rejects(readAttachment(file("big.txt", "x".repeat(ATTACH_MAX + 1))), /너무 큽니다/);
});

test("withFiles leaves picture attachment out of text and notes it if thumb exists without image", () => {
  const picWithThumb: Attachment = { name: "a.png", text: "", image: "data:image/png;base64,AAAA", thumb: "data:image/png;base64,THUMB" };
  const picThumbOnly: Attachment = { name: "b.png", text: "", thumb: "data:image/png;base64,THUMB" };
  const txt: Attachment = { name: "c.txt", text: "파일 내용" };
  const result = withFiles({ text: "질문", files: [picWithThumb, picThumbOnly, txt] });
  // Picture with image+thumb: nothing added to text (no "A picture" note for it)
  assert.ok(!result.includes('a.png'));
  // Picture with thumb only (no image): note IS added
  assert.ok(result.includes('A picture "b.png" was attached here'));
  // Text file becomes <file> block
  assert.ok(result.includes('<file name="c.txt">'));
  assert.ok(result.includes('파일 내용'));
  assert.ok(result.includes('</file>'));
});

test("imagesOf returns only image values that exist", () => {
  const files: Attachment[] = [
    { name: "a.png", text: "", image: "data:image/png;base64,AAAA", thumb: "data:image/png;base64,THUMB" },
    { name: "b.png", text: "", thumb: "data:image/png;base64,THUMB" },
    { name: "c.txt", text: "내용" },
  ];
  const imgs = imagesOf({ files });
  assert.deepEqual(imgs, ["data:image/png;base64,AAAA"]);
});
