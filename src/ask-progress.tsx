// What the app is doing while it answers: only things that are actually happening, with the
// controls to skip a part or finish with what is done. No percentages and no made-up status.
import React, { useEffect, useState } from "react";
import { t } from "./i18n";
import { modelById, type AskProgress, type AskResult } from "./routing";
import type { TrailStep } from "./domain";
import { ModelToken } from "./crew";

export type AskPart = {
  id: string;
  title: string;
  state: Extract<AskProgress, { stage: "part" }>["state"];
  model?: string;
  /** While searching: the words being searched for. */
  query?: string;
  from?: string;
  reason?: string;
  startedAt?: number;
  text?: string;
  message?: string;
  /** The last stretch of the model's own reasoning, when it sends any. */
  thinking?: string;
};
/** One finished step of the work, in the order it happened. */
export type LogStep = {
  /** Milliseconds after the request was sent. */
  at: number;
  /** Which piece of work and which state this row came from, e.g. "answer:searching". */
  key: string;
  text: string;
  note?: string;
  model?: string;
};
export type AskRun = {
  stage: "start" | "route" | "work" | "check" | "revise";
  /** What has happened so far. Only real events: nothing is added to fill a quiet stretch. */
  log: LogStep[];
  mode?: AskResult["mode"];
  parts: AskPart[];
  checker?: string;
  /** The single answer when the work is not split. */
  answer?: AskPart;
  startedAt: number;
};
export const emptyRun = (): AskRun => ({ stage: "start", parts: [], log: [], startedAt: Date.now() });
/** Several models worked on it together: split between them, or one solving and one checking. */
export const modeName = () => t("푸마시");
/** After this long without an answer, asking another user for help is offered. */
export const SLOW_MS = 45_000;

/** The log row an event leaves behind, or null for an event that is not a step of its own. */
function logStep(e: AskProgress, log: LogStep[]): Omit<LogStep, "at"> | null {
  if (e.stage === "plan")
    return e.mode === "split" && e.parts?.length
      ? { key: "plan:split", text: t("{n}개로 나눠 풀기로 함", { n: e.parts.length }) }
      : null;
  if (e.stage !== "part") return null;
  const whole = e.id === "answer";
  const key = `${e.id}:${e.state}`;
  // The same state reported again straight away is the same step.
  if (log.at(-1)?.key === key && e.state === "running") return null;
  // A part's own row in the list already says who has it; only the single answer logs that.
  const text =
    e.state === "running"
      ? whole && e.model
        ? // Asked again: say why, when the step before it tells.
          ["answer:searching", "answer:reading"].includes(log.at(-1)?.key ?? "")
          ? t("찾은 내용으로 {model}에게 다시 물음", { model: name(e.model) })
          : log.some((s) => s.key === key)
            ? t("{model}에게 다시 물음", { model: name(e.model) })
            : t("{model}에게 물음", { model: name(e.model) })
        : ""
      : e.state === "switch"
        ? t("{why} {model}(으)로 넘김", { why: why(e.reason), model: name(e.model) })
        : e.state === "retry"
          ? t("{why} 다시 물음", { why: why(e.reason) })
          : e.state === "computing"
            ? t("{model}이(가) 쓴 프로그램을 실행함", { model: name(e.model) })
            : e.state === "searching"
              ? t("인터넷에서 찾음")
              : e.state === "reading"
                ? t("페이지를 읽음")
              : e.state === "comparing"
                ? t("다른 모델이 따로 푼 답과 맞춰 봄")
              : e.state === "reconciling"
                ? t("두 모델의 답이 달라 서로의 풀이를 보고 다시 풂")
                : "";
  if (!text) return null;
  return {
    key,
    text: whole ? text : `${e.title} · ${text}`,
    ...(e.state === "searching" && e.query ? { note: `“${e.query}”` } : {}),
    ...(e.state === "reading" && e.query ? { note: e.query } : {}),
    ...(e.model ? { model: e.model } : {}),
  };
}

/** Fold one progress event into the run shown on screen. */
export function applyProgress(before: AskRun, e: AskProgress, now = Date.now()): AskRun {
  const step = logStep(e, before.log);
  const last = before.log.at(-1);
  // The same thing reported twice in a row is one step.
  const run =
    step && !(last && last.key === step.key && last.text === step.text && last.note === step.note)
      ? { ...before, log: [...before.log, { ...step, at: Math.max(0, now - before.startedAt) }] }
      : before;
  if (e.stage === "route") return { ...run, stage: "route" };
  if (e.stage === "plan") return { ...run, stage: "work", mode: e.mode };
  if (e.stage === "check") return { ...run, stage: "check", checker: e.model };
  if (e.stage === "revise") return { ...run, stage: "revise" };
  if (e.stage === "think") {
    if (e.id === "answer")
      return run.answer ? { ...run, answer: { ...run.answer, thinking: e.text } } : run;
    return {
      ...run,
      parts: run.parts.map((p) => (p.id === e.id ? { ...p, thinking: e.text } : p)),
    };
  }
  if (e.stage !== "part") return run;
  const found = e.id === "answer" ? run.answer : run.parts.find((p) => p.id === e.id);
  const next: AskPart = {
    ...(found ?? { id: e.id, title: e.title, state: e.state }),
    ...Object.fromEntries(Object.entries(e).filter(([k, v]) => k !== "stage" && v !== undefined)),
    // A new try starts clean: no reason left over from the last one.
    ...(e.state === "running" ? { reason: undefined, from: undefined, thinking: undefined } : {}),
  } as AskPart;
  if (e.id === "answer") return { ...run, answer: next };
  return {
    ...run,
    parts: found ? run.parts.map((p) => (p.id === e.id ? next : p)) : [...run.parts, next],
  };
}

const name = (id?: string) => (id ? (modelById(id)?.name ?? id) : "");
export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? t("{s}초", { s }) : t("{m}분 {s}초", { m: Math.floor(s / 60), s: s % 60 });
};
/** Elapsed time as it reads in a log: 0:07, 1:32. */
export const stamp = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
function why(reason?: string) {
  if (reason === "timeout") return t("응답이 없어");
  if (reason === "rate-limit") return t("한도에 걸려");
  if (reason === "server" || reason === "network") return t("연결이 끊겨");
  if (reason === "empty") return t("빈 답이 와서");
  if (reason === "truncated") return t("답이 잘려서");
  if (reason === "language") return t("답이 다른 언어로 와서");
  return t("문제가 생겨");
}
function partLine(p: AskPart, now: number) {
  if (p.state === "waiting") return t("차례를 기다리는 중");
  if (p.state === "done") return t("끝남 · {model}", { model: name(p.model) });
  if (p.state === "skipped") return t("건너뜀");
  if (p.state === "failed") return t("실패");
  if (p.state === "switch")
    return t("{why} {model}(으)로 넘김", { why: why(p.reason), model: name(p.model) });
  if (p.state === "retry") return t("{why} 다시 묻는 중", { why: why(p.reason) });
  if (p.state === "computing") return t("프로그램을 실행하는 중");
  if (p.state === "searching") return t("인터넷에서 찾는 중");
  if (p.state === "reading") return t("페이지를 읽는 중");
  if (p.state === "comparing") return t("다른 모델이 따로 푼 답을 기다리는 중");
  if (p.state === "reconciling") return t("답이 달라 서로의 풀이를 보고 다시 푸는 중");
  return t("{model} · {time}", { model: name(p.model), time: clock(now - (p.startedAt ?? now)) });
}

/** The last lines of a model's reasoning, as plain text. */
const lastThought = (text?: string) => (text ?? "").replace(/\s+/g, " ").trim().slice(-220);

export function AskProgressView({
  run,
  writing,
  onSkip,
  onFinish,
  onHelp,
}: {
  run: AskRun;
  /** The answer has started to appear below. */
  writing: boolean;
  onSkip: (id: string) => void;
  onFinish: () => void;
  /** Offered once the wait is long: Pumasi mode, a request to other users. */
  onHelp?: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const done = run.parts.filter((p) => p.state === "done").length;
  const open = run.parts.filter((p) => !["done", "skipped", "failed"].includes(p.state)).length;
  const a = run.answer;
  const single =
    a?.state === "switch"
      ? t("{why} {model}(으)로 넘김", { why: why(a.reason), model: name(a.model) })
      : a?.state === "retry"
        ? t("{why} 다시 묻는 중", { why: why(a.reason) })
        : a?.state === "computing"
          ? t("{model}이(가) 쓴 프로그램을 실행하는 중", { model: name(a.model) })
          : a?.state === "comparing"
          ? t("다른 모델이 따로 푼 답을 기다리는 중")
          : a?.state === "reconciling"
          ? t("답이 달라 서로의 풀이를 보고 다시 푸는 중")
          : a?.state === "searching"
          ? t("인터넷에서 찾는 중: {query}", { query: a.query ?? "" })
          : a?.state === "reading"
          ? t("페이지를 읽는 중: {query}", { query: a.query ?? "" })
          : writing
          ? a?.model
            ? t("{model}이(가) 답을 쓰는 중", { model: name(a.model) })
            : t("답을 쓰는 중")
          : a?.model
            ? t("{model}이(가) 생각하는 중", { model: name(a.model) })
            : t("답할 모델을 부르는 중");
  const headline =
    run.stage === "route"
      ? t("어떻게 풀지 정하는 중")
      : run.stage === "check"
        ? t("{model}이(가) 답을 검수하는 중", { model: name(run.checker) })
        : run.stage === "revise"
          ? t("검수에서 나온 지적을 반영해 고치는 중")
          : run.mode === "split"
            ? t("{total}개로 나눠 푸는 중 · {done}개 끝남", { total: run.parts.length, done })
            : single;
  const together = run.mode === "split" || run.mode === "roles";
  const thought = run.mode === "split" || writing ? "" : lastThought(a?.thinking);
  // The step under way is the headline below; the log above it holds what is already behind.
  const current = run.mode === "split" ? "" : `answer:${a?.state}`;
  const past = run.log.at(-1)?.key === current ? run.log.slice(0, -1) : run.log;
  return (
    <div className="ask-progress" role="status" aria-live="polite">
      {past.length > 0 && (
        <ol className="work-log">
          {past.map((s, i) => (
            <li key={i}>
              <time>{stamp(s.at)}</time>
              <span className="work-log-text">
                {s.text}
                {s.note && <span className="work-log-note">{s.note}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="ask-headline">
        <time className="ask-elapsed">{stamp(now - run.startedAt)}</time>
        <span className="ask-headline-text">
          {together && <span className="mode-chip">{modeName()}</span>}
          {run.mode !== "split" && (run.stage === "check" ? run.checker : a?.model) && (
            <ModelToken id={run.stage === "check" ? run.checker : a?.model} />
          )}
          <span>{headline}</span>
        </span>
        {run.mode === "split" && done > 0 && open > 0 && (
          <button type="button" onClick={onFinish}>
            {t("지금까지로 마무리")}
          </button>
        )}
      </div>
      {thought && (
        // The model's own notes while it works: there for the curious, out of the way otherwise.
        <details className="ask-thought">
          <summary>{t("생각 보기")}</summary>
          <p>{thought}</p>
        </details>
      )}
      {run.mode === "split" && (
        <ol>
          {run.parts.map((p) => (
            <li key={p.id} className={`is-${p.state}`}>
              <ModelToken id={p.model} />
              <span className="ask-part-title">
                {p.title}
                {p.state === "running" && p.thinking && (
                  <span className="ask-part-thought">{lastThought(p.thinking)}</span>
                )}
              </span>
              <span className="ask-part-state">{partLine(p, now)}</span>
              {!["done", "skipped", "failed"].includes(p.state) && (
                <button type="button" onClick={() => onSkip(p.id)}>
                  {t("건너뛰기")}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {onHelp && now - run.startedAt >= SLOW_MS && (
        <p className="ask-slow">
          {t("오래 걸리고 있습니다.")}
          <button type="button" onClick={onHelp}>
            {t("푸마시 하기")}
          </button>
        </p>
      )}
    </div>
  );
}

/** The parts that are already answered, in order, for showing before the rest are done. */
export const finishedText = (run: AskRun) =>
  run.parts
    .filter((p) => p.state === "done" && p.text)
    .map((p) => `### ${p.title}\n\n${p.text}`)
    .join("\n\n");

/** One quiet line under an answer saying how it was produced. */
export function howLine(r: AskResult): string {
  if (r.mode === "split") {
    const n = r.parts?.length ?? 0;
    const skipped = r.parts?.filter((p) => p.skipped).length ?? 0;
    const failed = r.parts?.filter((p) => p.failed).length ?? 0;
    const computed = r.parts?.filter((p) => p.computed).length ?? 0;
    const agreed = r.parts?.filter((p) => p.agreed).length ?? 0;
    const disputed = r.parts?.filter((p) => p.disputed).length ?? 0;
    const alone = r.parts?.filter((p) => p.alone).length ?? 0;
    return [
      r.depth === "deep" ? t("집중") : modeName(),
      t("{n}개로 나눠 풂", { n }),
      agreed ? t("{n}개는 두 모델의 답이 같음", { n: agreed }) : "",
      disputed ? t("{n}개는 확인되지 않음", { n: disputed }) : "",
      alone ? t("{n}개는 맞춰 볼 다른 모델의 답이 없었음", { n: alone }) : "",
      computed ? t("{n}개는 프로그램으로 계산", { n: computed }) : "",
      skipped ? t("{n}개 건너뜀", { n: skipped }) : "",
      failed ? t("{n}개 실패", { n: failed }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const model = name(r.model);
  if (r.mode === "roles" && r.check)
    return [
      modeName(),
      model,
      r.check.revised
        ? t("{model}의 검수를 반영해 고침", { model: name(r.check.model) })
        : r.check.verdict === "right"
          ? t("{model}이(가) 검수함", { model: name(r.check.model) })
          : t("{model}이(가) 검수했지만 확신하지 못함", { model: name(r.check.model) }),
    ].join(" · ");
  return [
    r.depth === "light" ? t("얕게") : r.depth === "deep" ? t("집중") : "",
    model,
    r.computed ? t("프로그램으로 계산") : "",
    r.searched ? t("인터넷 검색: {query}", { query: r.searched.query }) : "",
    r.opened ? t("페이지 읽음") : "",
    r.reconciled ? t("답이 달라 다시 풀었고 같아짐") : r.agreed ? t("모델 {n}개의 답이 같음", { n: r.agreed }) : "",
    r.disputed ? t("모델마다 답이 달라 확인되지 않음") : "",
    r.alone ? t("맞춰 볼 다른 모델의 답이 없었음") : "",
    // Focus compares computed answers only: say so when it had nothing to compare.
    r.depth === "deep" && !r.computed ? t("계산 문제가 아니어서 맞춰 보지 않음") : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The work log as it is kept with the answer. One step alone is not worth a list. */
export function logTrail(run: AskRun): TrailStep[] {
  if (run.log.length < 2) return [];
  return run.log.map((s) => ({
    label: s.note ? `${s.text} ${s.note}` : s.text,
    model: s.model ?? null,
    at: Math.floor(s.at / 1000),
  }));
}

/** Who did which part, kept with the answer. Nothing for an answer one model gave directly. */
export function trailOf(r: AskResult): TrailStep[] | undefined {
  if (r.mode === "split" && r.parts?.length)
    return r.parts.map((p) => ({
      label: p.title,
      model: p.model,
      note: p.skipped
        ? t("건너뜀")
        : p.failed
          ? t("실패")
          : p.incomplete
            ? t("답이 잘림")
            : p.disputed
              ? t("모델마다 답이 달라 확인되지 않음")
              : p.alone
                ? t("맞춰 볼 다른 모델의 답이 없었음")
              : p.agreed
                ? t("모델 {n}개의 답이 같음", { n: p.agreed })
                : p.computed
                  ? t("프로그램으로 계산")
                  : undefined,
    }));
  if (r.mode === "roles" && r.check)
    return [
      { label: t("풀이"), model: r.model },
      {
        label: t("검수"),
        model: r.check.model,
        note:
          r.check.verdict === "right"
            ? t("맞다고 봄")
            : r.check.verdict === "wrong"
              ? t("틀린 곳을 지적함")
              : t("확신하지 못함"),
      },
      ...(r.check.revised ? [{ label: t("지적을 반영해 다시 풀이"), model: r.model }] : []),
    ];
  return undefined;
}
