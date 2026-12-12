import React, { useEffect, useState } from "react";
import { t } from "./i18n";
import type {
  PumasiHost,
  PumasiState,
  PumasiSlot,
  PumasiProgress,
} from "./routing";
import { PUMASI_HOSTS } from "./routing";

const HOST_LABELS: Record<PumasiHost, string> = {
  nvidia: "NVIDIA",
  openrouter: "OpenRouter",
  groq: "Groq",
  google: "Gemini (Google AI Studio)",
};

/**
 * Sign in with GitHub, for a place that needs it before going on (asking, helping). Shows the
 * code to type on github.com while it waits, and calls onDone once signed in.
 */
export function GitHubSignIn({ reason, onDone }: { reason: string; onDone: () => void }) {
  const bridge = window.auroraAI?.pumasi;
  const [code, setCode] = useState("");
  const [uri, setUri] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  useEffect(
    () =>
      bridge?.onLoginCode?.((e) => {
        setCode(e.userCode);
        setUri(e.uri);
      }),
    [bridge],
  );
  if (!bridge) return null;
  const start = async () => {
    setError("");
    setWaiting(true);
    try {
      const st = await bridge.login();
      if (st.me?.account) onDone();
    } catch (e) {
      setError(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      setWaiting(false);
      setCode("");
    }
  };
  return (
    <div className="github-signin">
      <p>
        <strong>{reason}</strong>{" "}
        {t("로그인하면 요청과 답에 GitHub 아이디가 보이고, 여러 기기에서 같은 점수를 씁니다. 한 번 로그인하면 로그아웃하기 전까지 유지됩니다.")}
      </p>
      {waiting && code && (
        <p className="small-copy">
          {bridge.web ? t("아래 링크에서 GitHub에 이 코드를 입력하세요.") : t("브라우저에 열린 GitHub 화면에 아래 코드를 입력하세요.")}
          <code className="pumasi-login-code">{code}</code>
          {bridge.web && uri && (
            <a href={uri} target="_blank" rel="noreferrer">
              {t("GitHub에서 코드 입력하기")}
            </a>
          )}
        </p>
      )}
      {error && <p className="secret-warning" role="alert">{error}</p>}
      {waiting ? (
        <button type="button" onClick={() => void bridge.loginCancel()}>
          {t("그만두기")}
        </button>
      ) : (
        <button type="button" className="primary-button" onClick={() => void start()}>
          {t("GitHub로 로그인")}
        </button>
      )}
    </div>
  );
}

/** One thing that happened through Pumasi on this device, newest first. */
export type PumasiHistoryItem = { kind: "gave" | "got"; title: string };

/**
 * Pumasi. part "home" is the page the sidebar opens: points, the requests waiting, helping by
 * itself, signing in and what happened on this device. part "settings" is the rest: request
 * cards, opening at login, which keys may be lent, the daily limit and the relay address.
 */
export function PumasiPanel({
  part = "home",
  history = [],
  onSettings,
}: {
  part?: "home" | "settings";
  history?: PumasiHistoryItem[];
  onSettings?: () => void;
} = {}) {
  const bridge = window.auroraAI?.pumasi;
  const [state, setState] = useState<PumasiState | null>(null);
  const [slots, setSlots] = useState<PumasiSlot[]>([]);
  const [helping, setHelping] = useState(false);
  const [message, setMessage] = useState("");
  const [dailyCapValue, setDailyCapValue] = useState("");
  const [serverValue, setServerValue] = useState("");
  // Shown only after a relay refused to let this device join without one.
  const [needInvite, setNeedInvite] = useState(false);
  // Signing in with GitHub: the code to type on github.com while it waits.
  const [loginCode, setLoginCode] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  useEffect(() => bridge?.onLoginCode?.((e) => setLoginCode(e.userCode)), [bridge]);
  const handleLogin = async () => {
    if (!bridge) return;
    setMessage("");
    setSigningIn(true);
    try {
      setState(await bridge.login());
    } catch (e) {
      fail(e);
    } finally {
      setSigningIn(false);
      setLoginCode("");
    }
  };

  const fail = (e: unknown) =>
    setMessage(
      String((e as Error)?.message ?? e).replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        "",
      ),
    );

  useEffect(() => {
    if (!bridge) return;
    bridge.state().then(setState).catch(fail);
    const unsub = bridge.onProgress((e: PumasiProgress) => {
      if (e.state === "claimed") {
        setMessage(t("맡았습니다. 올린 사람의 작업을 기다리는 중"));
      } else if (e.state === "working") {
        setMessage(t("작업 처리 중"));
      } else if (e.state === "done") {
        setMessage(t("완료 · 토큰 {tokens}개 · 점수가 쌓였습니다", { tokens: e.tokens ?? 0 }));
        bridge.state().then(setState).catch(fail);
        bridge.open().then(setSlots).catch(fail);
      }
    });
    return () => unsub();
  }, [bridge]);

  useEffect(() => {
    if (!bridge || !state?.joined) return;
    bridge.open().then(setSlots).catch(fail);
  }, [bridge, state?.joined]);

  if (!bridge) {
    return (
      <p className="small-copy">
        {t("이 브라우저에서는 푸마시를 쓸 수 없습니다.")}
      </p>
    );
  }

  /** Join, with no invite unless the relay asked for one. Returns the new state, or null. */
  const join = async (invite = ""): Promise<PumasiState | null> => {
    try {
      const res = await bridge.join(invite);
      setState(res);
      setNeedInvite(false);
      return res;
    } catch (e) {
      if (/초대 코드|invite/i.test(String((e as Error)?.message ?? e)) && !invite) {
        setNeedInvite(true);
        setMessage(t("이 서버는 초대 코드가 있어야 가입할 수 있습니다."));
      } else fail(e);
      return null;
    }
  };

  const handleJoin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const code = form.elements.namedItem("invite") as HTMLInputElement;
    if (!code.value.trim()) return;
    if (await join(code.value.trim())) {
      setMessage(t("가입했습니다."));
      form.reset();
    }
  };

  // Turning it on is the whole setup: join if needed, and lend the free keys already connected
  // when none was picked yet.
  const handleAuto = async (on: boolean) => {
    setMessage("");
    try {
      if (!on) return setState(await bridge.update({ auto: false }));
      const now = state?.joined ? state : await join();
      if (!now) return;
      const have = PUMASI_HOSTS.filter((h) => now.keys[h]);
      if (!have.length)
        return setMessage(t("빌려줄 무료 키가 없습니다. 먼저 위에서 무료 키를 연결하세요."));
      const picked = have.some((h) => now.donate[h]);
      setState(
        await bridge.update({
          auto: true,
          ...(picked ? {} : { donate: Object.fromEntries(have.map((h) => [h, true])) }),
        }),
      );
    } catch (e) {
      fail(e);
    }
  };

  const handleDonateChange = async (host: PumasiHost, checked: boolean) => {
    try {
      const res = await bridge.update({
        donate: { ...state?.donate, [host]: checked },
      });
      setState(res);
    } catch (e) {
      fail(e);
    }
  };

  const handleDailyCapSave = async () => {
    const n = Number(dailyCapValue);
    if (!Number.isFinite(n) || n < 0) return;
    try {
      const res = await bridge.update({ dailyCap: n });
      setState(res);
      setMessage(t("저장했습니다."));
    } catch (e) {
      fail(e);
    }
  };

  const handleServerSave = async () => {
    try {
      const res = await bridge.update({ server: serverValue });
      setState(res);
      setMessage(t("저장했습니다."));
    } catch (e) {
      fail(e);
    }
  };

  const handleRefresh = async () => {
    try {
      const list = await bridge.open();
      setSlots(list);
    } catch (e) {
      fail(e);
    }
  };

  const handleHelp = async (slotId: string) => {
    if (helping) return;
    setHelping(true);
    try {
      await bridge.help(slotId);
      const [newState, newSlots] = await Promise.all([
        bridge.state(),
        bridge.open(),
      ]);
      setState(newState);
      setSlots(newSlots);
    } catch (e) {
      fail(e);
    } finally {
      setHelping(false);
    }
  };

  if (part === "home")
    return (
      <section className="pumasi-panel pumasi-home" aria-label={t("푸마시")}>
        <p className="pumasi-lead">
          {t("다른 사람의 앱이 내 질문을 풀어 주고, 내 앱은 다른 사람의 질문을 풉니다. 도운 만큼 점수가 쌓이고, 그 점수로 도움을 받습니다.")}
        </p>
        {state?.error && (
        <p className="secret-warning" role="alert">
          {state.error}
        </p>
      )}
        {state?.me && (
          <dl className="pumasi-numbers">
            <div>
              <dt>{t("내 점수")}</dt>
              <dd>{state.me.credits.toLocaleString()}</dd>
            </div>
            <div>
              <dt>{t("도와준 요청")}</dt>
              <dd>{state.me.helped.toLocaleString()}</dd>
            </div>
            <div>
              <dt>{t("도움받는 데 쓴 점수")}</dt>
              <dd>{state.me.used.toLocaleString()}</dd>
            </div>
          </dl>
        )}
        {state?.me && (
          <p className="small-copy">
            {(() => {
              const helped = state.me.helped;
              const nextMilestone = Math.floor(helped / 10) * 10 + 10;
              const remaining = nextMilestone - helped;
              return t("다음 목표: {next}회 도움 · {remaining}회 남음", { next: nextMilestone, remaining });
            })()}
          </p>
        )}
        {state?.me && (
          <p className="pumasi-ratings">
            {t("내가 해 준 답이 받은 평가: 좋아요 {up} · 싫어요 {down}", {
              up: (state.me.likes ?? 0).toLocaleString(),
              down: (state.me.dislikes ?? 0).toLocaleString(),
            })}
          </p>
        )}
      <label className="setting-row">
        <span>
          <strong>{t("자동으로 돕기")}</strong>
          <small>
            {bridge.canAuto === false
              ? t("설치 앱에서 켤 수 있습니다. 앱은 창을 닫아도 계속 도와 점수를 모읍니다. 웹에서는 화면에 뜨는 요청을 수락해 돕습니다.")
              : t("켜 두면 기다리는 요청을 알아서 풉니다. 창을 닫아도 앱을 끝내지 않으면 계속 돕습니다. 무료 키만 쓰고, 아래 하루 한도를 넘지 않습니다.")}
          </small>
        </span>
        <input
          type="checkbox"
          aria-label={t("자동으로 돕기")}
          checked={state?.auto === true}
          disabled={!state || !state.me?.account || bridge.canAuto === false}
          onChange={(e) => void handleAuto(e.target.checked)}
        />
      </label>
      {state && (
        <div className="setting-row pumasi-account">
          <span>
            <strong>{state.me?.account ? `@${state.me.account}` : t("GitHub로 로그인")}</strong>
            <small>
              {state.me?.account
                ? t("요청과 답에 이 이름이 보이고, 점수는 로그인한 모든 기기가 함께 씁니다. 대화와 API 키는 올라가지 않습니다.")
                : signingIn && loginCode
                  ? t("브라우저에 열린 GitHub 화면에 아래 코드를 입력하세요.")
                  : t("푸마시로 묻거나 도우려면 로그인해야 합니다. 요청과 답에 GitHub 이름이 보이고, 여러 기기에서 같은 점수를 씁니다.")}
            </small>
            {signingIn && loginCode && <code className="pumasi-login-code">{loginCode}</code>}
          </span>
          {state.me?.account ? (
            <button
              type="button"
              title={t("점수는 계정에 남고, 이 기기는 점수 없이 다시 시작합니다.")}
              onClick={() => {
                bridge.logout().then(setState).catch(fail);
              }}
            >
              {t("로그아웃")}
            </button>
          ) : signingIn ? (
            <button type="button" onClick={() => void bridge.loginCancel()}>
              {t("그만두기")}
            </button>
          ) : (
            <button type="button" onClick={() => void handleLogin()}>
              {t("로그인")}
            </button>
          )}
        </div>
      )}
      {state?.joined && (
        <>
          <h4>{t("지금 도움을 기다리는 요청")}</h4>
          {!state.me?.account && <p className="small-copy">{t("요청은 누구나 볼 수 있고, 수락하려면 위에서 GitHub로 로그인합니다.")}</p>}
          <div className="secret-row">
            <div className="secret-form">
              <button type="button" onClick={handleRefresh}>
                {t("새로고침")}
              </button>
            </div>
          </div>
          {slots.length === 0 ? (
            <p className="small-copy">
              {t("지금 도움을 기다리는 작업이 없습니다.")}
            </p>
          ) : (
            slots.map((slot) => (
              <div className="secret-row" key={slot.slotId}>
                <div className="secret-head">
                  <span>
                    {slot.preview
                      ? slot.preview.slice(0, 120)
                      : t("작업 · 약 {chars}자 · {min}분 전", {
                          chars: slot.size,
                          min: Math.max(0, Math.round((Date.now() - slot.postedAt) / 60000)),
                        })}
                  </span>
                </div>
                <div className="secret-actions">
                  <button
                    type="button"
                    disabled={helping || !state?.me?.account}
                    title={state?.me?.account ? undefined : t("GitHub로 로그인해야 도울 수 있습니다.")}
                    onClick={() => handleHelp(slot.slotId)}
                  >
                    {t("수락")}
                  </button>
                </div>
              </div>
            ))
          )}
        </>
      )}
      {state && !state.joined && !needInvite && (
        <div className="secret-row">
          <div className="secret-head">
            <span>{t("직접 골라서 도우려면 먼저 가입합니다. 초대 코드는 필요 없습니다.")}</span>
          </div>
          <div className="secret-actions">
            <button type="button" onClick={() => void join().then((r) => r && setMessage(t("가입했습니다.")))}>
              {t("가입")}
            </button>
          </div>
        </div>
      )}
      {state && !state.joined && needInvite && (
        <form className="secret-row" onSubmit={handleJoin}>
          <label className="secret-head" htmlFor="invite">
            <strong>{t("초대 코드")}</strong>
          </label>
          <div className="secret-form">
            <input
              id="invite"
              name="invite"
              type="text"
              placeholder={t("초대 코드")}
              autoComplete="off"
              spellCheck={false}
              autoFocus
            />
            <button type="submit">{t("가입")}</button>
          </div>
        </form>
      )}
        {history.length > 0 && (
          <>
            <h4>{t("이 기기에서 주고받은 것")}</h4>
            <ol className="pumasi-history">
              {history.slice(0, 8).map((h, i) => (
                <li key={i}>
                  <span>{h.kind === "gave" ? t("도와줌") : t("도움받음")}</span>
                  <span>{h.title}</span>
                </li>
              ))}
            </ol>
          </>
        )}
        {onSettings && (
          <button type="button" className="text-button" onClick={onSettings}>
            {t("돕기 설정: 요청 카드, 빌려줄 키, 하루 한도")}
          </button>
        )}
      {message && (
        <p className="small-copy" role="status">
          {message}
        </p>
      )}
      </section>
    );
  return (
    <section className="secret-settings pumasi-panel" aria-label={t("돕기")}>
      <label className="setting-row">
        <span>
          <strong>{t("요청 카드 받기")}</strong>
          <small>
            {t("다른 사용자의 요청이 화면 오른쪽 위에 30초 동안 뜹니다. 수락을 눌러야 내 앱이 풉니다. 무료 키를 연결하면 이름 없는 기기 번호로 등록돼 보이기 시작합니다.")}
          </small>
        </span>
        <input
          type="checkbox"
          aria-label={t("요청 카드 받기")}
          checked={state?.notify !== false}
          disabled={!state}
          onChange={(e) => {
            bridge.update({ notify: e.target.checked }).then(setState).catch(fail);
          }}
        />
      </label>
      {state && state.openAtLogin !== null && (
        <label className="setting-row">
          <span>
            <strong>{t("로그인할 때 앱 열기")}</strong>
            <small>{t("컴퓨터를 켜면 앱이 함께 열려, 따로 열지 않아도 돕기가 이어집니다.")}</small>
          </span>
          <input
            type="checkbox"
            aria-label={t("로그인할 때 앱 열기")}
            checked={state.openAtLogin}
            onChange={(e) => {
              bridge.update({ openAtLogin: e.target.checked }).then(setState).catch(fail);
            }}
          />
        </label>
      )}
      <h4>{t("빌려줄 무료 키")}</h4>
      <p className="small-copy">
        {t(
          "유료 키는 빌려주지 않습니다. 제공자 약관이 다른 사람의 요청 처리를 허용하는지 확인한 뒤 켜세요.",
        )}
      </p>
      {state && (
        <>
          {PUMASI_HOSTS.map((host) => (
            <div className="secret-row" key={host}>
              <div className="secret-head">
                <label>
                  <input
                    type="checkbox"
                    checked={state.donate[host] === true}
                    onChange={(e) => handleDonateChange(host, e.target.checked)}
                    disabled={!state.keys[host]}
                  />
                  <strong>{HOST_LABELS[host]}</strong>
                </label>
                {!state.keys[host] && <small>{t("키 없음")}</small>}
              </div>
            </div>
          ))}
        </>
      )}

      <div className="secret-row">
        <label className="secret-head" htmlFor="daily-cap">
          <strong>{t("하루 기부 한도 (토큰)")}</strong>
        </label>
        <div className="secret-form">
          <input
            id="daily-cap"
            type="number"
            min="0"
            value={dailyCapValue}
            onChange={(e) => setDailyCapValue(e.target.value)}
            placeholder={state?.dailyCap.toString() ?? ""}
          />
          <button type="button" onClick={handleDailyCapSave}>
            {t("저장")}
          </button>
        </div>
      </div>
      {state && (
        <p className="small-copy">
          {t("오늘 {used} / {cap} 토큰", {
            used: state.usedToday,
            cap: state.dailyCap,
          })}
        </p>
      )}

      <div className="secret-row">
        <label className="secret-head" htmlFor="pumasi-server">
          <strong>{t("중계 서버")}</strong>
        </label>
        <div className="secret-form">
          <input
            id="pumasi-server"
            type="text"
            value={serverValue}
            onChange={(e) => setServerValue(e.target.value)}
            placeholder={state?.server ?? ""}
          />
          <button type="button" onClick={handleServerSave}>
            {t("저장")}
          </button>
        </div>
      </div>

      {message && (
        <p className="small-copy" role="status">
          {message}
        </p>
      )}
    </section>
  );
}