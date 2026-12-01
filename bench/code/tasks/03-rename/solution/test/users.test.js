import test from "node:test";
import assert from "node:assert/strict";
import { getUser } from "../src/users.js";

test("finds a user", () => assert.equal(getUser(1).name, "Mina"));
