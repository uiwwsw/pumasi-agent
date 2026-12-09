// How a question gets answered, decided by the app instead of the user:
//   direct - one model answers. It starts at once, even while a longer request is being looked at.
//   split  - independent parts are answered at the same time, each from the original text, word
//            for word, and the answers are shown in order.
// Either way, work that is exact computation is done by a program: the model writes it, the app
// runs it shut away from everything, and what it prints is the answer.
// Measured on six hard problems: asking each problem separately, as written, beat a lead that
// rewrote the tasks, reviewed and merged (5/6 at 102k tokens against 4/6 at 470k). So nothing here
// rewrites the request, and there is no review or merge pass over finished work.
// Measured on twelve hard problems (bench/README.md): a second model checking the answer fixed one
// answer in 48 tries at 1.4 times the tokens, so there is no checking step; letting a program do
// the computing took the nine well-posed problems from 6 right to 9 at about half the tokens.
const providers = require("./providers.cjs");
const catalog = require("../src/catalog.json");
const { createStatsStore } = require("./worker-stats.cjs");
const { tr } = require("./i18n.cjs");
const team = require("./team.cjs");
const toolbox = require("./tools.cjs");
const { fitContext, QUESTION_CHARS } = require("./context.cjs");
const { drifted, LANGUAGE_NOTE } = require("./language.cjs");

// Room for the model to think, by how hard the request looks. Only produced tokens are billed, so
// a generous cap costs nothing on an easy answer; it only saves a cut-off try from being redone.
const EFFORT_OUTPUT = { low: 4096, mid: 16000, high: 32000 };
const TRIAGE_OUTPUT = 4000;
// The look at a request reads its shape, not every word: a long line is shown by its start, and a
// request that is still longer than this is answered as one piece of work.
const TRIAGE_LINE_CHARS = 200;
const TRIAGE_CHARS = 20000;
const CONCURRENCY = 3;
const MAX_PARTS = 6;
// A one-line question this short goes straight to one model with no routing call: deciding would
// cost about as much as answering. Anything longer is looked at first.
const DIRECT_BELOW_CHARS = 200;
// How much of a model's reasoning is passed on while it works.
const THINK_TAIL = 600;
// The routing decision is small; fast models first, the strong ones only if those are missing.
const TRIAGE_ORDER = [
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "openai/gpt-oss-120b",
  "google/gemini-3.1-flash-lite",
];

const HEADING =
  /^\s{0,3}(?:#{1,6}\s*)?(?:\*\*)?(?:문제|질문|과제|problem|question|task|part|q)\s*\.?\s*(\d{1,2})\b/i;

/**
 * Split by structure alone, with no model: lines such as "## 문제 3" or "Question 2" that number
 * at least two parts in order. Returns {shared, parts:[{title, text}]} or null.
 * A plain numbered list is left alone: its items are often steps of one job.
 */
function splitByHeadings(text) {
  const lines = String(text).split("\n");
  const marks = [];
  lines.forEach((line, i) => {
    const m = HEADING.exec(line);
    if (m) marks.push({ i, n: Number(m[1]), title: line.replace(/^[\s#*]+/, "").replace(/\*+\s*$/, "").trim() });
  });
  if (marks.length < 2 || marks.length > MAX_PARTS) return null;
  if (!marks.every((m, k) => m.n === marks[0].n + k)) return null;
  const parts = marks.map((m, k) => ({
    title: m.title.slice(0, 60),
    text: lines.slice(m.i, marks[k + 1]?.i ?? lines.length).join("\n").trim(),
  }));
  if (parts.some((p) => p.text.length < 20)) return null;
  return { shared: lines.slice(0, marks[0].i).join("\n").trim(), parts };
}

const numbered = (text) =>
  String(text)
    .split("\n")
    .map((l, i) => `${i + 1}| ${l.length > TRIAGE_LINE_CHARS ? `${l.slice(0, TRIAGE_LINE_CHARS)}…` : l}`)
    .join("\n");

/** Turn a routing reply into a plan over the original text. Anything malformed means "direct". */
function readTriage(reply, text) {
  const lines = String(text).split("\n");
  const d = team.extractJSON(reply);
  const effort = ["low", "mid", "high"].includes(d?.effort) ? d.effort : "mid";
  const direct = { mode: "direct", effort };
  // An older reply may still say "roles" (answer, then check): that is one model answering now.
  if (!d || d.mode !== "split") return direct;
  const range = (r) =>
    Array.isArray(r) &&
    Number.isInteger(r[0]) &&
    Number.isInteger(r[1]) &&
    r[0] >= 1 &&
    r[1] >= r[0] &&
    r[1] <= lines.length;
  const cut = ([a, b]) => lines.slice(a - 1, b).join("\n").trim();
  if (!Array.isArray(d.parts) || d.parts.length < 2 || d.parts.length > MAX_PARTS) return direct;
  if (!d.parts.every((p) => p && range(p.lines))) return direct;
  // Parts must not overlap, or the same work is done twice.
  const sorted = [...d.parts].sort((x, y) => x.lines[0] - y.lines[0]);
  if (sorted.some((p, k) => k > 0 && p.lines[0] <= sorted[k - 1].lines[1])) return direct;
  const shared = (Array.isArray(d.shared) ? d.shared : []).filter(range).map(cut).join("\n").trim();
  const parts = sorted.map((p, k) => ({
    title: (typeof p.title === "string" && p.title.trim() ? p.title.trim() : `${k + 1}`).slice(0, 60),
    text: cut(p.lines),
    note: typeof p.note === "string" ? p.note.trim().slice(0, 200) : "",
  }));
  if (parts.some((p) => !p.text)) return direct;
  return { mode: "split", effort, shared, parts };
}

// Offered to the model with the work: a program instead of an answer, when that is the surer way.
const CODE_NOTE = [
  "If the answer has to be worked out by exact computation (arithmetic on large numbers, searching through combinations, optimisation, counting, shortest paths, simulation, checking every case), do not work it out yourself. Reply with ONLY one ```js code block whose first line is `// RUN` and nothing else. The app runs it and shows what it prints as your answer.",
  "The program: encode the data from the request exactly, compute the answer (BigInt for large integers), and print with console.log everything the request asks for, in the form it asks for and in the user's language. No imports, files, network or input; it must finish within 10 seconds.",
  "For anything else (explaining, writing, translating, advice, or code the user wants to read), answer normally and do not use `// RUN`.",
].join("\n");
const CODE_FIX =
  "That program did not produce an answer. Fix it and reply with the whole program again, as one ```js code block whose first line is `// RUN`.";

/** What a model reads when its program and another model's printed different results. */
function reconcileNote(mine, theirs) {
  const block = (v) => `\`\`\`js\n${v.code}\n\`\`\`\nIt printed:\n${String(v.output).slice(0, 1500)}`;
  return [
    "Two programs written for this request printed different results.",
    `Your program:\n${block(mine)}`,
    `The other program:\n${block(theirs)}`,
    "Read the request again, line by line. Find the place where one of the two programs does not do what the request says: a condition left out, a rule read the other way, data copied wrongly, the wrong thing printed. Do not assume yours is the correct one.",
    "Then reply with the correct program in full, as one ```js code block whose first line is `// RUN`. If yours was right, send it again unchanged.",
  ].join("\n\n");
}

/**
 * Whether two programs printed the same result. Labels, spacing and the order of a list do not
 * count: "정답 3: 1,174" and "1174" are the same, and so are "a, b" and "b,a".
 */
function sameResult(a, b) {
  const key = (text) =>
    String(text ?? "")
      .toLowerCase()
      .replace(/(?:정답|답|answer|result)\s*\d*\s*[:：=]/g, "")
      .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
      .replace(/[`*"'\s]/g, "")
      .split(/[,\n;]/)
      .filter(Boolean)
      .sort()
      .join(",");
  const x = key(a);
  return x !== "" && x === key(b);
}

/** A reply that has begun as a runnable block. */
const PROGRAM_START = /^\s*```(?:js|javascript)[ \t]*\n[ \t]*\/\/[ \t]*RUN\b/;
/** A reply that has begun as a line for the app: a request for a tool. */
const REQUEST_START = /^\s*`{0,3}\s*\/\/[ \t]*[A-Za-z]+[ \t]*:/;

/**
 * What is shown of a reply while it is written. A reply meant for the app (a program to run, a
 * request for a search) is not an answer and never shows; neither does a request line after a few
 * words. A start so short that it may still turn into one waits for more.
 */
function shownOnly(onDelta) {
  if (typeof onDelta !== "function") return undefined;
  return (text) => {
    const s = String(text ?? "");
    if (s === "") return onDelta("");
    if (PROGRAM_START.test(s) || REQUEST_START.test(s)) return;
    if (s.length < 24 && /^\s*[`/]/.test(s)) return;
    // Outside a code block, a last line that starts like a request waits for the line after it.
    const cut = s.lastIndexOf("\n") + 1;
    const inCode = (s.slice(0, cut).match(/^\s*```/gm) ?? []).length % 2 === 1;
    if (inCode || !/^\s*`{0,3}\s*(?:\/?$|\/\/)/.test(s.slice(cut))) return onDelta(s);
    const before = s.slice(0, cut).trimEnd();
    if (before) onDelta(before);
  };
}

/** The program in a reply that is nothing but one runnable block, or null. */
function runnable(text) {
  const m = /^\s*```(?:js|javascript)[ \t]*\n[ \t]*\/\/[ \t]*RUN\b[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(String(text ?? ""));
  return m && m[1].trim() ? m[1] : null;
}

/** What one part's model reads: the shared lines, the part as written, and at most a one-line note. */
const partPrompt = (shared, part) =>
  [shared, part.text, part.note ? `(${part.note})` : ""].filter(Boolean).join("\n\n");

/** One signal that fires when any of the given ones does; undefined when none is given. */
// How many times one piece of work may search or open a page before it has to answer. Measured
// with free models, a third read never helped, and the chance to read on made them wander off
// from answers already in front of them: one look, then at most one more.
const MAX_TOOL_STEPS = 2;
// All that was gathered, as the model reads it. Past this, older material is cut to its start:
// a free model's request failed outright when two full pages and a result list were sent.
const GATHERED_CHARS = 12000;

const anySignal = (...signals) => {
  const real = signals.filter(Boolean);
  return real.length > 1 ? AbortSignal.any(real) : real[0];
};

async function pool(items, limit, fn) {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

/**
 * @param {{text:string, context:any[], model:string, autoOrder?:string[], depth?:"light"|"auto"|"deep", instructions?:string}} p
 *   depth is how much to spend: "light" = one fast model answers at once, the fewest tokens;
 *   "auto" (the default) = decided from the question; "deep" = Team (beta): the most room to think
 *   everywhere, and a computed answer is worked out again by a different model and compared.
 * @param {{env?:object, fetchImpl?:Function, onProgress?:Function, onDelta?:Function,
 *   stats?:object, sleep?:Function, now?:Function, signal?:AbortSignal, allowPaid?:boolean,
 *   tools?:object[], approve?:(ask:{tool:string,level:string,arg:string})=>Promise<boolean>,
 *   search?:(query:string, io:{signal?:AbortSignal})=>Promise<{query:string,results:object[]}>,
 *   skipped?:(id:string)=>boolean, runCode?:(code:string)=>Promise<{ok:boolean,out:string,error?:string}>}} io
 *   runCode runs a program with no access to anything and returns what it printed. Without it,
 *   models are not offered the choice and answer everything themselves.
 */
async function run(p, io = {}) {
  const env = io.env ?? process.env;
  const onProgress = io.onProgress ?? (() => {});
  const stats = io.stats ?? createStatsStore();
  const sleep = io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = io.now ?? (() => Date.now());
  const usage = { route: { in: 0, out: 0 }, work: { in: 0, out: 0 }, check: { in: 0, out: 0 } };
  const add = (who, r) => {
    usage[who].in += r?.inputTokens ?? 0;
    usage[who].out += r?.outputTokens ?? 0;
  };
  // Pictures attached to the question or earlier in the conversation. They go with the calls
  // that write the answer, to models that read pictures; the short calls around it (routing,
  // checking) read text only.
  const pictured = (p.images?.length ?? 0) > 0 || (Array.isArray(p.context) && p.context.some((m) => m?.images?.length));
  const withPictures = (payload) =>
    payload.action === "execute"
      ? { ...payload, images: p.images }
      : { ...payload, context: payload.context.map(({ images, ...m }) => m) };
  // The user's standing preferences go with the calls that write the answer, and no others.
  const preferences = String(p.instructions ?? "").trim().slice(0, providers.INSTRUCTIONS_CHARS);
  const withPreferences = (payload) =>
    preferences && payload.action === "execute" ? { ...payload, instructions: preferences } : payload;
  const request = (payload, extra = {}) =>
    providers.request(withPreferences(pictured ? withPictures(payload) : payload), {
      env,
      fetchImpl: io.fetchImpl,
      signal: io.signal,
      allowPaid: io.allowPaid === true,
      stream: true,
      ...extra,
    });
  if (String(p.text ?? "").length > QUESTION_CHARS)
    throw new Error(
      tr("질문과 첨부를 합쳐 {max}자까지 보낼 수 있습니다. 지금은 {now}자입니다.", {
        max: QUESTION_CHARS.toLocaleString("en-US"),
        now: p.text.length.toLocaleString("en-US"),
      }),
    );
  // The conversation so far, as much of it as goes with one question.
  const context = fitContext(p.context, p.text);
  // What the window shows while the answer is written: never the lines meant for the app.
  const shown = shownOnly(io.onDelta);

  // 1. Decide how to work, spending as little as possible on the decision.
  const depth = p.depth === "light" || p.depth === "deep" ? p.depth : "auto";
  // Light: the fast models first, in the order used for routing.
  const order = depth === "light" ? TRIAGE_ORDER : p.autoOrder;
  let plan = null;
  const byHeadings = depth === "light" ? null : splitByHeadings(p.text);
  // Light never splits, routes or computes: one short answer from one model.
  if (depth === "light") plan = { mode: "direct", effort: "low", routedBy: "mode" };
  // A question about a picture is one piece of work: its parts would not see the picture.
  else if (pictured) plan = { mode: "direct", effort: "mid", routedBy: "rules" };
  else if (byHeadings) plan = { mode: "split", effort: "high", ...byHeadings, routedBy: "rules" };
  else if (p.text.length < DIRECT_BELOW_CHARS && !p.text.trim().includes("\n"))
    plan = { mode: "direct", effort: "mid", routedBy: "rules" };
  // Too long to be looked at even by its shape: one piece of work.
  else if (numbered(p.text).length > TRIAGE_CHARS) plan = { mode: "direct", effort: "mid", routedBy: "rules" };
  // Anything else is looked at by a fast model, but nobody waits for that: see "2b" below.
  else plan = { mode: "direct", effort: "mid", routedBy: "pending" };
  // Deep: every part gets the most room to think, whatever the routing said.
  if (depth === "deep") plan.effort = "high";
  const announce = () =>
    onProgress({ stage: "plan", mode: plan.mode, effort: plan.effort, parts: plan.parts?.map((x) => x.title) });
  announce();

  const chain = team
    .workerChain(p.model, env, (await providers.status(env, io.fetchImpl ?? fetch)).ollama, stats)
    // With a picture, only models that read pictures take over from the chosen one.
    .filter((id) => !pictured || id === p.model || providers.seesImages(id));
  /** One piece of work with retries and the next model on failure. Returns the reply or throws. */
  // quiet: a second opinion works out of sight; only the first answer's progress is shown.
  const solve = async (id, title, prompt, { ctx = [], onDelta, models = chain, signal, quiet = false } = {}) => {
    const report = (state, extra = {}) => quiet || onProgress({ stage: "part", id, title, state, ...extra });
    // The model's own reasoning while it works: the last stretch only, a few times a second.
    let thoughtAt = 0;
    const onThinking = (text) => {
      if (quiet) return;
      const t = now();
      if (t - thoughtAt < 300) return;
      thoughtAt = t;
      onProgress({ stage: "think", id, text: String(text).slice(-THINK_TAIL) });
    };
    let last;
    let best = null;
    for (const [m, model] of models.entries()) {
      if (io.skipped?.(id)) break;
      if (m > 0) report("switch", { model, from: models[m - 1], reason: last?.reason ?? team.failureReason(last) });
      const r = await team.superviseModel(model, prompt, {
        call: (action, mdl, text, c, maxOutputTokens, timeoutMs) =>
          request(
            { action, model: mdl, text, context: c, maxOutputTokens },
            {
              timeoutMs,
              autoOrder: order,
              onDelta: m === 0 ? onDelta : undefined,
              onThinking,
              // Skipping one part stops only that part's request.
              signal: anySignal(io.signalFor?.(id) ?? io.signal, signal),
            },
          ),
        action: "execute",
        context: ctx,
        // A short answer to a long question can be right ("서울"); only an empty one is redone.
        minChars: 1,
        maxOutputTokens: EFFORT_OUTPUT[plan.effort],
        stats,
        sleep,
        now,
        report,
        onReply: (done) => add("work", done),
      });
      if (r.done) return { ...r.done, model: r.done.modelId ?? model };
      last = r.error;
      if (last?.stopped) throw last;
      if (r.partial && (!best || r.partial.text.length > best.text.length))
        best = { ...r.partial, incomplete: true, model };
    }
    if (best) return best;
    throw last ?? new Error(tr("실행 실패"));
  };

  /**
   * One piece of work, where the model may hand back a program instead of an answer. The program
   * is run and what it prints becomes the answer; if it fails it gets one fix, and after that the
   * model answers by itself.
   */
  const answer = async (id, title, prompt, opts = {}) => {
    if (!io.runCode || plan.effort === "low") return solve(id, title, prompt, opts);
    const offered = `${prompt}\n\n${CODE_NOTE}`;
    let done = await solve(id, title, offered, opts);
    let code = runnable(done.text);
    if (!code || done.incomplete) return done;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (io.skipped?.(id)) return done;
      if (!opts.quiet) onProgress({ stage: "part", id, title, state: "computing", model: done.model });
      let ran;
      try {
        ran = await io.runCode(code);
      } catch (error) {
        ran = { ok: false, out: "", error: String(error?.message ?? error) };
      }
      if (ran?.ok && String(ran.out ?? "").trim())
        return {
          ...done,
          text: `${String(ran.out).trim()}\n\n${tr("계산에 쓴 프로그램:")}\n\n\`\`\`js\n${code.trim()}\n\`\`\``,
          computed: true,
          output: String(ran.out).trim(),
          code: code.trim(),
        };
      if (attempt === 1) break;
      const why = ran?.error ? String(ran.error).slice(0, 500) : tr("출력이 없습니다.");
      const again = await solve(
        id,
        title,
        `${offered}\n\n${tr("이전 프로그램:")}\n\`\`\`js\n${code.trim()}\n\`\`\`\n${tr("실행 결과:")} ${why}\n\n${CODE_FIX}`,
        opts,
      );
      const fixed = runnable(again.text);
      if (!fixed || again.incomplete) return again;
      done = again;
      code = fixed;
    }
    // The program never ran: answer without one.
    return solve(id, title, prompt, opts);
  };

  /**
   * Team (depth "deep"): two different models each write their own program for the same request,
   * at the same time. The same result twice is taken. If they differ, each is shown the other's
   * program and result once and asked to find which one does not do what the request says; the
   * same result after that is taken. Still apart, a third model settles it by majority, and with
   * no majority the first answer is kept and marked as not confirmed.
   * An answer that was not computed cannot be compared this way and is returned as it is.
   */
  const together = async (id, title, prompt, opts = {}) => {
    if (depth !== "deep") return answer(id, title, prompt, opts);
    const second = { ctx: opts.ctx, signal: opts.signal, quiet: true };
    // The model the first answer will most likely come from: the chosen one, or the first candidate.
    // With a picture, only a model that reads pictures can give the second opinion.
    const candidates = providers.autoCandidates(env, order, { images: pictured });
    const lead = chain[0] === "auto-free" ? candidates[0] : chain[0];
    const others = candidates.filter((m) => m !== lead);
    const ask = (model, text = prompt) =>
      answer(id, title, text, { ...second, models: [model] }).catch((error) => {
        if (error?.stopped) throw error;
        return null;
      });
    // The second opinion starts as soon as the first reply turns out to be a program, while that
    // program is still being written. A reply that is not a program is never asked for twice.
    const stop = new AbortController();
    let beside = null;
    const startBeside = () =>
      (beside ??= others[0]
        ? answer(id, title, prompt, { ...second, models: [others[0]], signal: anySignal(opts.signal, stop.signal) }).catch(() => null)
        : Promise.resolve(null));
    const watch = (text) => {
      if (!beside && PROGRAM_START.test(text)) startBeside();
      opts.onDelta?.(text);
    };
    let first;
    try {
      first = await answer(id, title, prompt, { ...opts, onDelta: watch });
    } catch (error) {
      stop.abort();
      throw error;
    }
    if (!first.computed) {
      stop.abort();
      return first;
    }
    // Only a different model's own program counts as a second opinion.
    const counts = (v) => v?.computed && v.model !== first.model;
    // The first result is in and the second is still being worked out: say what the wait is for.
    if (others[0] && !io.skipped?.(id)) onProgress({ stage: "part", id, title, state: "comparing", model: first.model });
    let other = await startBeside();
    let used = 1;
    if (!counts(other) && others[1] && !io.skipped?.(id)) {
      other = await ask(others[1]);
      used = 2;
    }
    // No other model could be asked, or none came back with a program of its own.
    if (!counts(other)) return { ...first, alone: true };
    let votes = [first, other];
    if (sameResult(first.output, other.output)) return { ...first, agreed: 2, of: 2 };

    // Apart: each sees the other's program once.
    if (!io.skipped?.(id)) {
      onProgress({ stage: "part", id, title, state: "reconciling", model: first.model });
      const again = await Promise.all(
        votes.map((mine, k) => ask(mine.model, `${prompt}\n\n${reconcileNote(mine, votes[1 - k])}`)),
      );
      votes = votes.map((v, k) => (again[k]?.computed ? { ...again[k], model: v.model } : v));
      if (sameResult(votes[0].output, votes[1].output)) return { ...votes[0], agreed: 2, of: 2, reconciled: true };
    }
    // Still apart: one more model, if there is one, and the majority wins.
    const third = others[used];
    if (third && !io.skipped?.(id)) {
      const tie = await ask(third);
      if (tie?.computed && !votes.some((v) => v.model === tie.model)) {
        const same = votes.filter((v) => sameResult(v.output, tie.output));
        if (same.length) return { ...same[0], agreed: 2, of: 3 };
        votes.push(tie);
      }
    }
    const shown = votes
      .slice(1)
      .map((v) => `- ${catalog.find((m) => m.id === v.model)?.name ?? v.model}: ${v.output.replace(/\s+/g, " ").slice(0, 300)}`)
      .join("\n");
    return {
      ...votes[0],
      text: `${votes[0].text}\n\n${tr("다른 모델의 프로그램은 다른 값을 냈습니다. 이 답은 확인되지 않았습니다.")}\n${shown}`,
      disputed: true,
      of: votes.length,
    };
  };

  /**
   * The same work, with tools when the model asks for them and the app has them (io.tools): an
   * internet search, opening a page. The model's request is one line; the app does it and asks
   * again with everything gathered so far. A small model rarely finds the answer in the first
   * result list, so it may read on, by number, a few times before it has to answer.
   */
  const usable = io.tools ?? (io.search ? [toolbox.searchWith(io.search)] : []);
  /**
   * A Korean question answered in Japanese, Chinese or English is asked once more, told which
   * language to write. `sent` is what the model read when it wrote the reply. The second reply is
   * taken only if it is in the right language; otherwise the first one stands.
   */
  const inLanguage = async (id, title, prompt, sent, reply, opts) => {
    if (reply.computed || reply.incomplete || io.skipped?.(id) || !drifted(prompt, reply.text)) return reply;
    onProgress({ stage: "part", id, title, state: "retry", model: reply.model, reason: "language" });
    opts.onDelta?.("");
    const again = await together(id, title, `${sent}\n\n${LANGUAGE_NOTE}`, opts).catch((error) => {
      if (error?.stopped) throw error;
      return null;
    });
    const usableReply = again && !again.incomplete && !drifted(prompt, again.text) && !toolbox.request(again.text, usable);
    return usableReply ? again : reply;
  };
  const researched = async (id, title, prompt, opts = {}) => {
    if (!usable.length) return inLanguage(id, title, prompt, prompt, await together(id, title, prompt, opts), opts);
    let reply = await together(id, title, `${prompt}\n\n${toolbox.offer(usable, new Date(now()))}`, opts);
    const gathered = [];
    const sources = [];
    const links = [];
    let searched;
    let opened;
    let failed = null;
    const done = new Set();
    for (let step = 0; step < MAX_TOOL_STEPS; step++) {
      const final = reply.incomplete || reply.computed;
      let asked = final ? null : toolbox.request(reply.text, usable);
      // It said it cannot look that up, or wrote about the search line instead of sending it:
      // the app searches with the question's own words.
      if (!asked && !final && step === 0 && toolbox.shouldHaveSearched(reply.text, usable)) {
        const words = toolbox.searchWords(prompt);
        if (words) asked = { tool: usable.find((t) => t.name === "search"), arg: words };
      }
      if (!asked || io.skipped?.(id)) break;
      // The same search again finds the same pages: it answers from them instead.
      const ask = `${asked.tool.name}:${asked.arg.toLowerCase().replace(/\s+/g, " ")}`;
      if (done.has(ask)) break;
      done.add(ask);
      const { tool } = asked;
      // A page asked for by number is shown by its address.
      const byNumber = /^\[?(\d{1,3})\]?$/.exec(asked.arg);
      const shown = (byNumber && links[Number(byNumber[1]) - 1]?.url) || asked.arg;
      onProgress({ stage: "part", id, title, state: tool.state, model: reply.model, query: shown });
      let got = null;
      try {
        if (await toolbox.permitted(tool, asked.arg, io))
          got = await tool.run(asked.arg, { signal: anySignal(io.signalFor?.(id) ?? io.signal, opts.signal), question: prompt, links, render: io.render });
      } catch (error) {
        if (opts.signal?.aborted || io.signal?.aborted) throw Object.assign(error, { stopped: true });
      }
      // The request line was streamed as if it were the answer: clear it before the real one.
      opts.onDelta?.("");
      const arg = got?.arg ?? asked.arg;
      const found = got?.sources ?? [];
      if (tool.name === "search") searched ??= { query: arg, sources: [] };
      else if (tool.name === "open") opened ??= { url: arg, sources: [] };
      (tool.name === "search" ? searched : tool.name === "open" ? opened : null)?.sources.push(...found);
      for (const x of found) if (!sources.some((y) => y.url === x.url)) sources.push(x);
      if (!found.length) {
        // Nothing gathered at all: answer without, and say it could not be checked.
        if (!gathered.length) {
          failed = tool;
          break;
        }
        gathered.push(`${tool.failed}`);
      } else gathered.push(toolbox.resultBlock(tool, arg, got.reference));
      for (let k = 0; k < gathered.length - 1 && gathered.join("").length > GATHERED_CHARS; k++)
        gathered[k] = `${gathered[k].slice(0, 1500)}\n…`;
      if (gathered.join("").length > GATHERED_CHARS) gathered[gathered.length - 1] = gathered.at(-1).slice(0, GATHERED_CHARS - 1600 * (gathered.length - 1));
      const left = MAX_TOOL_STEPS - step - 1;
      reply = await together(id, title, `${prompt}\n\n${toolbox.resultNote(gathered, usable, left)}`, opts);
    }
    const mark = { ...(searched && { searched }), ...(opened && { opened }) };
    // A request line left at the end of an answer is not part of it.
    const clean = (r) => (r.computed ? r : { ...r, text: toolbox.withoutRequestLine(r.text, usable) });
    if (failed) {
      const sent = `${prompt}\n\n${toolbox.failedNote(failed)}`;
      const plain = await inLanguage(id, title, prompt, sent, await together(id, title, sent, opts), opts);
      return { ...clean(plain), ...mark };
    }
    if (!gathered.length) return clean(await inLanguage(id, title, prompt, prompt, reply, opts));
    // Out of steps and still asking: it answers from what it has.
    const closing = `${prompt}\n\n${toolbox.resultNote(gathered, usable, 0)}`;
    if (!reply.incomplete && toolbox.request(reply.text, usable)) {
      opts.onDelta?.("");
      reply = await together(id, title, closing, opts);
    }
    reply = clean(await inLanguage(id, title, prompt, closing, reply, opts));
    if (!sources.length) return { ...reply, ...mark };
    // Each source keeps the number the model cited it by; links it saw but never read are left out.
    const nums = sources.map((x, k) => links.findIndex((l) => l.url === x.url) + 1 || k + 1);
    const inOrder = nums.every((n, k) => n === k + 1);
    const list = sources
      .map((x, k) => `${inOrder ? `${k + 1}.` : `- [${nums[k]}]`} [${x.title.replace(/[\[\]]/g, "")}](${x.url})`)
      .join("\n");
    return { ...reply, text: `${reply.text}\n\n${tr("찾아본 곳:")}\n\n${list}`, ...mark };
  };

  // 2b comes first when the request still has to be looked at: answering starts at once, and a
  // fast model reads the request at the same time. Measured on six everyday multi-line questions,
  // the look took 12 to 16 seconds and said "answer it directly" every time, while the answer
  // itself took 2 to 6: waiting for the look tripled the time to an answer. If the look says the
  // request is really several separate jobs, the answer under way is dropped and the parts start.
  let answered = null;
  if (plan.routedBy === "pending") {
    const early = new AbortController();
    const looking = new AbortController();
    const first = researched("answer", "", p.text, { ctx: context, onDelta: shown, signal: early.signal }).then(
      (done) => ({ who: "answer", done }),
      (error) => ({ who: "answer", error }),
    );
    const look = request(
      { action: "triage", model: "auto-free", text: numbered(p.text), context: [], maxOutputTokens: TRIAGE_OUTPUT },
      { autoOrder: TRIAGE_ORDER, timeoutMs: 60000, allowPaid: false, signal: anySignal(io.signal, looking.signal) },
    ).then(
      (r) => ({ who: "look", r }),
      (error) => ({ who: "look", error }),
    );
    let won = await Promise.race([first, look]);
    if (won.who === "answer") {
      // Answered before the look came back: there is nothing left to decide.
      looking.abort();
      plan.routedBy = "answered";
    } else {
      const routed = won.r ? readTriage(won.r.text, p.text) : null;
      if (won.r) add("route", won.r);
      plan.routedBy = won.r ? (won.r.modelId ?? "auto-free") : "fallback";
      if (routed?.mode === "split" && !io.signal?.aborted) {
        early.abort();
        await first;
        // Clear what was streamed so far; the parts take its place.
        io.onDelta?.("");
        plan = { ...routed, routedBy: plan.routedBy };
        if (depth === "deep") plan.effort = "high";
        announce();
      } else won = await first;
    }
    if (plan.mode === "direct") {
      if (won.error) throw won.error;
      answered = won.done;
    }
  }

  // 2a. Independent parts, at the same time. Each finished part is reported at once.
  if (plan.mode === "split") {
    const results = new Array(plan.parts.length);
    plan.parts.forEach((part, i) => onProgress({ stage: "part", id: `p${i + 1}`, title: part.title, state: "waiting" }));
    await pool(plan.parts, CONCURRENCY, async (part, i) => {
      const id = `p${i + 1}`;
      if (io.skipped?.(id)) {
        results[i] = { skipped: true };
        onProgress({ stage: "part", id, title: part.title, state: "skipped" });
        return;
      }
      try {
        const done = await researched(id, part.title, partPrompt(plan.shared, part), { ctx: context });
        results[i] = io.skipped?.(id) ? { skipped: true } : done;
        onProgress({
          stage: "part",
          id,
          title: part.title,
          state: results[i].skipped ? "skipped" : "done",
          model: done.model,
          text: results[i].skipped ? undefined : done.text,
          partial: !!done.incomplete,
        });
      } catch (error) {
        if (error?.stopped && !io.skipped?.(id)) throw error;
        results[i] = io.skipped?.(id)
          ? { skipped: true }
          : { error: error instanceof Error ? error.message : tr("실행 실패") };
        onProgress({
          stage: "part",
          id,
          title: part.title,
          state: results[i].skipped ? "skipped" : "failed",
          message: results[i].error,
        });
      }
    });
    const text = plan.parts
      .map((part, i) => {
        const r = results[i];
        const body = r.skipped
          ? `(${tr("건너뜀")})`
          : r.error
            ? `(${tr("실패: {error}", { error: r.error })})`
            : r.text;
        return `### ${part.title}\n\n${body}`;
      })
      .join("\n\n");
    onProgress({ stage: "done" });
    return {
      text,
      mode: "split",
      effort: plan.effort,
      depth,
      routedBy: plan.routedBy,
      parts: plan.parts.map((part, i) => ({
        title: part.title,
        model: results[i].model ?? null,
        failed: !!results[i].error,
        skipped: !!results[i].skipped,
        incomplete: !!results[i].incomplete,
        computed: !!results[i].computed,
        ...(results[i].agreed ? { agreed: results[i].agreed } : {}),
        ...(results[i].reconciled ? { reconciled: true } : {}),
        ...(results[i].disputed ? { disputed: true } : {}),
        ...(results[i].alone ? { alone: true } : {}),
        ...(results[i].searched ? { searched: results[i].searched } : {}),
        ...(results[i].opened ? { opened: results[i].opened } : {}),
      })),
      usage,
    };
  }

  // 2b. One answer.
  answered ??= await researched("answer", "", p.text, { ctx: context, onDelta: shown });
  onProgress({ stage: "done" });
  return {
    text: answered.text,
    mode: "direct",
    effort: plan.effort,
    depth,
    routedBy: plan.routedBy,
    model: answered.model,
    incomplete: !!answered.incomplete,
    computed: !!answered.computed,
    ...(answered.agreed ? { agreed: answered.agreed } : {}),
    ...(answered.reconciled ? { reconciled: true } : {}),
    ...(answered.disputed ? { disputed: true } : {}),
    ...(answered.alone ? { alone: true } : {}),
    ...(answered.searched ? { searched: answered.searched } : {}),
    ...(answered.opened ? { opened: answered.opened } : {}),
    check: null,
    usage,
  };
}

/**
 * The user's controls over one run: stop everything, skip one part, or finish now with the parts
 * that are done. Pass `signal`, `signalFor` and `skipped` to run().
 */
function createControl() {
  const all = new AbortController();
  const per = new Map();
  const skippedIds = new Set();
  let finishing = false;
  const of = (id) => {
    if (!per.has(id)) per.set(id, new AbortController());
    return per.get(id);
  };
  return {
    signal: all.signal,
    signalFor: (id) => AbortSignal.any([all.signal, of(id).signal]),
    skipped: (id) => finishing || skippedIds.has(id),
    skip: (id) => {
      skippedIds.add(id);
      of(id).abort();
    },
    finish: () => {
      finishing = true;
      for (const c of per.values()) c.abort();
    },
    stop: () => all.abort(),
  };
}

module.exports = { run, createControl, splitByHeadings, readTriage, partPrompt, runnable, sameResult, shownOnly, EFFORT_OUTPUT };
