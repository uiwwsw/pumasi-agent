// The right-hand panel: Pumasi first (who helped whom, with what), then a few tools that sit
// beside the conversation: reading a web page, and the pages answers were drawn from.
import React, { useEffect, useMemo, useState } from "react";
import { ExternalLink, Globe, Link2, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { t } from "./i18n";
import type { Bundle, Message } from "./domain";
import { GitHubMark } from "./github-mark";
import { PumasiMark } from "./pumasi-requests";

export type PanelTab = "pumasi" | "page" | "sources";

/** One exchange through Pumasi, as this device saw it. */
type Entry = {
  key: string;
  kind: "got" | "gave";
  by?: string;
  question: string;
  answer: string;
  /** The conversation it is in, for jumping there. Answers given are kept out of the list. */
  bundle?: string;
  /** got: the user's own rating. gave: the asker's rating, once the relay says. */
  rating?: 1 | -1;
  slot?: string;
};

/** What went through Pumasi on this device, newest first. */
function entriesOf(bundles: Bundle[]): Entry[] {
  const out: Entry[] = [];
  for (const b of bundles) {
    b.messages.forEach((m, i) => {
      if (m.role !== "assistant" || !m.from) return;
      const question = [...b.messages.slice(0, i)].reverse().find((x) => x.role === "user")?.text ?? b.title;
      if (b.pumasi)
        out.push({ key: m.id, kind: "gave", by: m.from.by, question, answer: m.text, slot: m.from.gave });
      else if (m.pumasi)
        out.push({ key: m.id, kind: "got", by: m.from.by, question, answer: m.text, bundle: b.id, rating: m.rating, slot: m.from.slot });
    });
  }
  return out.reverse();
}

const firstLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 120);

export function SidePanel({
  tab,
  onTab,
  onClose,
  bundles,
  messages,
  points,
  onProfile,
  onJump,
  onAsk,
}: {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  bundles: Bundle[];
  /** The conversation on screen, for the pages its answers used. */
  messages: Message[];
  points: { joined: boolean; credits?: number; account?: string; likes?: number; dislikes?: number } | null;
  onProfile: (login: string) => void;
  onJump: (bundleId: string) => void;
  /** Put a question about a page into the message box. */
  onAsk: (text: string) => void;
}) {
  const tabs: { id: PanelTab; name: string }[] = [
    { id: "pumasi", name: t("푸마시") },
    ...(window.auroraAI?.pumasi?.readPage ? [{ id: "page" as const, name: t("페이지") }] : []),
    { id: "sources", name: t("찾아본 곳") },
  ];
  return (
    <aside className="side-panel" aria-label={t("옆 패널")}>
      <div className="side-tabs" role="tablist">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => onTab(x.id)}
          >
            {x.name}
          </button>
        ))}
        <button className="icon-button" aria-label={t("옆 패널 닫기")} onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <div className="side-body">
        {tab === "pumasi" && <PumasiLog bundles={bundles} points={points} onProfile={onProfile} onJump={onJump} />}
        {tab === "page" && <PageReader onAsk={onAsk} />}
        {tab === "sources" && <Sources messages={messages} />}
      </div>
    </aside>
  );
}

function PumasiLog({
  bundles,
  points,
  onProfile,
  onJump,
}: {
  bundles: Bundle[];
  points: { joined: boolean; credits?: number; account?: string; likes?: number; dislikes?: number } | null;
  onProfile: (login: string) => void;
  onJump: (bundleId: string) => void;
}) {
  const [show, setShow] = useState<"got" | "gave">("got");
  const [open, setOpen] = useState<string | null>(null);
  // How the asker rated each answer this app gave, from the relay.
  const [given, setGiven] = useState<Record<string, 1 | -1 | 0>>({});
  useEffect(() => {
    let live = true;
    window.auroraAI?.pumasi?.given?.()
      .then((list) => live && setGiven(Object.fromEntries(list.map((a) => [a.slot, a.rating]))))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [bundles.length]);
  const all = useMemo(() => entriesOf(bundles), [bundles]);
  const list = all.filter((e) => e.kind === show);
  const counts = { got: all.filter((e) => e.kind === "got").length, gave: all.filter((e) => e.kind === "gave").length };
  return (
    <section className="pumasi-log">
      {points?.joined && (
        <p className="pumasi-log-summary">
          {points.account ? (
            <button type="button" className="pumasi-person" onClick={() => onProfile(points.account!)}>
              <GitHubMark />@{points.account}
            </button>
          ) : (
            <span>{t("로그인하지 않음")}</span>
          )}
          <span>{t("점수 {n}", { n: (points.credits ?? 0).toLocaleString() })}</span>
          <span className="pumasi-log-rating">
            <ThumbsUp size={13} aria-label={t("좋아요")} /> {(points.likes ?? 0).toLocaleString()}
            <ThumbsDown size={13} aria-label={t("싫어요")} /> {(points.dislikes ?? 0).toLocaleString()}
          </span>
        </p>
      )}
      <div className="pumasi-log-switch" role="tablist">
        <button type="button" role="tab" aria-selected={show === "got"} onClick={() => setShow("got")}>
          {t("받은 도움 {n}", { n: counts.got })}
        </button>
        <button type="button" role="tab" aria-selected={show === "gave"} onClick={() => setShow("gave")}>
          {t("내가 도운 것 {n}", { n: counts.gave })}
        </button>
      </div>
      {list.length === 0 ? (
        <p className="small-copy">
          {show === "got"
            ? t("아직 받은 도움이 없습니다. 답 아래의 “푸마시 하기”로 다른 사람에게 물어볼 수 있습니다.")
            : t("아직 도운 요청이 없습니다. 다른 사람의 요청은 화면 오른쪽 위에 카드로 뜹니다.")}
        </p>
      ) : (
        <ol className="pumasi-log-list">
          {list.map((e) => {
            const rating = e.kind === "got" ? e.rating : e.slot ? given[e.slot] : undefined;
            return (
              <li key={e.key} className={open === e.key ? "is-open" : ""}>
                <div className="pumasi-log-head">
                  {e.by ? (
                    <button type="button" className="pumasi-person" onClick={() => onProfile(e.by!)}>
                      <GitHubMark />@{e.by}
                    </button>
                  ) : (
                    <span className="pumasi-person">
                      <PumasiMark />
                      {t("이름 없는 이웃")}
                    </span>
                  )}
                  {rating === 1 && <ThumbsUp size={13} aria-label={t("좋아요")} className="is-rated" />}
                  {rating === -1 && <ThumbsDown size={13} aria-label={t("싫어요")} className="is-rated" />}
                </div>
                <button
                  type="button"
                  className="pumasi-log-question"
                  aria-expanded={open === e.key}
                  onClick={() => setOpen(open === e.key ? null : e.key)}
                >
                  {firstLine(e.question)}
                </button>
                {open === e.key && (
                  <div className="pumasi-log-detail">
                    <h4>{e.kind === "got" ? t("내 질문") : t("받은 요청")}</h4>
                    <p>{e.question}</p>
                    <h4>{e.kind === "got" ? t("받은 답") : t("내 앱이 보낸 답")}</h4>
                    <p>{e.answer}</p>
                    {e.bundle && (
                      <button type="button" className="text-button" onClick={() => onJump(e.bundle!)}>
                        {t("대화로 가기")}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** Read one public page and, if it is the one, ask about it in the conversation. */
function PageReader({ onAsk }: { onAsk: (text: string) => void }) {
  const [url, setUrl] = useState("");
  const [page, setPage] = useState<{ url: string; title: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const read = async (e: React.FormEvent) => {
    e.preventDefault();
    const bridge = window.auroraAI?.pumasi;
    if (!bridge?.readPage || !url.trim()) return;
    setReading(true);
    setError("");
    setPage(null);
    try {
      setPage(await bridge.readPage(url.trim()));
    } catch (err) {
      setError(String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      setReading(false);
    }
  };
  return (
    <section className="page-reader">
      <p className="small-copy">
        {t("공개된 웹 페이지 하나를 읽어 글만 보여 줍니다. 내 컴퓨터나 내부 네트워크 주소는 읽지 않습니다.")}
      </p>
      <form onSubmit={read}>
        <input
          type="text"
          inputMode="url"
          aria-label={t("페이지 주소")}
          placeholder="https://example.com/post"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          spellCheck={false}
        />
        <button type="submit" disabled={reading || !url.trim()}>
          <Globe size={14} />
          {reading ? t("읽는 중") : t("읽기")}
        </button>
      </form>
      {error && <p className="secret-warning" role="alert">{error}</p>}
      {page && (
        <article className="page-read">
          <h4>{page.title}</h4>
          <a href={page.url} target="_blank" rel="noreferrer">
            <ExternalLink size={13} />
            {t("브라우저로 열기")}
          </a>
          <p>{page.text.slice(0, 4000)}</p>
          <div className="page-ask">
            <button type="button" onClick={() => onAsk(t("{url} 이 페이지를 요약해 줘", { url: page.url }))}>
              {t("이 페이지 요약 요청")}
            </button>
            <button type="button" onClick={() => onAsk(`${page.url}\n`)}>
              {t("이 페이지에 대해 묻기")}
            </button>
          </div>
        </article>
      )}
    </section>
  );
}

/** Every page an answer in this conversation was drawn from. */
function Sources({ messages }: { messages: Message[] }) {
  const seen = new Map<string, { title: string; url: string; count: number }>();
  for (const m of messages)
    for (const s of m.sources ?? []) {
      const had = seen.get(s.url);
      seen.set(s.url, { title: s.title || s.url, url: s.url, count: (had?.count ?? 0) + 1 });
    }
  const list = [...seen.values()];
  return (
    <section className="sources">
      {list.length === 0 ? (
        <p className="small-copy">
          {t("답이 인터넷을 찾아보거나 페이지를 읽으면, 이 대화에서 쓴 곳이 여기에 모입니다.")}
        </p>
      ) : (
        <ol>
          {list.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer">
                <Link2 size={13} />
                <span>{s.title}</span>
              </a>
              <small>
                {new URL(s.url).hostname}
                {s.count > 1 ? ` · ${t("{n}번 씀", { n: s.count })}` : ""}
              </small>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
