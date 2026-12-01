import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { runCommand, commandEnv, mergePath } = require("../electron/run-command.cjs");
const { createFolderList } = require("../electron/code-folders.cjs");

const unix = process.platform !== "win32";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "run-"));

test("PATH lists join in order with each folder once", () => {
  assert.equal(mergePath(["/a", "/b"].join(path.delimiter), ["/b", "/c"].join(path.delimiter), null, ""), ["/a", "/b", "/c"].join(path.delimiter));
});

test("a command runs in the folder and its output and exit code come back", async () => {
  fs.writeFileSync(path.join(root, "here.txt"), "x");
  const ok = await runCommand(unix ? "ls && echo done 1>&2" : "dir /b", { root });
  assert.equal(ok.code, 0);
  assert.match(ok.output, /here\.txt/);
  const bad = await runCommand("exit 3", { root });
  assert.equal(bad.code, 3);
  assert.equal((await runCommand("echo x", {})).code, null);
});

test("an app started without the terminal's PATH still finds the user's tools", { skip: !unix }, async () => {
  // A stand-in login shell that reports where the tools are, as a real one does from its startup files.
  const tools = path.join(root, "tools");
  fs.mkdirSync(tools);
  fs.writeFileSync(path.join(tools, "mytool"), "#!/bin/sh\necho mytool-ran\n", { mode: 0o755 });
  const shell = path.join(root, "fake-shell");
  fs.writeFileSync(shell, `#!/bin/sh\nPATH="${tools}:/usr/bin:/bin" exec /bin/sh -c "$2"\n`, { mode: 0o755 });
  // What a Dock-launched app gets.
  const env = { HOME: os.homedir(), SHELL: shell, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };
  const made = await commandEnv(env);
  assert.equal(made.PATH.split(":")[0], tools);
  assert.ok(made.PATH.includes("/usr/sbin"));
  const r = await runCommand("mytool", { root, env });
  assert.deepEqual([r.code, r.output.trim()], [0, "mytool-ran"]);
});

test("a command that waits for typing gets end-of-input, and the time limit stops what it started", { skip: !unix }, async () => {
  const typed = await runCommand("cat; echo after", { root });
  assert.deepEqual([typed.code, typed.output.trim()], [0, "after"]);
  const t0 = Date.now();
  // The child outlives its shell unless the whole group is stopped.
  const slow = await runCommand("sh -c 'sleep 30' & wait", { root, timeoutMs: 300 });
  assert.equal(slow.code, null);
  assert.ok(Date.now() - t0 < 5000, "the run waited for a child the time limit should have stopped");
});

test("remembered folders: newest first, each once, kept across restarts", () => {
  const file = path.join(root, "folders.json");
  const a = createFolderList(file, { max: 2 });
  a.add("/one");
  a.add("/two");
  a.add("/one");
  a.add("/three");
  assert.deepEqual(a.list(), ["/three", "/one"]);
  const b = createFolderList(file);
  assert.ok(b.has("/one") && !b.has("/two"));
  fs.writeFileSync(file, "broken");
  assert.deepEqual(createFolderList(file).list(), []);
});
