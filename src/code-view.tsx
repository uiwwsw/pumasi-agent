// Code mode: a coding agent working in one folder. It looks around and reads on its own;
// every file change and command waits for the user's answer in the transcript.
import { Markdown } from "./markdown";
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUp,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  GitCompare,
  PanelRight,
  Search,
  ShieldQuestion,
  Square,
  SquareTerminal,
  Users,
  X,
} from "lucide-react";
import { t } from "./i18n";
import { diffLines } from "./code";
import { codeStore, type Item } from "./code-store";
import { stamp } from "./ask-progress";
import type { CodeEntry } from "./routing";


function Diff({ before, after }: { before: string; after: string }) {
  const d = diffLines(before, after);
  // Long unchanged stretches fold to one line, like a review tool.
  const rows: React.ReactNode[] = [];
  let run: string[] = [];
  const flush = (key: string) => {
    if (run.length > 6) {
      rows.push(
        <div className="diff-row same" key={`${key}-a`}>
          <span>{" "}</span>
          {run[0]}
        </div>,
        <div className="diff-fold" key={`${key}-f`}>
          {t("변경 없는 {count}줄", { count: run.length - 2 })}
        </div>,
        <div className="diff-row same" key={`${key}-b`}>
          <span>{" "}</span>
          {run[run.length - 1]}
        </div>,
      );
    } else
      run.forEach((text, i) =>
        rows.push(
          <div className="diff-row same" key={`${key}-${i}`}>
            <span>{" "}</span>
            {text}
          </div>,
        ),
      );
    run = [];
  };
  d.lines.forEach((l, i) => {
    if (l.kind === "same") return void run.push(l.text);
    flush(`s${i}`);
    rows.push(
      <div className={`diff-row ${l.kind}`} key={i}>
        <span>{l.kind === "add" ? "+" : "−"}</span>
        {l.text}
      </div>,
    );
  });
  flush("end");
  return <div className="diff">{rows}</div>;
}

/** The looks that follow each other from position n on. */
function toolRun(items: Item[], n: number) {
  const run: Extract<Item, { kind: "tool" }>[] = [];
  for (let k = n; k < items.length; k++) {
    const i = items[k];
    if (i.kind !== "tool") break;
    run.push(i);
  }
  return run;
}

/** What is happening right now, for the bold last line. */
function working(items: Item[], step: number, writing: boolean) {
  const last = items.at(-1);
  if (last?.kind === "edit" && last.state === "ask") return t("저장할지 답을 기다리는 중");
  if (last?.kind === "run" && last.state === "ask") return t("실행할지 답을 기다리는 중");
  if (last?.kind === "run" && last.state === "running") return t("명령을 실행하는 중");
  if (writing) return t("{step}단계 · 답을 쓰는 중", { step });
  return step ? t("{step}단계 · 다음 할 일을 정하는 중", { step }) : t("작업을 시작하는 중");
}

function counts(before: string, after: string) {
  const d = diffLines(before, after);
  return { added: d.added, removed: d.removed };
}

export function CodeWorkspace() {
  const code = typeof window === "undefined" ? undefined : window.auroraAI?.code;
  const { folder, chats, activeId, busyId, step, startedAt, draftReply, notice, editMode } = useSyncExternalStore(
    codeStore.subscribe,
    codeStore.get,
  );
  const chat = chats.find((c) => c.id === activeId && c.root === folder?.root) ?? null;
  const items = chat?.items ?? [];
  const totals = React.useMemo(() => {
    const sum = { added: 0, removed: 0 };
    for (const item of items) {
      if (item.kind !== "edit" || item.trimmed || (item.state !== "ask" && item.state !== "saved")) continue;
      const delta = counts(item.before, item.after);
      sum.added += delta.added;
      sum.removed += delta.removed;
    }
    return sum;
  }, [chat?.items]);
  // A request runs in one conversation; the others can be read meanwhile.
  const busy = !!busyId;
  const busyHere = busy && busyId === chat?.id;
  const [draft, setDraft] = useState("");
  const [panel, setPanel] = useState(false);
  const [tree, setTree] = useState<Record<string, CodeEntry[]>>({});
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{ path: string; text: string } | null>(null);
  const [previewError, setPreviewError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const [undoError, setUndoError] = useState("");
  // Panel view: the file tree, or what git sees as changed.
  const [panelView, setPanelView] = useState<"files" | "changes">("files");
  const [changes, setChanges] = useState<{ state: string; path: string }[] | null>(null);
  const [diffText, setDiffText] = useState<{ path: string; text: string } | null>(null);

  // The elapsed time on the working line counts up while a request runs.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!busyHere) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busyHere]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [items, busyHere, activeId]);
  // Another folder: the file panel starts over.
  useEffect(() => {
    setTree({});
    setOpen(new Set());
    setPreview(null);
    setChanges(null);
    setDiffText(null);
    if (folder && panel) void load("");
  }, [folder?.root]);

  if (!code)
    return (
      <div className="code-workspace">
        <div className="code-start">
          <p>{t("코드 모드는 데스크톱 앱에서 쓸 수 있습니다.")}</p>
        </div>
      </div>
    );

  const load = async (rel: string) => {
    try {
      const list = await code.list(rel);
      setTree((x) => ({ ...x, [rel]: list }));
    } catch {}
  };
  const chooseFolder = () => void codeStore.openFolder();
  const show = async (rel: string) => {
    setPanel(true);
    setPreviewError("");
    try {
      const f = await code.read(rel);
      setPreview({ path: rel, text: f.text });
    } catch (error) {
      setPreview(null);
      setPreviewError(error instanceof Error ? error.message : String(error));
    }
  };
  const togglePanel = () => {
    setPanelView("files");
    setPanel((v) => !v);
    if (!tree[""]) void load("");
  };
  const send = () => {
    const text = draft.trim();
    if (!text || busy || !folder) return;
    setDraft("");
    void codeStore.send(text);
  };
  const answer = (id: number, allow: boolean, kind: "edit" | "run", all = false) =>
    codeStore.answer(id, allow, kind, all);
  const undo = async (id: number) => {
    if (!chat) return;
    setUndoError("");
    try {
      await codeStore.undo(chat.id, id);
      if (panelView === "changes") void loadChanges();
    } catch (error) {
      setUndoError(error instanceof Error ? error.message : String(error));
    }
  };
  const loadChanges = async () => {
    setChanges(await code.gitStatus());
  };
  const showChanges = () => {
    setPanel(true);
    setPanelView("changes");
    setPreview(null);
    void loadChanges();
  };
  const showDiff = async (rel: string) => {
    setDiffText({ path: rel, text: await code.gitDiff(rel) });
  };

  const renderTree = (rel: string, depth: number): React.ReactNode =>
    (tree[rel] ?? []).map((e) => (
      <div key={e.path}>
        <button
          className={`tree-row ${preview?.path === e.path ? "active" : ""}`}
          style={{ paddingLeft: 8 + depth * 12 }}
          onClick={() => {
            if (!e.dir) return void show(e.path);
            const next = new Set(open);
            if (next.has(e.path)) next.delete(e.path);
            else {
              next.add(e.path);
              if (!tree[e.path]) void load(e.path);
            }
            setOpen(next);
          }}
        >
          {e.dir ? (
            open.has(e.path) ? <ChevronDown size={13} /> : <ChevronRight size={13} />
          ) : (
            <span className="tree-gap" />
          )}
          {e.dir ? <Folder size={14} /> : <FileText size={14} />}
          <span>{e.name}</span>
        </button>
        {e.dir && open.has(e.path) && renderTree(e.path, depth + 1)}
      </div>
    ));

  return (
    <div className={`code-workspace ${panel && folder ? "with-panel" : ""}`}>
      <div className="code-main">
        <div className="code-bar">
          <button className="folder-chip" onClick={chooseFolder} title={folder?.root}>
            <FolderOpen size={14} />
            {folder ? folder.name : t("폴더 열기")}
          </button>
          {folder && editMode && (
            <button
              className="ghost-button edit-mode-button"
              title={
                editMode === "all"
                  ? t("파일 변경을 묻지 않고 저장합니다. 눌러서 매번 묻기로 바꿉니다.")
                  : t("파일을 고칠 때마다 저장할지 묻습니다. 눌러서 묻지 않고 저장으로 바꿉니다.")
              }
              onClick={() => codeStore.setEditMode(editMode === "all" ? "ask" : "all")}
            >
              {editMode === "all" ? <CheckCheck size={14} /> : <ShieldQuestion size={14} />}
              {editMode === "all" ? t("묻지 않고 저장") : t("고칠 때마다 묻기")}
            </button>
          )}
          {folder && code.canRun !== false && (
            <button className="ghost-button code-changes-button" onClick={showChanges}>
              <GitCompare size={14} />
              {t("변경 사항")}
            </button>
          )}
          {folder && (
            <button
              className="icon-button"
              aria-label={t("파일 패널 전환")}
              aria-pressed={panel}
              onClick={togglePanel}
            >
              <PanelRight size={16} />
            </button>
          )}
        </div>
        {notice && <div className="code-error code-notice">{notice}</div>}
        <div className="code-transcript">
          {!folder ? (
            <div className="code-start">
              <h2>{t("작업할 폴더를 고르세요")}</h2>
              <button className="primary-button" onClick={chooseFolder}>
                <FolderOpen size={15} />
                {t("폴더 열기")}
              </button>
              {code.canRun === false && (
                <p className="code-note">
                  {t("웹에서는 고른 폴더의 파일을 읽고 고칩니다. 명령을 돌려 확인하는 일은 설치 앱에서 합니다.")}
                </p>
              )}
            </div>
          ) : !items.length ? (
            <div className="code-start">
              {editMode ? (
                <h2>{t("{name}에서 무엇을 할까요?", { name: folder.name })}</h2>
              ) : (
                <>
                  <h2>{t("{name}의 파일을 고칠 때 어떻게 할까요?", { name: folder.name })}</h2>
                  <div className="edit-mode-choice">
                    <button onClick={() => codeStore.setEditMode("ask")}>
                      <strong>{t("고칠 때마다 묻기")}</strong>
                      <span>{t("바꿀 내용을 먼저 보여 주고, 저장하라고 하면 저장합니다.")}</span>
                    </button>
                    <button onClick={() => codeStore.setEditMode("all")}>
                      <strong>{t("묻지 않고 저장")}</strong>
                      <span>{t("알아서 고치고 저장합니다. 바꾼 내용은 대화에 남고 하나씩 되돌릴 수 있습니다.")}</span>
                    </button>
                  </div>
                  <p className="code-note">
                    {code.canRun === false
                      ? t("이 폴더에 대한 선택은 기억해 두고, 위에서 언제든 바꿀 수 있습니다.")
                      : t("명령 실행은 어느 쪽이든 매번 묻습니다. 이 폴더에 대한 선택은 기억해 두고, 위에서 언제든 바꿀 수 있습니다.")}
                  </p>
                </>
              )}
              {busy && <p className="code-note">{t("다른 대화에서 작업 중입니다. 끝나면 여기서 요청할 수 있습니다.")}</p>}
            </div>
          ) : (
            <div className="code-items">
              {items.map((i, n) =>
                i.kind === "user" ? (
                  <div className="code-user" key={n}>
                    {i.text}
                  </div>
                ) : i.kind === "say" ? (
                  <div className="code-say" key={n}>
                    <Markdown text={i.text} />
                  </div>
                ) : i.kind === "tool" ? (
                  // Looks that follow each other read as one log: a time column, one line each.
                  items[n - 1]?.kind === "tool" ? null : (
                    <div className="ask-progress code-log" key={n}>
                      <ol className="work-log">
                        {toolRun(items, n).map((tool, k) => (
                          <li key={k}>
                            <time>{tool.at === undefined ? "" : stamp(tool.at)}</time>
                            {tool.tool === "read" && tool.path ? (
                              <button className="work-log-text code-log-open" onClick={() => show(tool.path!)}>
                                {tool.label}
                              </button>
                            ) : (
                              <span className="work-log-text">{tool.label}</span>
                            )}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )
                ) : i.kind === "error" ? (
                  <div className="code-error" key={n}>
                    {i.text}
                  </div>
                ) : i.kind === "note" ? (
                  <div className="code-note" key={n}>
                    {i.text}
                  </div>
                ) : i.kind === "edit" ? (
                  <div className={`code-card ${i.state}`} key={n}>
                    <div className="code-card-head">
                      <strong>{i.path}</strong>
                      <span>
                        {i.trimmed
                          ? ""
                          : i.before
                          ? (() => {
                              const c = counts(i.before, i.after);
                              return `+${c.added} −${c.removed}`;
                            })()
                          : t("새 파일")}
                      </span>
                    </div>
                    {i.trimmed ? (
                      <p className="code-note">{t("내용이 길어 저장된 대화에는 남기지 않았습니다.")}</p>
                    ) : (
                      <Diff before={i.before} after={i.after} />
                    )}
                    <div className="code-card-foot">
                      {i.state === "ask" ? (
                        <>
                          <button className="primary-button" onClick={() => answer(i.id, true, "edit")}>
                            {t("저장")}
                          </button>
                          <button className="ghost-button" onClick={() => answer(i.id, false, "edit")}>
                            {t("거절")}
                          </button>
                          <button
                            className="ghost-button"
                            title={t("이번 요청에서 나오는 파일 변경을 묻지 않고 저장합니다. 명령은 계속 묻습니다.")}
                            onClick={() => answer(i.id, true, "edit", true)}
                          >
                            {t("이번 요청 모두 저장")}
                          </button>
                        </>
                      ) : i.state === "saved" ? (
                        <>
                          <span>{t("저장했습니다")}</span>
                          {!i.old && (
                            <button className="ghost-button" onClick={() => void undo(i.id)}>
                              {t("되돌리기")}
                            </button>
                          )}
                        </>
                      ) : (
                        <span>{i.state === "undone" ? t("되돌렸습니다") : t("거절했습니다")}</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className={`code-card ${i.state}`} key={n}>
                    <div className="code-card-head">
                      <SquareTerminal size={14} />
                      <code>{i.command}</code>
                    </div>
                    {i.output !== undefined && <pre className="code-output">{i.output || " "}</pre>}
                    <div className="code-card-foot">
                      {i.state === "ask" ? (
                        <>
                          <button className="primary-button" onClick={() => answer(i.id, true, "run")}>
                            {t("실행")}
                          </button>
                          <button className="ghost-button" onClick={() => answer(i.id, false, "run")}>
                            {t("거절")}
                          </button>
                        </>
                      ) : (
                        <span>
                          {i.state === "running"
                            ? t("실행 중…")
                            : i.state === "declined"
                              ? code.canRun === false
                                ? t("웹에서는 명령을 실행하지 않습니다")
                                : t("거절했습니다")
                              : t("종료 코드 {code}", { code: String(i.code ?? "—") })}
                        </span>
                      )}
                    </div>
                  </div>
                ),
              )}
              {undoError && <div className="code-error">{undoError}</div>}
              {busyHere && draftReply && (
                <div className="code-say streaming">
                  <Markdown text={draftReply} />
                </div>
              )}
              {busyHere && (
                <div className="ask-progress code-log" role="status" aria-live="polite">
                  <div className="ask-headline">
                    <time className="ask-elapsed">{stamp(now - startedAt)}</time>
                    <span className="ask-headline-text">
                      <span>{working(items, step, !!draftReply)}</span>
                    </span>
                  </div>
                </div>
              )}
              <div ref={end} />
            </div>
          )}
        </div>
        {folder && (editMode || items.length > 0) && (
          <div className="code-composer">
            {totals.added + totals.removed > 0 && (
              <small className="code-note">{t("이 대화의 저장·검토 중인 변경 누계 · +{added} −{removed}", totals)}</small>
            )}
            <div className="composer">
              <textarea
                aria-label={t("요청")}
                placeholder={t("할 일을 적으세요")}
                value={draft}
                maxLength={20000}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <div className="composer-toolbar">
                <div className="model-control">
                  <span>{t("자동")}</span>
                </div>
                <button
                  type="button"
                  className="together-toggle"
                  disabled
                  title={t("코드 모드에서는 아직 푸마시를 쓸 수 없습니다.")}
                >
                  <Users size={14} />
                  {t("푸마시")}
                </button>
                {busy ? (
                  <button className="send-button" aria-label={t("중지")} onClick={() => codeStore.stop()}>
                    <Square size={13} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    className="send-button"
                    aria-label={t("보내기")}
                    disabled={!draft.trim()}
                    onClick={() => void send()}
                  >
                    <ArrowUp size={19} />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      {panel && folder && (
        <aside className="code-panel" aria-label={t("파일")}>
          <div className="code-panel-tabs" role="tablist">
            <button
              role="tab"
              aria-selected={panelView === "files"}
              onClick={() => {
                setPanelView("files");
                if (!tree[""]) void load("");
              }}
            >
              {t("파일")}
            </button>
            {code.canRun !== false && (
              <button role="tab" aria-selected={panelView === "changes"} onClick={showChanges}>
                {t("변경 사항")}
              </button>
            )}
          </div>
          {panelView === "changes" ? (
            <div className="code-changes">
              {changes === null ? (
                <p className="code-note">{t("git 저장소가 아니거나 git을 찾지 못했습니다.")}</p>
              ) : !changes.length ? (
                <p className="code-note">{t("바뀐 파일이 없습니다.")}</p>
              ) : (
                changes.map((c) => (
                  <button
                    key={c.path}
                    className={`tree-row ${diffText?.path === c.path ? "active" : ""}`}
                    onClick={() => void showDiff(c.path)}
                  >
                    <span className="git-state">{c.state.trim() || "·"}</span>
                    <span>{c.path}</span>
                  </button>
                ))
              )}
              {diffText && (
                <pre className="code-diff-text">
                  {diffText.text
                    ? diffText.text.split("\n").map((l, k) => (
                        <div
                          key={k}
                          className={
                            l.startsWith("+") && !l.startsWith("+++")
                              ? "add"
                              : l.startsWith("-") && !l.startsWith("---")
                                ? "del"
                                : l.startsWith("@@")
                                  ? "hunk"
                                  : undefined
                          }
                        >
                          {l || " "}
                        </div>
                      ))
                    : t("이 파일은 git이 아직 추적하지 않아 비교할 이전 내용이 없습니다.")}
                </pre>
              )}
            </div>
          ) : (
          <>
          <div className="code-tree">{renderTree("", 0)}</div>
          <div className="code-preview">
            {preview ? (
              <>
                <div className="code-preview-head">
                  <span>{preview.path}</span>
                  <button className="icon-button" aria-label={t("닫기")} onClick={() => setPreview(null)}>
                    <X size={14} />
                  </button>
                </div>
                <pre>
                  {preview.text.split("\n").map((l, i) => (
                    <div key={i}>
                      <span>{i + 1}</span>
                      {l}
                    </div>
                  ))}
                </pre>
              </>
            ) : previewError ? (
              <p className="code-error">{previewError}</p>
            ) : null}
          </div>
          </>
          )}
        </aside>
      )}
    </div>
  );
}
