import test from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slug.js";
test("lowercase", () => assert.equal(slugify("HeLLo"), "hello"));
test("spaces", () => assert.equal(slugify("a b  c"), "a-b-c"));
test("special", () => assert.equal(slugify("a!b?c"), "abc"));
