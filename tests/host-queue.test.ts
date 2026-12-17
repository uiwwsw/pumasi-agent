import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { autoOnce } = createRequire(import.meta.url)("../electron/pumasi-core.cjs");

test("automatic help gives matching providers one poll, then takes the oldest request", async () => {
  const now = 100_000;
  const slot = (slotId: string, age: number, preferredHost?: string) => ({ slotId, postedAt: now - age, preferredHost });
  async function pick(...slots: ReturnType<typeof slot>[]) {
    let chosen: string | undefined;
    await autoOnce({
      now: () => now,
      settings: { get: () => ({ auto: true, joined: true, account: "helper", donate: { nvidia: true }, dailyCap: 500, usedToday: 0 }) },
      env: { NVIDIA_API_KEY: "fake", GEMINI_API_KEY: "not donated" },
      api: async () => ({ slots }),
      helpOne: async (id: string) => {
        chosen = id;
        return { tokens: 10 };
      },
    });
    return chosen;
  }
  const other = slot("other", 1000, "google");
  const old = slot("old", 20_000, "google");
  const match = slot("match", 100, "nvidia");
  const any = slot("any", 500);
  assert.equal(await pick(other), undefined);
  assert.equal(await pick(old), "old");
  assert.equal(await pick(old, match), "old");
  assert.equal(await pick(other, any), "any");
  assert.equal(await pick(any, match), "match");
});
