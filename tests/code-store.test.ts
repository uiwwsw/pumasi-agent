import test from "node:test";
import assert from "node:assert/strict";
import { applyEvent, forStorage, fromStorage, type CodeChat, type Item } from "../src/code-store";

const chat = (over: Partial<CodeChat> = {}): CodeChat => ({
  id: "c1",
  root: "/tmp/shop",
  folder: "shop",
  title: "a를 2로",
  items: [],
  history: [],
  at: 1,
  ...over,
});

test("events build the transcript, and a finished action updates its own card", () => {
  let items: Item[] = [{ kind: "user", text: "a를 2로" }];
  items = applyEvent(items, { type: "tool", id: 1, kind: "read", path: "src/a.js", lines: 2 });
  items = applyEvent(items, { type: "edit", id: 2, path: "src/a.js", before: "1\n", after: "2\n", existed: true });
  items = applyEvent(items, { type: "run", id: 3, command: "npm test" });
  items = applyEvent(items, { type: "edit-done", id: 2, saved: true });
  items = applyEvent(items, { type: "run-done", id: 3, code: 0, output: "ok" });
  items = applyEvent(items, { type: "say", text: "끝." });
  items = applyEvent(items, { type: "retry", reason: "format" });
  assert.deepEqual(
    items.map((i) => [i.kind, "state" in i ? i.state : ""]),
    [["user", ""], ["tool", ""], ["edit", "saved"], ["run", "done"], ["say", ""]],
  );
});

test("a card restored from an earlier run is not changed by a new action with the same number", () => {
  const saved = fromStorage(
    JSON.stringify([
      chat({
        items: [
          { kind: "edit", id: 1, path: "a.js", before: "1", after: "2", state: "saved" },
          { kind: "edit", id: 2, path: "b.js", before: "1", after: "2", state: "ask" },
          { kind: "run", id: 3, command: "npm test", state: "running" },
        ],
      }),
    ]),
  );
  // Nothing from before the restart is still waiting for an answer.
  assert.deepEqual(
    saved[0].items.map((i: any) => [i.state, i.old]),
    [["saved", true], ["declined", true], ["declined", true]],
  );
  const after = applyEvent(saved[0].items, { type: "edit-done", id: 1, saved: false });
  assert.equal((after[0] as any).state, "saved");
});

test("what is saved leaves out long file text and long output, and keeps the newest conversations", () => {
  const big = "x".repeat(15000);
  const stored = forStorage([
    chat({
      id: "old",
      at: 1,
      items: [
        { kind: "edit", id: 1, path: "a.js", before: big, after: big, state: "saved" },
        { kind: "edit", id: 2, path: "b.js", before: "1", after: "2", state: "saved" },
        { kind: "run", id: 3, command: "npm test", state: "done", code: 0, output: big },
      ],
    }),
    chat({ id: "new", at: 2 }),
  ]);
  assert.deepEqual(stored.map((c) => c.id), ["new", "old"]);
  const [long, short, run] = stored[1].items as any[];
  assert.deepEqual([long.before, long.after, long.trimmed], ["", "", true]);
  assert.deepEqual([short.before, short.after, short.trimmed], ["1", "2", undefined]);
  assert.ok(run.output.length < 4100);
  assert.equal(forStorage(Array.from({ length: 80 }, (_, i) => chat({ id: `c${i}`, at: i }))).length, 60);
});

test("damaged saved data comes back as no conversations", () => {
  assert.deepEqual(fromStorage("not json"), []);
  assert.deepEqual(fromStorage('{"a":1}'), []);
  assert.deepEqual(fromStorage('[{"id":1}]'), []);
  assert.deepEqual(fromStorage(null), []);
});
