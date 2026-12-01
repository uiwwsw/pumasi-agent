import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("config", () => {
  const c = JSON.parse(readFileSync("config/default.json", "utf8"));
  assert.deepEqual(c, {"name":"shop-api","server":{"host":"0.0.0.0","port":8080,"cors":{"origins":["https://shop.example.com"],"credentials":true},"timeout":30},"db":{"url":"postgres://localhost/shop","pool":10},"features":{"search":true,"reviews":false}});
});
