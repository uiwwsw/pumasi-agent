// Code mode agent: the model works in the folder the user opened, one step at a time.
// Reading, listing and searching run on their own. Saving a file or running a command waits for
// the user's approval in the window, every time.
const { tr } = require("./i18n.cjs");

const MAX_STEPS = 20;
const RESULT_CHARS = 50000; // what one step's results may add to the next request
const READ_CHARS = 20000; // of one file in one READ; longer files are read in line ranges
const OLD_RESULT_CHARS = 3000; // earlier steps are cut to this once they are history
const MAX_NUDGES = 2; // times in a row a reply with unreadable actions is sent back

const KINDS = "LIST|READ|SEARCH|RUN";
// Free models often drop or shorten the closing ">>>", or wrap the line in backticks. A line that
// starts an action is taken as one either way.
const ONE = new RegExp(`^\\s*\`{0,3}<{2,3}\\s*(${KINDS})\\b[ \\t]*(.*)$`);
// A block: "<<<FILE path" or "<<<EDIT path", content, then a closing line. The path may also be on
// the next line, which the capture then leaves empty.
const BLOCK_OPEN = /^\s*`{0,3}<{2,3}\s*(FILE|EDIT)\b[ \t]*(.*)$/;
const BLOCK_CLOSE = /^\s*(>{2,3}\s*(END\s*)?(FILE|EDIT)|>>>|<{2,3}\s*END\s*(FILE|EDIT)\s*>{0,3})\s*`{0,3}\s*$/;
const ANY_OPEN = new RegExp(`^\\s*\`{0,3}<{2,3}\\s*(${KINDS}|FILE|EDIT)\\b`);
// Leftovers of a mangled action: a stray ">>>READ", "<<<", "<<<FILE", "</args>", a tool-call token line.
const STRAY = new RegExp(
  `^\\s*(>{2,3}\\s*(${KINDS}|FILE|EDIT)?|\`{0,3}<{2,3}\\s*(FILE|EDIT)?\\s*>{0,3}|</?arg[\\w-]*>|<\\|.*\\|>.*)\\s*$`,
);
const usable = (line) =>
  line !== undefined && line.trim() && !ANY_OPEN.test(line) && !STRAY.test(line) && !BLOCK_CLOSE.test(line);
// An action written after prose on the same line starts its own line.
const MID_LINE = new RegExp(`(?=<<<\\s*(?:${KINDS}|FILE|EDIT)\\b)`);
// Inside an EDIT block: what to find, and what to put there.
const FIND = /^\s*<{5,}\s*SEARCH\s*$/;
const WITH = /^\s*={5,}\s*$/;
const DONE = /^\s*>{5,}\s*REPLACE\s*$/;

// A command or search text wrapped whole in one pair of quotes, without them; otherwise as it is.
const one = (arg) => {
  const inner = arg.slice(1, -1);
  return inner.includes(arg[0]) ? arg : inner;
};
const cleanArg = (kind, raw) => {
  // Closing marks, backticks and a stray closing tag ("src</name") are not part of the argument.
  let arg = raw.trim().replace(/`+$/, "").trim().replace(/\s*>+$/, "").replace(/<\/[\w-]*>?$/, "").trim();
  // "<<<LIST path=src": the argument written with its name, as in a tool call.
  const name = kind === "RUN" ? "command|cmd" : kind === "SEARCH" ? "text|query" : "path|file";
  arg = arg.replace(new RegExp(`^(${name})\\s*=\\s*`, "i"), "");
  if (kind !== "RUN" && kind !== "SEARCH") arg = arg.replace(/^["'`](.*)["'`]$/, "$1").trim();
  else if (/^(["'`]).*\1$/.test(arg) && arg !== one(arg)) arg = one(arg);
  if (kind === "LIST" && !arg) arg = ".";
  return arg;
};

// A command may run over several lines (node -e "...", a here-document). It is one command when
// its first line leaves a quote or a here-document open, or ends with a backslash, and a later
// line closes the action with ">>>".
const MAX_COMMAND_LINES = 200;
const leftOpen = (first) => {
  const s = first.replace(/\\./g, "");
  if (/\\$/.test(first.trimEnd()) || /<<-?\s*['"]?[A-Za-z_]\w*['"]?\s*$/.test(s)) return true;
  let quote = "";
  for (const c of s) {
    if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
  }
  return !!quote;
};
/** The lines of a command that starts at lines[i] and goes on below, or null. */
function longCommand(lines, i, first) {
  if (/>{2,3}\s*`{0,3}\s*$/.test(first) || !leftOpen(first)) return null;
  for (let j = i + 1; j < lines.length && j <= i + MAX_COMMAND_LINES; j++) {
    if (ANY_OPEN.test(lines[j])) return null;
    if (/>{3}\s*`{0,3}\s*$/.test(lines[j])) {
      const body = [first.trimStart(), ...lines.slice(i + 1, j), lines[j].replace(/\s*>{3}\s*`{0,3}\s*$/, "")];
      while (body.length && !body[body.length - 1].trim()) body.pop();
      return { text: body.join("\n"), end: j };
    }
  }
  return null;
}

/** The SEARCH/REPLACE pairs in an EDIT block's lines. */
function editPairs(body) {
  const pairs = [];
  let search = null;
  let replace = null;
  for (const line of body) {
    if (FIND.test(line)) {
      search = [];
      replace = null;
    } else if (WITH.test(line) && search && !replace) replace = [];
    else if (DONE.test(line) && search && replace) {
      pairs.push({ search: search.join("\n"), replace: replace.join("\n") });
      search = replace = null;
    } else if (replace) replace.push(line);
    else if (search) search.push(line);
  }
  return pairs;
}

/**
 * Actions in a model reply, in order. One per line:
 *   <<<LIST path>>>   <<<READ path>>>   <<<SEARCH text>>>   <<<RUN command>>>
 * a whole file:
 *   <<<FILE path
 *   full content
 *   >>>FILE
 * and a change to part of a file:
 *   <<<EDIT path
 *   <<<<<<< SEARCH
 *   lines to find
 *   =======
 *   lines to put there
 *   >>>>>>> REPLACE
 *   >>>EDIT
 * Returns {actions, prose}: prose is the reply without the action lines. A block that cannot be
 * read to its end comes back with open:true so the caller can refuse it and say why.
 */
function parseActions(reply) {
  const text = String(reply ?? "");
  const actions = [];
  const keep = [];
  const lines = [];
  // Split "prose <<<READ x>>>" into two lines, but never inside a block's content.
  let inBlock = false;
  for (const line of text.split("\n")) {
    if (inBlock) {
      lines.push(line);
      if (BLOCK_CLOSE.test(line)) inBlock = false;
      continue;
    }
    for (const part of line.split(MID_LINE)) {
      lines.push(part);
      if (BLOCK_OPEN.test(part)) inBlock = true;
    }
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const one = ONE.exec(line);
    if (one) {
      const long = one[1] === "RUN" ? longCommand(lines, i, one[2]) : null;
      if (long) {
        actions.push({ kind: "run", arg: long.text });
        i = long.end;
        continue;
      }
      let arg = cleanArg(one[1], one[2]);
      // "<<<RUN" with the command on the next line.
      if ((!arg || (one[1] === "LIST" && !one[2].trim())) && usable(lines[i + 1])) {
        arg = cleanArg(one[1], lines[i + 1]);
        i++;
      }
      if (arg) {
        actions.push({ kind: one[1].toLowerCase(), arg });
        continue;
      }
    }
    const block = BLOCK_OPEN.exec(line);
    if (block && !cleanArg("FILE", block[2]) && usable(lines[i + 1])) {
      block[2] = lines[i + 1];
      i++;
    }
    if (block && cleanArg("FILE", block[2])) {
      const kind = block[1] === "EDIT" ? "edit" : "write";
      const arg = cleanArg("FILE", block[2]);
      let end = -1;
      let next = i + 1; // where the block's lines stop when it has no closing line
      for (; next < lines.length; next++) {
        if (BLOCK_CLOSE.test(lines[next])) {
          end = next;
          break;
        }
        if (BLOCK_OPEN.test(lines[next])) break;
      }
      if (kind === "edit") {
        // The last ">>>>>>> REPLACE" ends an EDIT whose closing line is missing.
        let stop = end;
        if (end === -1) {
          stop = i + 1;
          for (let j = i + 1; j < next; j++) if (DONE.test(lines[j])) stop = j + 1;
        }
        const pairs = editPairs(lines.slice(i + 1, stop));
        actions.push(pairs.length ? { kind, arg, pairs } : { kind, arg, open: true });
        i = end !== -1 ? end : stop - 1;
        continue;
      }
      if (end !== -1) {
        let body = lines.slice(i + 1, end);
        // A code fence around the whole content is decoration, not part of the file.
        if (body.length >= 2 && /^\s*```/.test(body[0]) && /^\s*```\s*$/.test(body[body.length - 1]))
          body = body.slice(1, -1);
        actions.push({ kind, arg, text: body.length ? body.join("\n") + "\n" : "" });
        i = end;
        continue;
      }
      // No closing line: the content cannot be told from what follows it. Skip to the next action.
      next = i + 1;
      while (next < lines.length && !ANY_OPEN.test(lines[next])) next++;
      actions.push({ kind, arg, open: true });
      keep.push(...lines.slice(i, next));
      i = next - 1;
      continue;
    }
    if (STRAY.test(line)) continue;
    keep.push(line);
  }
  return {
    actions,
    prose: keep.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
  };
}

/**
 * A reply's actions with repeats done once: the same LIST, READ or SEARCH, and the same command
 * again with no file change in between.
 */
function planActions(actions) {
  const seen = new Set();
  let ran = new Set(); // commands since the last file change: running one again shows nothing new
  return actions.filter((a) => {
    if (a.kind === "write" || a.kind === "edit") ran = new Set();
    if (a.kind === "run") {
      if (ran.has(a.arg)) return false;
      ran.add(a.arg);
    }
    if (!["list", "read", "search"].includes(a.kind)) return true;
    const key = `${a.kind} ${a.arg}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Put each pair's replacement where its search lines are. Whole lines only, and each search must
 * be found exactly once: a change that lands in the wrong place is worse than one sent back.
 * Returns {text} or {error} (for the model).
 */
function applyEdits(text, pairs) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let lines = text.split(/\r?\n/);
  const strip = (l) => l.replace(/\s+$/, "");
  // READ shows "  12  code": a model may copy the number along.
  const unnumber = (l) => l.replace(/^\s*\d+ {2}/, "");
  for (const [n, pair] of pairs.entries()) {
    const which = pairs.length > 1 ? ` (pair ${n + 1})` : "";
    let want = pair.search.split("\n");
    while (want.length && !want[want.length - 1].trim()) want.pop();
    while (want.length && !want[0].trim()) want.shift();
    if (!want.length) return { error: `the SEARCH part${which} is empty. Give the exact lines to replace.` };
    const find = (need, same) => {
      const hits = [];
      for (let i = 0; i + need.length <= lines.length; i++)
        if (need.every((l, k) => same(lines[i + k], l))) hits.push(i);
      return hits;
    };
    let hits = find(want, (a, b) => a === b);
    if (!hits.length) hits = find(want, (a, b) => strip(a) === strip(b));
    if (!hits.length && want.every((l) => !l.trim() || /^\s*\d+ {2}/.test(l))) {
      want = want.map(unnumber);
      hits = find(want, (a, b) => strip(a) === strip(b));
    }
    // Only the indentation differs (a model copying from numbered lines often adds or drops
    // spaces): the place is certain when it is the only one, and the new lines take the file's
    // indentation.
    let indented = false;
    if (!hits.length) {
      hits = find(want, (a, b) => a.trim() === b.trim());
      indented = hits.length > 0;
    }
    if (!hits.length) {
      // Show what the file really says where the first line is, so the next try can copy it.
      const first = want.find((l) => l.trim());
      const at = [];
      lines.forEach((l, i) => l.trim() === first.trim() && at.push(i));
      const near =
        at.length === 1
          ? ` The first line is at line ${at[0] + 1}, but what follows it differs. The file says there:\n${lines
              .slice(at[0], at[0] + Math.min(want.length, 12))
              .join("\n")}`
          : "";
      return {
        error: `the SEARCH lines${which} are not in the file. They must match it line for line. READ the file again and copy the lines from there.${near}`,
      };
    }
    if (hits.length > 1)
      return {
        error: `the SEARCH lines${which} are in the file ${hits.length} times. Add a line or two around them so they match one place only.`,
      };
    let put = pair.replace === "" ? [] : pair.replace.split("\n");
    if (indented && hits.length === 1) put = reindent(put, want, lines.slice(hits[0], hits[0] + want.length));
    lines = [...lines.slice(0, hits[0]), ...put, ...lines.slice(hits[0] + want.length)];
  }
  return { text: lines.join(eol) };
}

const indentOf = (l) => /^[ \t]*/.exec(l)[0];
/**
 * New lines written with the indentation of `want`, moved to the indentation the file has in
 * `real` (the same lines as the file has them). A line that is also in `want` comes out as the
 * file has it; a line that is new is shifted the way most of those lines were.
 */
function reindent(put, want, real) {
  let from = 0;
  const shifts = put.map((line) => {
    if (!line.trim()) return null;
    for (let k = from; k < want.length; k++)
      if (want[k].trim() === line.trim()) {
        from = k + 1;
        return { to: indentOf(real[k]), by: indentOf(real[k]).length - indentOf(want[k]).length };
      }
    return null;
  });
  const counts = new Map();
  for (const s of shifts) if (s) counts.set(s.by, (counts.get(s.by) ?? 0) + 1);
  if (!counts.size) return put;
  const by = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const last = shifts.find((s) => s && s.by === by);
  return put.map((line, i) => {
    if (!line.trim()) return line;
    if (shifts[i]) return shifts[i].to + line.trimStart();
    const own = indentOf(line);
    const unit = last.to[0] ?? own[0] ?? " ";
    const size = Math.max(0, own.length + last.by);
    return (last.by >= 0 ? own + unit.repeat(last.by) : own.slice(0, size)) + line.trimStart();
  });
}

const numbered = (lines, first) => lines.map((l, i) => `${String(first + i).padStart(4)}  ${l}`).join("\n");

/** "src/a.js 120-180" → the path and the lines asked for. */
function readTarget(arg) {
  const m = /^(.+?)(?:[\s:,]+|\s+lines?\s+)(\d+)\s*(?:-|~|to|\.\.+)\s*(\d+)$/i.exec(arg);
  if (!m) return { path: arg };
  return { path: m[1].replace(/\s+lines?$/i, "").trim(), from: Number(m[2]), to: Number(m[3]) };
}

/**
 * What to show while a reply streams: the prose so far, without action lines, finished blocks, or
 * a block that is still being written.
 */
function draftProse(text) {
  const s = String(text ?? "");
  const open = Math.max(s.lastIndexOf("<<<FILE"), s.lastIndexOf("<<<EDIT"));
  const closed = Math.max(s.lastIndexOf(">>>FILE"), s.lastIndexOf(">>>EDIT"));
  const visible = open > closed ? s.slice(0, open) : s;
  return parseActions(visible.replace(/<<<[A-Z]*[^\n>]*$/, "")).prose;
}

/**
 * True when a reply being written has clearly gone wrong and waiting for the rest only burns
 * time and tokens: the same action three times, or a long stretch of text after asking to look
 * at something (the results are not there yet, so that text is the model inventing them).
 */
function runaway(text) {
  const counts = new Map();
  let lastLook = -1;
  let at = 0;
  for (const line of text.split("\n")) {
    const one = ONE.exec(line);
    if (one) {
      const key = `${one[1]} ${cleanArg(one[1], one[2])}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (counts.get(key) >= 3) return true;
      lastLook = at + line.length;
    }
    at += line.length + 1;
  }
  if (lastLook === -1) return false;
  const tail = text.slice(lastLook);
  return tail.length > 3000 && !/<<<\s*(FILE|EDIT)\b/.test(tail);
}

/**
 * True when what has been written so far is a finished set of actions: at least one, the last
 * line complete, and no file block left open. Some models then keep the connection busy with
 * nothing visible until the output limit; the caller stops waiting after a quiet spell.
 */
function settled(text) {
  if (!text.endsWith("\n") && !/>>>\s*$/.test(text)) return false;
  const { actions } = parseActions(text);
  return actions.length > 0 && !actions.some((a) => a.open);
}
const QUIET_MS = 8000;

const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}\n…(${s.length - n} chars cut)` : s);
const tidy = (p) => p.replace(/^\.\//, "");

const FORMAT_HELP =
  "No action could be read from your reply, so nothing was done. Write each action on its own line, exactly like <<<READ src/app.js>>> (three < and three >). A file is written as a line <<<FILE path, then the whole content, then a line >>>FILE. If the task is finished, reply with a short summary and no action.";

/**
 * @param {{text:string, history:{role:"user"|"assistant", text:string}[], model:string, autoOrder?:string[]}} p
 * @param {{request:Function, workspace:object, exec:(cmd:string)=>Promise<{code:number|null, output:string}>,
 *   ask:(e:object)=>Promise<boolean>, emit:(e:object)=>void, stopped?:()=>boolean, maxSteps?:number,
 *   nextId?:()=>number, quietMs?:number, noRun?:string}} io
 * noRun: what to tell the model instead of running a command, where there is nothing to run one.
 * request(payload, {onDelta, signal}): signal stops a reply that is being written.
 */
async function runAgent(p, io) {
  const { request, workspace, exec, ask, emit } = io;
  const stopped = io.stopped ?? (() => false);
  const maxSteps = io.maxSteps ?? MAX_STEPS;
  // The folder may answer at once (the app) or later (a browser folder): both are awaited.
  const folder = await workspace.current();
  if (!folder) throw new Error(tr("먼저 폴더를 열어 주세요."));
  const top = (await workspace.list(""))
    .map((e) => (e.dir ? `${e.path}/` : e.path))
    .join("\n");
  const context = [
    {
      role: "user",
      text: `Project folder: ${folder.name}\nTop level:\n${cut(top, 4000)}`,
    },
    { role: "assistant", text: "OK" },
    ...p.history.slice(-8),
  ];
  const usage = { in: 0, out: 0 };
  let ask_text = p.text;
  let steps = 0;
  let id = 0;
  let nudges = 0;
  // What the model has been shown of each file in this request: path -> {step, lines:Set, total}.
  // A file may be replaced whole only after all of it was shown in an earlier step.
  const shown = new Map();
  const sawAll = (path) => {
    const s = shown.get(path);
    return !!s && s.step < steps && s.lines.size >= s.total;
  };
  /** Ask the user, then save. Returns the line for the model. */
  const save = async (n, word, path, before, existed, after) => {
    emit({ type: "edit", id: n, path, before, after, existed });
    if (await ask({ id: n, kind: "edit" })) {
      await workspace.write(path, after);
      // Remember what was there so the user can undo this one change later.
      io.saved?.({ id: n, path, before, after, existed });
      emit({ type: "edit-done", id: n, saved: true });
      // The model wrote it, so it knows a whole file it sent; an edited file it knows as before.
      if (word === "FILE") shown.set(path, { step: -1, lines: new Set(), total: 0 });
      return `${word} ${path}: saved`;
    }
    emit({ type: "edit-done", id: n, saved: false });
    return `${word} ${path}: the user declined this change`;
  };
  for (;;) {
    if (stopped()) {
      emit({ type: "stopped" });
      break;
    }
    if (steps >= maxSteps) {
      emit({ type: "limit", steps });
      break;
    }
    steps++;
    emit({ type: "thinking", step: steps });
    // Show the reply as it is written, at most ~12 times a second.
    let shownDraft = "";
    let lastDraft = 0;
    // A reply that loops is stopped where it is; what it said up to there still counts.
    const cutoff = new AbortController();
    let kept = null;
    let silent = false; // stopped for silence after finished actions, not for looping
    let lastCheck = 0;
    let quiet = null;
    const onDelta = (sofar) => {
      const now = Date.now();
      // Nothing more arrives after the actions were written: take them and move on.
      clearTimeout(quiet);
      if (kept === null)
        quiet = setTimeout(() => {
          if (kept !== null || !settled(sofar)) return;
          kept = sofar;
          silent = true;
          cutoff.abort();
        }, io.quietMs ?? QUIET_MS);
      if (kept === null && now - lastCheck > 400) {
        lastCheck = now;
        if (runaway(sofar)) {
          kept = sofar;
          cutoff.abort();
          return;
        }
      }
      if (now - lastDraft < 80) return;
      const prose = draftProse(sofar);
      if (prose === shownDraft) return;
      lastDraft = now;
      shownDraft = prose;
      emit({ type: "draft", text: prose });
    };
    let r;
    try {
      r = await request(
        {
          action: "agent",
          model: p.model,
          text: ask_text,
          context,
          maxOutputTokens: 16000,
          autoOrder: p.autoOrder,
        },
        { onDelta, signal: cutoff.signal },
      );
    } catch (error) {
      clearTimeout(quiet);
      if (kept === null) throw error;
      // The provider's count never arrived; about three characters to a token.
      r = { text: kept, outputTokens: Math.round(kept.length / 3) };
    }
    clearTimeout(quiet);
    usage.in += r.inputTokens ?? 0;
    usage.out += r.outputTokens ?? 0;
    const parsed = parseActions(r.text);
    const actions = planActions(parsed.actions);
    // The model tried to act but nothing readable came out: say so instead of stopping silently.
    const garbled = !actions.length && /<<<|>>>/.test(r.text);
    if (parsed.prose && !garbled) emit({ type: "say", text: parsed.prose, model: r.modelId ?? p.model });
    const results = [];
    if (garbled) {
      if (nudges >= MAX_NUDGES) {
        emit({ type: "say", text: parsed.prose, model: r.modelId ?? p.model });
        break;
      }
      nudges++;
      emit({ type: "retry", reason: "format" });
      results.push(FORMAT_HELP);
    } else {
      nudges = 0;
      if (!actions.length) break;
    }
    if (kept !== null && !silent)
      results.push(
        "Your reply was stopped early because it kept going after its actions. Only the actions below were carried out. Write your actions once, then stop and wait for the results.",
      );
    let hung = ""; // a command in this reply that ran into the time limit
    for (const a of actions) {
      if (stopped()) break;
      const n = io.nextId ? io.nextId() : ++id;
      const word = a.kind === "edit" ? "EDIT" : "FILE";
      try {
        if (a.kind === "list") {
          const rel = a.arg === "." || a.arg === "./" ? "" : a.arg;
          const entries = await workspace.list(rel);
          emit({ type: "tool", id: n, kind: "list", path: rel || ".", count: entries.length });
          results.push(
            `LIST ${a.arg}\n${entries.map((e) => (e.dir ? `${e.path}/` : e.path)).join("\n") || "(empty)"}`,
          );
        } else if (a.kind === "read") {
          // The whole argument is the path when such a file exists, even if it ends like a range.
          let target = { path: a.arg };
          let f;
          try {
            f = await workspace.read(a.arg);
          } catch (error) {
            target = readTarget(a.arg);
            if (target.path === a.arg) throw error;
            f = await workspace.read(target.path);
          }
          const path = tidy(target.path);
          const all = f.text.split("\n");
          if (all.length > 1 && all[all.length - 1] === "") all.pop();
          const from = Math.min(Math.max(target.from ?? 1, 1), all.length || 1);
          let to = Math.min(Math.max(target.to ?? all.length, from), all.length);
          // As many whole lines as fit.
          let size = 0;
          for (let i = from; i <= to; i++) {
            size += all[i - 1].length + 7;
            if (size > READ_CHARS && i > from) {
              to = i - 1;
              break;
            }
          }
          const s = shown.get(path) ?? { step: steps, lines: new Set(), total: all.length };
          if (s.step === -1 || s.total !== all.length) s.lines = new Set();
          s.total = all.length;
          s.step = steps;
          for (let i = from; i <= to; i++) s.lines.add(i);
          shown.set(path, s);
          emit({ type: "tool", id: n, kind: "read", path, lines: all.length });
          const part = from > 1 || to < all.length;
          results.push(
            `READ ${path}${part ? ` (lines ${from}-${to} of ${all.length})` : ""}\n${numbered(all.slice(from - 1, to), from)}${
              to < all.length ? `\n…(the file goes on. Read more with <<<READ ${path} ${to + 1}-${all.length}>>>)` : ""
            }`,
          );
        } else if (a.kind === "search") {
          const hits = await workspace.search(a.arg);
          emit({ type: "tool", id: n, kind: "search", query: a.arg, count: hits.length });
          results.push(
            `SEARCH ${a.arg}\n${hits.map((h) => `${h.path}:${h.line}: ${h.text}`).join("\n") || "(no matches)"}`,
          );
        } else if ((a.kind === "write" || a.kind === "edit") && a.open) {
          results.push(
            r.incomplete
              ? `${word} ${a.arg}: not saved. Your reply was cut off before the block ended. Send it again, on its own and as short as it can be.`
              : a.kind === "edit"
                ? `EDIT ${a.arg}: not saved. No complete SEARCH/REPLACE pair was found. Write a line "<<<<<<< SEARCH", the lines to find, a line "=======", the new lines, a line ">>>>>>> REPLACE", then ">>>EDIT".`
                : `FILE ${a.arg}: not saved. The content must end with a line that says only >>>FILE. Send it again.`,
          );
        } else if (a.kind === "write" || a.kind === "edit") {
          const path = tidy(a.arg);
          let before = "";
          let existed = false;
          try {
            before = (await workspace.read(path)).text;
            existed = true;
          } catch {}
          if (a.kind === "edit") {
            if (!existed) {
              results.push(`EDIT ${path}: not saved. There is no such file. Create it with <<<FILE ${path}.`);
              continue;
            }
            const out = applyEdits(before, a.pairs);
            if (out.error) {
              results.push(`EDIT ${path}: not saved, ${out.error}`);
              continue;
            }
            results.push(await save(n, "EDIT", path, before, existed, out.text));
          } else if (existed && !sawAll(path)) {
            // Replacing a file the model has not seen all of destroys what it did not see.
            const s = shown.get(path);
            results.push(
              !s
                ? `FILE ${path}: not saved. This file exists and you have not read it. READ it first; then change part of it with <<<EDIT ${path}, or send the whole file again.`
                : s.step === steps
                  ? `FILE ${path}: not saved. You wrote this before the READ of it came back. Its content is in these results; change part of it with <<<EDIT ${path}, or send the whole file again.`
                  : `FILE ${path}: not saved. You have seen only part of this file (${s.lines.size} of ${s.total} lines), so replacing it would lose the rest. Change the lines you mean with <<<EDIT ${path}.`,
            );
          } else results.push(await save(n, "FILE", path, before, existed, a.text));
        } else if (a.kind === "run" && hung) {
          results.push(`RUN ${a.arg}: not run, because "${cut(hung, 80)}" did not finish.`);
        } else if (a.kind === "run" && io.noRun) {
          // Nowhere to run a command (the web version): say so, and do not ask the user about it.
          emit({ type: "run", id: n, command: a.arg });
          emit({ type: "run-done", id: n, declined: true });
          results.push(`RUN ${a.arg}: ${io.noRun}`);
        } else if (a.kind === "run") {
          emit({ type: "run", id: n, command: a.arg });
          if (await ask({ id: n, kind: "run" })) {
            const out = await exec(a.arg);
            emit({ type: "run-done", id: n, code: out.code, output: cut(out.output, 20000) });
            if (out.code === null) hung = a.arg;
            results.push(
              `RUN ${a.arg}\nexit code ${out.code}\n${cut(out.output, 8000)}${
                out.code === null
                  ? "\nThe command did not finish and was stopped. If it normally ends by itself, something keeps it open (a server, a timer, a prompt waiting for input): fix that before running it again."
                  : ""
              }`,
            );
          } else {
            emit({ type: "run-done", id: n, declined: true });
            results.push(`RUN ${a.arg}: the user declined to run this`);
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        emit({ type: "tool-error", id: n, kind: a.kind, arg: a.arg, error: message });
        const outside = /^(\/|~|[A-Za-z]:\\|\.\.\/)/.test(a.arg) && a.kind !== "run" && a.kind !== "search";
        results.push(
          `${a.kind === "write" ? "FILE" : a.kind.toUpperCase()} ${a.arg}: error: ${message}${
            outside ? " Only files inside the project folder can be read or written; use a path relative to it." : ""
          }`,
        );
      }
    }
    // Older results only need to remind the model what happened; the newest ones go in full.
    for (const m of context)
      if (m.role === "user" && m.text.startsWith("Results:\n"))
        m.text = cut(m.text, OLD_RESULT_CHARS);
    context.push({ role: "user", text: ask_text.startsWith("Results:\n") ? cut(ask_text, OLD_RESULT_CHARS) : ask_text });
    context.push({ role: "assistant", text: cut(r.text, 6000) });
    ask_text = cut(`Results:\n${results.join("\n\n")}`, RESULT_CHARS);
  }
  emit({ type: "done", usage, steps });
  return { usage, steps };
}

module.exports = { runAgent, parseActions, planActions, applyEdits, draftProse, runaway };
