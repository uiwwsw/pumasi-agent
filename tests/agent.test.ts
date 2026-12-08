import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { runAgent, parseActions, planActions, applyEdits, draftProse, runaway } = require("../electron/agent.cjs");
const { createWorkspace } = require("../electron/workspace.cjs");

test("parseActions reads actions in order and keeps the rest as prose", () => {
  const { actions, prose } = parseActions(
    "먼저 봅니다.\n<<<LIST .>>>\n<<<READ src/a.js>>>\n<<<FILE src/a.js\nlet a = 2;\n>>>FILE\n<<<RUN npm test>>>\n끝.",
  );
  assert.deepEqual(
    actions.map((a: any) => [a.kind, a.arg]),
    [["list", "."], ["read", "src/a.js"], ["write", "src/a.js"], ["run", "npm test"]],
  );
  assert.equal(actions[2].text, "let a = 2;\n");
  assert.equal(prose, "먼저 봅니다.\n끝.");
});

test("a file block with no closing line is refused, not guessed at", () => {
  const { actions, prose } = parseActions("<<<FILE a.js\nx\n<<<FILE b.js\ny\n>>>FILE");
  assert.deepEqual(actions.map((a: any) => [a.arg, !!a.open]), [["a.js", true], ["b.js", false]]);
  assert.match(prose, /<<<FILE a\.js/);
});

test("action lines are read the way free models really write them", () => {
  const args = (reply: string) => parseActions(reply).actions.map((a: any) => `${a.kind} ${a.arg}`);
  // No closing marks, short closing marks, backticks, and the block shape copied onto one-line actions.
  assert.deepEqual(args("<<<READ src/a.js\n<<<LIST src\n</args>"), ["read src/a.js", "list src"]);
  assert.deepEqual(args("<<<LIST src>>\n`<<<RUN npm test>>`"), ["list src", "run npm test"]);
  assert.deepEqual(args("<<<LIST src\n>>>LIST\n<<<SEARCH getUsr\n>>>SEARCH\n<<<READ package.json\n>>>FILE"), [
    "list src",
    "search getUsr",
    "read package.json",
  ]);
  // The argument on the next line, and an action after prose on the same line.
  assert.deepEqual(args("<<<RUN\nmkdir -p test\n<<<FILE\ntest/a.js\nx\n>>>FILE\n<<<RUN\nnpm test\n<<<"), [
    "run mkdir -p test",
    "write test/a.js",
    "run npm test",
  ]);
  assert.deepEqual(args("테스트를 돌립니다.<<<RUN npm test>>>"), ["run npm test"]);
  // A redirect in a command is kept; only the closing marks go.
  assert.deepEqual(args("<<<RUN ls > out.txt>>>"), ["run ls > out.txt"]);
  // Text inside a file is never taken for an action.
  const inside = parseActions('<<<FILE a.js\nconst s = "<<<READ x>>>";\n>>>FILE');
  assert.deepEqual(inside.actions, [{ kind: "write", arg: "a.js", text: 'const s = "<<<READ x>>>";\n' }]);
  // Leftover marks are not shown to the user as prose.
  assert.equal(parseActions("봅니다.\n<<<LIST src\n>>>LIST\n<|open|>argument<|sep|>").prose, "봅니다.");
  // The same look twice is done once.
  assert.equal(planActions(parseActions("<<<LIST .>>>\n<<<READ a>>>\n<<<LIST .>>>").actions).length, 2);
});

test("an EDIT block carries search and replace pairs, with or without its closing line", () => {
  const closed = parseActions(
    "고칩니다.\n<<<EDIT src/a.js\n<<<<<<< SEARCH\nlet a = 1;\n=======\nlet a = 2;\n>>>>>>> REPLACE\n>>>EDIT\n끝.",
  );
  assert.deepEqual(closed.actions, [
    { kind: "edit", arg: "src/a.js", pairs: [{ search: "let a = 1;", replace: "let a = 2;" }] },
  ]);
  assert.equal(closed.prose, "고칩니다.\n끝.");
  const open = parseActions("<<<EDIT a.js\n<<<<<<< SEARCH\nx\n=======\ny\n>>>>>>> REPLACE\n<<<RUN npm test");
  assert.deepEqual(open.actions.map((a: any) => a.kind), ["edit", "run"]);
  assert.equal(parseActions("<<<EDIT a.js\nlet a = 2;\n>>>EDIT").actions[0].open, true);
  assert.equal(draftProse("고칩니다.\n<<<EDIT src/a.js\n<<<<<<< SEARCH\nlet"), "고칩니다.");
});

test("applyEdits changes whole lines in exactly one place, or says why not", () => {
  const file = "a\nx\nb\nz\nc\n";
  assert.equal(applyEdits(file, [{ search: "x", replace: "y" }]).text, "a\ny\nb\nz\nc\n");
  // Several pairs, a deletion, trailing spaces, and line numbers copied from READ.
  assert.equal(
    applyEdits(file, [
      { search: "x  ", replace: "y\ny2" },
      { search: "   4  z", replace: "" },
    ]).text,
    "a\ny\ny2\nb\nc\n",
  );
  assert.match(applyEdits(file, [{ search: "nope", replace: "y" }]).error, /not in the file/);
  assert.match(applyEdits("x\nx\n", [{ search: "x", replace: "y" }]).error, /2 times/);
  assert.match(applyEdits(file, [{ search: "\n", replace: "y" }]).error, /empty/);
  // Part of a line is not a match, and Windows line endings stay.
  assert.match(applyEdits("let ab = 1;\n", [{ search: "let a", replace: "let b" }]).error, /not in the file/);
  assert.equal(applyEdits("q\r\nx\r\n", [{ search: "x", replace: "y" }]).text, "q\r\ny\r\n");
});

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agent-"));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/a.js"), "let a = 1;\n");
  const workspace = createWorkspace();
  workspace.allow(root);
  return { root, workspace };
}

async function drive(replies: string[], answers: Record<string, boolean>) {
  const { root, workspace } = project();
  const events: any[] = [];
  const sent: any[] = [];
  const ran: string[] = [];
  let n = 0;
  const result = await runAgent(
    { text: "a를 2로", history: [], model: "auto-free" },
    {
      workspace,
      request: async (req: any) => {
        sent.push(req);
        return { text: replies[n++] ?? "끝.", inputTokens: 10, outputTokens: 3 };
      },
      exec: async (cmd: string) => {
        ran.push(cmd);
        return { code: 0, output: "ok" };
      },
      ask: async ({ id }: any) => {
        const e = events.find((x) => x.id === id && (x.type === "edit" || x.type === "run"));
        return answers[e.type] ?? false;
      },
      emit: (e: any) => events.push(e),
    },
  );
  return { root, events, sent, ran, result };
}

test("the agent reads on its own, saves only an approved change, and feeds results back", async () => {
  const { root, events, sent, ran, result } = await drive(
    [
      "<<<READ src/a.js>>>",
      "<<<FILE src/a.js\nlet a = 2;\n>>>FILE\n<<<RUN node -v>>>",
      "a를 2로 바꿨습니다.",
    ],
    { edit: true, run: false },
  );
  assert.equal(fs.readFileSync(path.join(root, "src/a.js"), "utf8"), "let a = 2;\n");
  assert.deepEqual(ran, []);
  assert.match(sent[1].text, /READ src\/a\.js\n\s+1  let a = 1;/);
  assert.match(sent[2].text, /FILE src\/a\.js: saved/);
  assert.match(sent[2].text, /declined to run/);
  assert.equal(events.find((e) => e.type === "edit").before, "let a = 1;\n");
  assert.equal(result.steps, 3);
  assert.deepEqual(result.usage, { in: 30, out: 9 });
});

test("a declined change is not written", async () => {
  const { root, sent } = await drive(["<<<READ src/a.js>>>", "<<<FILE src/a.js\nlet a = 9;\n>>>FILE", "그만둡니다."], {});
  assert.equal(fs.readFileSync(path.join(root, "src/a.js"), "utf8"), "let a = 1;\n");
  assert.match(sent[2].text, /declined this change/);
});

test("errors come back to the model instead of ending the run", async () => {
  const { sent, events } = await drive(["<<<READ ../etc/passwd>>>", "못 엽니다."], {});
  assert.match(sent[1].text, /READ \.\.\/etc\/passwd: error/);
  assert.ok(events.some((e) => e.type === "tool-error"));
});

test("the run stops at the step limit", async () => {
  const { workspace } = project();
  const events: any[] = [];
  const r = await runAgent(
    { text: "x", history: [], model: "auto-free" },
    {
      workspace,
      maxSteps: 3,
      request: async () => ({ text: "<<<LIST .>>>" }),
      exec: async () => ({ code: 0, output: "" }),
      ask: async () => false,
      emit: (e: any) => events.push(e),
    },
  );
  assert.equal(r.steps, 3);
  assert.ok(events.some((e) => e.type === "limit"));
});

test("a streaming reply shows only its prose, never a file block being written", () => {
  assert.equal(draftProse("먼저 봅니다.\n<<<READ src/a.js>>>"), "먼저 봅니다.");
  assert.equal(draftProse("고칩니다.\n<<<FILE src/a.js\nlet a ="), "고칩니다.");
  assert.equal(draftProse("고칩니다.\n<<<FILE src/a.js\nx\n>>>FILE\n끝."), "고칩니다.\n끝.");
  // An action line cut off mid-way is hidden too.
  assert.equal(draftProse("봅니다.\n<<<REA"), "봅니다.");
});

test("drafts stream while the model writes, and each saved change is remembered for undo", async () => {
  const { workspace, root } = project();
  const events: any[] = [];
  const saved: any[] = [];
  let n = 0;
  await runAgent(
    { text: "x", history: [], model: "auto-free" },
    {
      workspace,
      request: async (_req: any, extra: any) => {
        n++;
        if (n === 1) return { text: "<<<READ src/a.js>>>" };
        if (n === 2) {
          extra.onDelta("새 파일을 만듭니다.");
          return { text: "새 파일을 만듭니다.\n<<<FILE src/b.js\nb\n>>>FILE\n<<<FILE src/a.js\nlet a = 3;\n>>>FILE" };
        }
        return { text: "끝." };
      },
      exec: async () => ({ code: 0, output: "" }),
      ask: async () => true,
      emit: (e: any) => events.push(e),
      saved: (e: any) => saved.push(e),
    },
  );
  assert.equal(events.find((e) => e.type === "draft").text, "새 파일을 만듭니다.");
  assert.deepEqual(
    saved.map((e) => [e.path, e.existed, e.before]),
    [["src/b.js", false, ""], ["src/a.js", true, "let a = 1;\n"]],
  );
  assert.equal(fs.readFileSync(path.join(root, "src/b.js"), "utf8"), "b\n");
  // Undoing a created file removes it; the folder rules still apply.
  workspace.remove("src/b.js");
  assert.equal(fs.existsSync(path.join(root, "src/b.js")), false);
  assert.throws(() => workspace.remove("../outside.js"));
});

test("a file the model has not read is not replaced; part of a file is changed with EDIT", async () => {
  const { root, sent, events } = await drive(
    [
      // Written blind, and written in the same reply as its READ: both are sent back.
      "<<<FILE src/a.js\nexport const a = 2;\n>>>FILE",
      "<<<READ src/a.js>>>\n<<<FILE src/a.js\nlet a = 5;\n>>>FILE",
      "<<<EDIT src/a.js\n<<<<<<< SEARCH\nlet a = 7;\n=======\nlet a = 8;\n>>>>>>> REPLACE\n>>>EDIT",
      "<<<EDIT src/a.js\n<<<<<<< SEARCH\nlet a = 1;\n=======\nlet a = 2;\n>>>>>>> REPLACE\n>>>EDIT",
      "<<<FILE src/new.js\nexport const n = 1;\n>>>FILE\n<<<FILE src/a.js\nlet a = 3;\n>>>FILE",
      "끝.",
    ],
    { edit: true },
  );
  assert.match(sent[1].text, /FILE src\/a\.js: not saved\. This file exists and you have not read it/);
  assert.match(sent[2].text, /FILE src\/a\.js: not saved\. You wrote this before the READ/);
  assert.match(sent[3].text, /EDIT src\/a\.js: not saved, the SEARCH lines are not in the file/);
  assert.match(sent[4].text, /EDIT src\/a\.js: saved/);
  // A new file needs no read, and a file read in full earlier may be replaced whole.
  assert.match(sent[5].text, /FILE src\/new\.js: saved\n\nFILE src\/a\.js: saved/);
  assert.equal(fs.readFileSync(path.join(root, "src/a.js"), "utf8"), "let a = 3;\n");
  const edits = events.filter((e) => e.type === "edit");
  // The window is asked about the EDIT with the whole file before and after, like any change.
  assert.deepEqual([edits[0].before, edits[0].after], ["let a = 1;\n", "let a = 2;\n"]);
  assert.equal(edits.length, 3);
});

test("a long file is read in line ranges and cannot be replaced from the part seen", async () => {
  const { root, workspace } = project();
  const long = Array.from({ length: 900 }, (_, i) => `const line${i + 1} = "${"x".repeat(30)}";`).join("\n") + "\n";
  fs.writeFileSync(path.join(root, "src/long.js"), long);
  const sent: any[] = [];
  const replies = [
    "<<<READ src/long.js>>>",
    "<<<FILE src/long.js\nconst line1 = 0;\n>>>FILE",
    "<<<READ src/long.js 899-900>>>",
    '<<<EDIT src/long.js\n<<<<<<< SEARCH\nconst line900 = "' + "x".repeat(30) + '";\n=======\nconst line900 = 0;\n>>>>>>> REPLACE\n>>>EDIT',
    "끝.",
  ];
  let n = 0;
  await runAgent(
    { text: "x", history: [], model: "auto-free" },
    {
      workspace,
      request: async (req: any) => (sent.push(req), { text: replies[n++] }),
      exec: async () => ({ code: 0, output: "" }),
      ask: async () => true,
      emit: () => {},
    },
  );
  assert.match(sent[1].text, /^Results:\nREAD src\/long\.js \(lines 1-\d+ of 900\)\n   1  const line1/);
  assert.match(sent[1].text, /Read more with <<<READ src\/long\.js \d+-900>>>/);
  assert.ok(sent[1].text.length < 21000);
  assert.match(sent[2].text, /You have seen only part of this file \(\d+ of 900 lines\)/);
  assert.match(sent[3].text, /READ src\/long\.js \(lines 899-900 of 900\)\n 899  const line899/);
  assert.match(sent[4].text, /EDIT src\/long\.js: saved/);
  const after = fs.readFileSync(path.join(root, "src/long.js"), "utf8").split("\n");
  assert.equal(after.length, 901);
  assert.equal(after[899], "const line900 = 0;");
  assert.equal(after[0], `const line1 = "${"x".repeat(30)}";`);
});

test("a reply whose actions cannot be read is sent back with the format, twice at most", async () => {
  const { sent, events, result } = await drive(["<<<\n>>>", "<<<READ src/a.js", "끝."], {});
  assert.match(sent[1].text, /No action could be read/);
  assert.match(sent[2].text, /READ src\/a\.js\n\s+1  let a = 1;/);
  assert.equal(result.steps, 3);
  assert.ok(events.some((e) => e.type === "retry"));
  const stuck = await drive(["<<<", "<<<", "<<<", "끝."], {});
  assert.equal(stuck.result.steps, 3);
});

test("action numbers come from the caller when it counts across requests", async () => {
  const { workspace } = project();
  const events: any[] = [];
  let next = 40;
  await runAgent(
    { text: "x", history: [], model: "auto-free" },
    {
      workspace,
      nextId: () => ++next,
      request: async () => ({ text: events.length > 2 ? "끝." : "<<<LIST .>>>" }),
      exec: async () => ({ code: 0, output: "" }),
      ask: async () => false,
      emit: (e: any) => events.push(e),
    },
  );
  assert.equal(events.find((e) => e.type === "tool").id, 41);
});

test("a reply that loops is stopped while it is written, and what it asked for is still done", async () => {
  assert.equal(runaway("봅니다.\n<<<READ a.js>>>\n<<<LIST src>>>"), false);
  assert.equal(runaway("<<<READ a.js\n<<<LIST .\n<<<READ a.js\n<<<LIST .\n<<<READ a.js"), true);
  assert.equal(runaway(`<<<READ a.js>>>\nResult of READ a.js:\n${"   1  made up\n".repeat(300)}`), true);
  // A long new file after a look is real work, not a loop.
  assert.equal(runaway(`<<<LIST .>>>\n<<<FILE b.js\n${"x\n".repeat(3000)}`), false);
  const { workspace } = project();
  const sent: any[] = [];
  let aborted = false;
  let n = 0;
  const r = await runAgent(
    { text: "x", history: [], model: "auto-free" },
    {
      workspace,
      request: async (req: any, extra: any) => {
        sent.push(req);
        if (n++ > 0) return { text: "끝.", outputTokens: 1 };
        extra.signal.addEventListener("abort", () => (aborted = true));
        // The model repeats itself; the stream is cut and the provider call ends with a stop.
        extra.onDelta("<<<READ src/a.js</name\n<<<READ src/a.js</name\n<<<READ src/a.js</name\n<<<READ src");
        if (aborted) throw Object.assign(new Error("stopped"), { stopped: true });
        return { text: "never" };
      },
      exec: async () => ({ code: 0, output: "" }),
      ask: async () => true,
      emit: () => {},
    },
  );
  assert.equal(aborted, true);
  assert.match(sent[1].text, /stopped early/);
  assert.match(sent[1].text, /READ src\/a\.js\n\s+1  let a = 1;/);
  assert.equal(r.steps, 2);
});

test("when a model goes silent after writing its actions, they are carried out without waiting for the limit", async () => {
  const { workspace } = project();
  const sent: any[] = [];
  let n = 0;
  const t0 = Date.now();
  const r = await runAgent(
    { text: "x", history: [], model: "auto-free" },
    {
      workspace,
      quietMs: 30,
      request: (req: any, extra: any) => {
        sent.push(req);
        if (n++ > 0) return Promise.resolve({ text: "끝." });
        extra.onDelta("봅니다.\n<<<READ src/a.js");
        extra.onDelta("봅니다.\n<<<READ src/a.js\n>>>READ\n");
        // The provider keeps the call open, as if for minutes, until it is stopped.
        return new Promise((_ok, fail) =>
          extra.signal.addEventListener("abort", () => fail(Object.assign(new Error("stopped"), { stopped: true }))),
        );
      },
      exec: async () => ({ code: 0, output: "" }),
      ask: async () => true,
      emit: () => {},
    },
  );
  assert.ok(Date.now() - t0 < 3000);
  assert.match(sent[1].text, /^Results:\nREAD src\/a\.js\n\s+1  let a = 1;/);
  assert.equal(r.steps, 2);
});

test("silence in the middle of a file being written is not taken for the end", async () => {
  const { workspace, root } = project();
  let n = 0;
  await runAgent(
    { text: "x", history: [], model: "auto-free" },
    {
      workspace,
      quietMs: 20,
      request: async (_req: any, extra: any) => {
        if (n++ > 0) return { text: "끝." };
        extra.onDelta("<<<FILE src/new.js\nconst a = 1;\n");
        await new Promise((ok) => setTimeout(ok, 80));
        assert.equal(extra.signal.aborted, false);
        return { text: "<<<FILE src/new.js\nconst a = 1;\nconst b = 2;\n>>>FILE" };
      },
      exec: async () => ({ code: 0, output: "" }),
      ask: async () => true,
      emit: () => {},
    },
  );
  assert.equal(fs.readFileSync(path.join(root, "src/new.js"), "utf8"), "const a = 1;\nconst b = 2;\n");
});

test("any number of closing marks ends an action", () => {
  const { actions } = parseActions('<<<LIST .>>>>>>>\n<<<READ src/a.js>>>>');
  assert.deepEqual(actions, [{ kind: "list", arg: "." }, { kind: "read", arg: "src/a.js" }]);
});

test("a command may run over several lines", () => {
  const { actions } = parseActions('<<<RUN node -e "\nconsole.log(1)\n">>>\n<<<READ a>>>');
  assert.deepEqual(actions, [{ kind: "run", arg: 'node -e "\nconsole.log(1)\n"' }, { kind: "read", arg: "a" }]);
  const { actions: actions2 } = parseActions('<<<RUN python3 - <<EOF\nprint(1)\nEOF\n>>>');
  assert.deepEqual(actions2, [{ kind: "run", arg: "python3 - <<EOF\nprint(1)\nEOF" }]);
  const { actions: actions3 } = parseActions('<<<RUN echo "it is\n<<<READ a>>>');
  assert.deepEqual(actions3, [{ kind: "run", arg: 'echo "it is' }, { kind: "read", arg: "a" }]);
});

test("the same command twice with no file change between runs once", () => {
  assert.equal(planActions(parseActions("<<<RUN npm test>>>\n<<<RUN npm test>>>").actions).length, 1);
  assert.equal(planActions(parseActions("<<<RUN npm test>>>\n<<<FILE a.js\nx\n>>>FILE\n<<<RUN npm test>>>").actions).length, 3);
});

test("an edit whose lines differ only in indentation is applied with the file's indentation", () => {
  const file = "function f() {\n  const base = 1;\n  let total = base;\n  return total;\n}\n";
  const result = applyEdits(file, [{ search: "  const base = 1;\n    let total = base;\n    return total;", replace: "  const base = 1;\n    const n = 2;\n    let total = base;\n    return total;" }]);
  assert.equal(result.text, "function f() {\n  const base = 1;\n  const n = 2;\n  let total = base;\n  return total;\n}\n");
  // Python
  const py = applyEdits("class A:\n    def f(self):\n        return 1\n", [{ search: "def f(self):\n    return 1", replace: "def f(self):\n    x = 2\n    return x" }]);
  assert.equal(py.text, "class A:\n    def f(self):\n        x = 2\n        return x\n");
});

test("indentation-only matching still needs one place", () => {
  const result = applyEdits("if (a) {\n  x();\n}\nif (b) {\n    x();\n}\n", [{ search: " x();", replace: "y();" }]);
  assert.match(result.error, /2 times/);
});

test("a failed edit shows what the file says at the first line", () => {
  const result = applyEdits("a\n  const base = 1;\n  let total = base;\n", [{ search: "  const base = 1;\n  let total = 9;", replace: "x" }]);
  assert.match(result.error, /line 2/);
  assert.match(result.error, /let total = base;/);
});

test("after a command that does not finish, the reply's other commands are not run", async () => {
  const { workspace } = project();
  const sent: any[] = [];
  let execCalls = 0;
  const r = await runAgent(
    { text: "x", history: [], model: "auto-free" },
    {
      workspace,
      request: async (req: any) => {
        sent.push(req);
        if (sent.length === 1) return { text: '<<<RUN npm test>>>\n<<<RUN node other.js>>>' };
        return { text: "끝", inputTokens: 10, outputTokens: 3 };
      },
      exec: async (cmd: string) => {
        execCalls++;
        return { code: null, output: "stopped" };
      },
      ask: async () => true,
      emit: () => {},
    },
  );
  assert.equal(execCalls, 1);
  assert.match(sent[1].text, /not run/);
  assert.match(sent[1].text, /did not finish/);
});

// Helper to create a fake workspace where all methods return Promises
function createAsyncFakeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "async-agent-"));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src/a.js"), "let a = 1;\n");
  const workspace = createWorkspace();
  workspace.allow(root);

  // Wrap all methods to return Promises
  const asyncWorkspace: any = {};
  for (const key of ["list", "read", "write", "remove", "search", "current", "allow"]) {
    const original = workspace[key].bind(workspace);
    asyncWorkspace[key] = async (...args: any[]) => original(...args);
  }
  asyncWorkspace.current = workspace.current.bind(workspace);
  asyncWorkspace.allow = workspace.allow.bind(workspace);

  return { root, workspace: asyncWorkspace };
}

test("a folder that answers later works the same", async () => {
  const { root, workspace } = createAsyncFakeWorkspace();
  const events: any[] = [];
  const sent: any[] = [];

  let n = 0;
  const replies = [
    "<<<READ src/a.js>>>",
    "<<<FILE src/a.js\nlet a = 2;\n>>>FILE",
    "끝.",
  ];

  const result = await runAgent(
    { text: "a를 2로", history: [], model: "auto-free" },
    {
      workspace,
      request: async (req: any) => {
        sent.push(req);
        return { text: replies[n++] ?? "끝.", inputTokens: 10, outputTokens: 3 };
      },
      exec: async (cmd: string) => {
        return { code: 0, output: "ok" };
      },
      ask: async ({ id }: any) => {
        const e = events.find((x) => x.id === id && x.type === "edit");
        return e ? true : false;
      },
      emit: (e: any) => events.push(e),
    },
  );

  // File was saved
  const content = fs.readFileSync(path.join(root, "src/a.js"), "utf8");
  assert.equal(content, "let a = 2;\n");
  // Model saw the read result
  assert.match(sent[1].text, /READ src\/a\.js\n\s+1  let a = 1;/);
  assert.match(sent[2].text, /FILE src\/a\.js: saved/);
});

test("where commands cannot run, the model is told so and the user is not asked", async () => {
  const { root, workspace } = project();
  const events: any[] = [];
  const sent: any[] = [];
  let execCalled = false;
  let askCalled = false;

  const result = await runAgent(
    { text: "테스트", history: [], model: "auto-free" },
    {
      workspace,
      noRun: "Commands cannot be run here.",
      request: async (req: any) => {
        sent.push(req);
        if (sent.length === 1) {
          return { text: "<<<RUN npm test>>>", inputTokens: 10, outputTokens: 3 };
        }
        if (sent.length === 2) {
          // Second request should contain the decline message
          return { text: "끝.", inputTokens: 10, outputTokens: 3 };
        }
        return { text: "끝.", inputTokens: 10, outputTokens: 3 };
      },
      exec: async (cmd: string) => {
        execCalled = true;
        return { code: 0, output: "ok" };
      },
      ask: async ({ kind }: any) => {
        if (kind === "run") {
          askCalled = true;
          return false;
        }
        return true;
      },
      emit: (e: any) => events.push(e),
    },
  );

  // exec was never called
  assert.equal(execCalled, false);
  // ask was never called with kind 'run'
  assert.equal(askCalled, false);
  // events include run then run-done with declined: true
  const runEvent = events.find((e) => e.type === "run");
  assert.ok(runEvent, "run event should exist");
  const runDoneEvent = events.find((e) => e.type === "run-done");
  assert.ok(runDoneEvent, "run-done event should exist");
  assert.equal(runDoneEvent.declined, true);
  // Next request to model contains the decline message
  assert.match(sent[1].text, /RUN npm test: Commands cannot be run here\./);
});
