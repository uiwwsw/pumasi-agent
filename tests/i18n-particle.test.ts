import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { t } from "../src/i18n";

const { tr } = createRequire(import.meta.url)("../electron/i18n.cjs");

test("a particle after a filled-in name follows how the name ends", () => {
  for (const say of [t, tr]) {
    assert.equal(say("{model}이(가) 생각하는 중", { model: "푸마시" }), "푸마시가 생각하는 중");
    assert.equal(say("{model}이(가) 생각하는 중", { model: "Nemotron 3.5 Lightning" }), "Nemotron 3.5 Lightning이 생각하는 중");
    assert.equal(say("{model}이(가) 생각하는 중", { model: "Nemotron 3.5 Super" }), "Nemotron 3.5 Super가 생각하는 중");
    assert.equal(say("{why} {model}(으)로 넘김", { why: "한도", model: "Gemini 3.1 Flash-Lite" }), "한도 Gemini 3.1 Flash-Lite로 넘김");
    assert.equal(say("{model}(으)로", { model: "qwen3" }), "qwen3으로");
    assert.equal(say("{model}(으)로", { model: "로컬" }), "로컬로");
    assert.equal(say("{what}을(를)", { what: "전화번호" }), "전화번호를");
    assert.equal(say("요청에 {what}이(가) 있어", { what: "이메일" }), "요청에 이메일이 있어");
  }
});
