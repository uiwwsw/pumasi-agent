import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { greeting, homeTitle } from "../app/index.js";
import { subtitle } from "../app/views/account/dashboard/header.js";
const files = readdirSync("app", { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
test("fixed", () => {
  assert.equal(greeting("Mina"), "Welcome back, Mina!");
  for (const f of files) assert.ok(!/Welcom back/.test(readFileSync(f.parentPath + "/" + f.name, "utf8")), f.name);
});
test("the rest is intact", () => {
  assert.equal(files.length, 12);
  assert.equal(homeTitle, "Welcome to Notes");
  assert.equal(subtitle(1), "1 new message");
  assert.equal(subtitle(3), "3 new messages");
});
