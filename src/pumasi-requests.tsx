// Other users' Pumasi mode requests, shown as cards at the top right while they can be accepted.
import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { t } from "./i18n";
import { GitHubMark } from "./github-mark";

/** How long a request stays on screen for the user to accept. */
export const OFFER_MS = 30_000;
const POLL_MS = 5_000;
const IDLE_POLL_MS = 60_000;
const MAX_CARDS = 4;

type Card = {
  slotId: string;
  preview: string;
  /** The asker's GitHub name, when they showed it. */
  by?: string;
  until: number;
  phase: "offer" | "working" | "sent" | "failed";
  note?: string;
};

/** The app's icon, small, on anything that came through Pumasi mode. */
export function PumasiMark({ size = 14 }: { size?: number }) {
  return (
    <svg className="pumasi-mark" width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true">
      <rect x="18" y="18" width="988" height="988" rx="222" fill="currentColor" />
      <rect x="245" y="267" width="534" height="106" rx="53" fill="#fffdf6" />
      <rect x="203" y="651" width="618" height="106" rx="53" fill="#fffdf6" />
      <rect x="341" y="352" width="106" height="320" fill="#fffdf6" />
      <rect x="577" y="352" width="106" height="320" fill="#fffdf6" />
    </svg>
  );
}

const plain = (e: unknown) =>
  String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

export function PumasiRequests({
  onAnswered,
  onNeedLogin,
  onCount,
}: {
  /** The user accepted a request and their app sent an answer: show both in a chat of their own. */
  onAnswered: (done: { request: string; text: string; tokens: number; by?: string; slot?: string }) => void;
  /** Accepting needs a GitHub sign-in: open the place where the user signs in. */
  onNeedLogin?: () => void;
  /** How many requests are waiting, for the count in the sidebar. */
  onCount: (n: number) => void;
}) {
  // The web version only asks; it never shows other people's requests.
  const bridge = window.auroraAI?.pumasi?.askOnly ? undefined : window.auroraAI?.pumasi;
  const [cards, setCards] = useState<Card[]>([]);
  const [now, setNow] = useState(Date.now());
  const seen = useRef(new Set<string>());
  const busy = cards.some((c) => c.phase === "working");

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let watch = { joined: false, notify: false, at: 0 };
    let triedJoin = false;
    const round = async () => {
      let wait = IDLE_POLL_MS;
      try {
        // Whether to look at all is read again once a minute, so a switch in settings takes hold.
        if (Date.now() - watch.at >= IDLE_POLL_MS) {
          let st = await bridge.state();
          // A device that could help (it has a free key) joins by itself, so other people's
          // requests reach it. Nothing of its keys is used until the user accepts a request,
          // and turning the cards off in settings stops this.
          if (!st.joined && st.autoJoin && st.notify !== false && !triedJoin && Object.values(st.keys ?? {}).some(Boolean)) {
            triedJoin = true;
            st = await bridge.join("").catch(() => st);
          }
          watch = { joined: st.joined, notify: st.notify !== false, at: Date.now() };
        }
        if (watch.joined && !document.hidden) {
          const slots = await bridge.open(watch.notify);
          if (!alive) return;
          onCount(slots.length);
          if (watch.notify) {
            wait = POLL_MS;
            const fresh = slots.filter((s) => s.preview && !seen.current.has(s.slotId));
            for (const s of fresh) seen.current.add(s.slotId);
            // The app is open but not in front: say so through the system, once per request.
            if (fresh.length && !document.hasFocus())
              try {
                const note = new Notification(t("푸마시 요청이 왔습니다"), { body: String(fresh[0].preview).slice(0, 140) });
                note.onclick = () => window.focus();
              } catch {
                // No system notifications here: the card is still shown.
              }
            if (fresh.length)
              setCards((list) => [
                ...list,
                ...fresh.map((s) => ({
                  slotId: s.slotId,
                  preview: s.preview as string,
                  by: s.by,
                  until: Date.now() + OFFER_MS,
                  phase: "offer" as const,
                })),
              ]);
          }
        } else if (watch.joined && watch.notify) wait = POLL_MS;
      } catch {
        // The relay is unreachable: show nothing rather than an error nobody asked for.
      }
      if (alive) timer = setTimeout(round, wait);
    };
    void round();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [bridge]);

  // Offers leave when their time is up; results stay a little longer and then leave too.
  useEffect(() => {
    if (!cards.length) return;
    const id = setInterval(() => {
      const at = Date.now();
      setNow(at);
      setCards((list) => {
        const kept = list.filter((c) => c.phase === "working" || c.until > at);
        return kept.length === list.length ? list : kept;
      });
    }, 500);
    return () => clearInterval(id);
  }, [cards.length]);

  if (!bridge || !cards.length) return null;

  const patch = (slotId: string, next: Partial<Card>) =>
    setCards((list) => list.map((c) => (c.slotId === slotId ? { ...c, ...next } : c)));
  const drop = (slotId: string) => setCards((list) => list.filter((c) => c.slotId !== slotId));

  const accept = async (card: Card) => {
    if (busy) return;
    // Anyone may see a request; helping is for people signed in with GitHub.
    if (onNeedLogin && !(await bridge.state().catch(() => null))?.me?.account) return onNeedLogin();
    patch(card.slotId, { phase: "working" });
    try {
      const r = await bridge.help(card.slotId);
      patch(card.slotId, {
        phase: "sent",
        until: Date.now() + 6000,
        note: t("답을 보냈습니다. 점수 {n} 쌓임", { n: r.tokens.toLocaleString() }),
      });
      if (r.text) onAnswered({ request: r.request ?? card.preview, text: r.text, tokens: r.tokens, by: card.by, slot: r.slot });
    } catch (e) {
      patch(card.slotId, { phase: "failed", until: Date.now() + 10000, note: plain(e) });
    }
  };

  return (
    <aside className="pumasi-requests" aria-label={t("다른 사용자의 요청")} aria-live="polite">
      {cards.slice(-MAX_CARDS).map((c) => {
        const left = Math.max(0, Math.ceil((c.until - now) / 1000));
        return (
          <article className={`pumasi-request ${c.phase}`} key={c.slotId}>
            <header>
              {/* Who is asking: their GitHub id, or a neighbour who hid their name. */}
              {c.by ? (
                <strong className="pumasi-person">
                  <GitHubMark />@{c.by}
                </strong>
              ) : (
                <strong className="pumasi-person">
                  <PumasiMark />
                  {t("이름 없는 이웃")}
                </strong>
              )}
              {c.phase === "offer" && <span className="pumasi-request-left">{t("{n}초", { n: left })}</span>}
              {c.phase !== "working" && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("닫기")}
                  onClick={() => drop(c.slotId)}
                >
                  <X size={14} />
                </button>
              )}
            </header>
            <p className="pumasi-request-text">{c.preview}</p>
            {c.phase === "offer" && (
              <>
                <div className="pumasi-request-actions">
                  <button type="button" onClick={() => drop(c.slotId)}>
                    {t("넘기기")}
                  </button>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={busy}
                    title={t("내 앱이 내 무료 키로 풀어 답을 보냅니다.")}
                    onClick={() => void accept(c)}
                  >
                    {t("수락")}
                  </button>
                </div>
                <span
                  className="pumasi-request-clock"
                  style={{ animationDuration: `${OFFER_MS}ms` }}
                  aria-hidden="true"
                />
              </>
            )}
            {c.phase === "working" && (
              <p className="pumasi-request-note" role="status">
                {t("내 앱이 푸는 중입니다. 끝나면 바로 보냅니다.")}
              </p>
            )}
            {(c.phase === "sent" || c.phase === "failed") && (
              <p className="pumasi-request-note" role={c.phase === "failed" ? "alert" : "status"}>
                {c.note}
              </p>
            )}
          </article>
        );
      })}
    </aside>
  );
}
