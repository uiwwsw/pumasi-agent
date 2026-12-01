import test from "node:test";
import assert from "node:assert/strict";
import { getUsr } from "../src/users.js";

test("finds a user", () => assert.equal(getUsr(1).name, "Mina"));
