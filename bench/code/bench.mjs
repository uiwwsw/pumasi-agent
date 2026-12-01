// Coding tasks for Code mode: set up a task folder, and grade what an agent left in it.
//   node bench/code/bench.mjs list
//   node bench/code/bench.mjs prepare <task id> <empty folder>   copy the task's starting files
//   node bench/code/bench.mjs grade <task id> <folder>           exit 0 = solved
//   node bench/code/bench.mjs selfcheck                          every task fails as given and passes with its solution
// The checks in tasks/<id>/check are never shown to the agent: they are copied in only to grade.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TASKS = path.join(path.dirname(fileURLToPath(import.meta.url)), "tasks");

export const list = () =>
  readdirSync(TASKS)
    .filter((d) => existsSync(path.join(TASKS, d, "task.json")))
    .sort()
    .map((d) => JSON.parse(readFileSync(path.join(TASKS, d, "task.json"), "utf8")));

export function prepare(id, dir) {
  mkdirSync(dir, { recursive: true });
  if (readdirSync(dir).length) throw new Error(`${dir} is not empty`);
  cpSync(path.join(TASKS, id, "start"), dir, { recursive: true });
}

/** Copies the hidden check in, runs it, and takes it out again. */
export function grade(id, dir, { timeoutMs = 60000 } = {}) {
  const task = list().find((t) => t.id === id);
  if (!task) throw new Error(`no task ${id}`);
  const hidden = path.join(dir, "__check__");
  rmSync(hidden, { recursive: true, force: true });
  cpSync(path.join(TASKS, id, "check"), hidden, { recursive: true });
  const r = spawnSync(task.check, { cwd: dir, shell: true, encoding: "utf8", timeout: timeoutMs });
  rmSync(hidden, { recursive: true, force: true });
  return { pass: r.status === 0, output: `${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-4000) };
}

function selfcheck() {
  let bad = 0;
  for (const t of list()) {
    const dir = mkdtempSync(path.join(tmpdir(), "code-bench-"));
    cpSync(path.join(TASKS, t.id, "start"), dir, { recursive: true });
    const before = grade(t.id, dir).pass;
    cpSync(path.join(TASKS, t.id, "solution"), dir, { recursive: true });
    const after = grade(t.id, dir);
    rmSync(dir, { recursive: true, force: true });
    const ok = !before && after.pass;
    if (!ok) bad++;
    console.log(ok ? "ok  " : "BAD ", t.id, before ? "(passes before any work)" : "", after.pass ? "" : after.output);
  }
  process.exit(bad ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, id, dir] = process.argv.slice(2);
  if (cmd === "list") for (const t of list()) console.log(`${t.id}\t${t.prompt}`);
  else if (cmd === "prepare") prepare(id, dir);
  else if (cmd === "grade") {
    const r = grade(id, dir);
    console.log(r.output);
    console.log(r.pass ? "PASS" : "FAIL");
    process.exit(r.pass ? 0 : 1);
  } else if (cmd === "selfcheck") selfcheck();
  else console.log("usage: bench.mjs list | prepare <id> <dir> | grade <id> <dir> | selfcheck");
}
