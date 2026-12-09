import test from "node:test";
import assert from "node:assert/strict";
import { codeStore } from "../src/code-store";

test("the choice of how changes are saved is kept per folder and sent with each request", async () => {
  const kept = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  let next = { root: "/tmp/shop", name: "shop" };
  const sent: { saveAll?: boolean }[] = [];
  const bridge = {
    onEvent: () => () => {},
    stop: async () => {},
    current: async () => null,
    reopen: async () => null,
    open: async () => next,
    run: async (payload: { saveAll?: boolean }) => {
      sent.push(payload);
      return { usage: { in: 1, out: 1 }, steps: 1 };
    },
  };
  await codeStore.start(bridge as any, false);

  // A folder opened for the first time: nothing chosen yet.
  await codeStore.openFolder();
  assert.equal(codeStore.get().editMode, null);

  codeStore.setEditMode("all");
  assert.equal(codeStore.get().editMode, "all");
  assert.deepEqual(JSON.parse(kept.get("aurora.code.edit-mode")!), { "/tmp/shop": "all" });
  await codeStore.send("a를 2로");
  assert.equal(sent.at(-1)?.saveAll, true);

  codeStore.setEditMode("ask");
  await codeStore.send("b도 2로");
  assert.equal(sent.at(-1)?.saveAll, false);

  // Another folder has no choice of its own; going back finds the first folder's choice.
  next = { root: "/tmp/other", name: "other" };
  await codeStore.openFolder();
  assert.equal(codeStore.get().editMode, null);
  next = { root: "/tmp/shop", name: "shop" };
  await codeStore.openFolder();
  assert.equal(codeStore.get().editMode, "ask");
});
