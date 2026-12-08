// One quiet line above the message box, at the moment it is useful: on the web, that the desktop
// app can do more; in the desktop app, that signing in keeps points across devices. Each is shown
// until the user acts on it or closes it, and then not again.
import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { t } from "./i18n";

const INSTALL_KEY = "aurora.nudge.install";
const LOGIN_KEY = "aurora.nudge.login";
const DOWNLOAD = "https://yatko.app/uiwwsw/pumasi-agent";
const seen = (key: string) => {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return true;
  }
};
const remember = (key: string) => {
  try {
    localStorage.setItem(key, "1");
  } catch {}
};
const plain = (e: unknown) =>
  String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

export function Nudge({
  desktop,
  answers,
  pumasiUsed,
  onNotice,
}: {
  /** The installed app, not the web version. */
  desktop: boolean;
  /** Answers received in this window so far. */
  answers: number;
  /** A request was posted or answered through Pumasi mode in this window. */
  pumasiUsed: boolean;
  onNotice: (text: string) => void;
}) {
  const bridge = window.auroraAI?.pumasi;
  const [closed, setClosed] = useState(() => seen(desktop ? LOGIN_KEY : INSTALL_KEY));
  // Whether signing in is on offer: joined, and not signed in yet. Asked once it could matter.
  const [canSignIn, setCanSignIn] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const due = desktop ? pumasiUsed || answers >= 5 : answers >= 2;
  useEffect(() => {
    if (!desktop || !due || closed || !bridge) return;
    let alive = true;
    bridge
      .state()
      .then((st) => alive && setCanSignIn(st.joined && !st.me?.account && !st.error))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [desktop, due, closed, bridge]);
  useEffect(() => bridge?.onLoginCode?.((e) => setCode(e.userCode)), [bridge]);
  if (closed || !due) return null;
  const close = () => {
    remember(desktop ? LOGIN_KEY : INSTALL_KEY);
    setClosed(true);
  };
  if (!desktop)
    return (
      <p className="nudge" role="note">
        <span>{t("설치 앱은 창을 닫아도 다른 사용자를 도와 점수를 모으고, 폴더의 파일을 고치고 명령을 돌리는 코드 모드를 씁니다.")}</span>
        <a href={DOWNLOAD} target="_blank" rel="noreferrer" onClick={close}>
          {t("앱 받기")}
        </a>
        <button type="button" className="icon-button" aria-label={t("닫기")} onClick={close}>
          <X size={14} />
        </button>
      </p>
    );
  if (!bridge || !canSignIn) return null;
  const signIn = async () => {
    setBusy(true);
    try {
      const st = await bridge.login();
      onNotice(t("@{name}(으)로 로그인했습니다.", { name: st.me?.account ?? "" }));
      close();
    } catch (e) {
      onNotice(plain(e));
    } finally {
      setBusy(false);
      setCode("");
    }
  };
  return (
    <p className="nudge" role="note">
      <span>
        {busy && code
          ? t("브라우저에 열린 GitHub 화면에 이 코드를 입력하세요:")
          : t("GitHub로 로그인하면 점수가 다른 기기에서도 이어지고, 요청과 답에 내 이름이 보입니다.")}
        {busy && code && <code className="pumasi-login-code">{code}</code>}
      </span>
      {busy ? (
        <button type="button" onClick={() => void bridge.loginCancel()}>
          {t("그만두기")}
        </button>
      ) : (
        <button type="button" onClick={() => void signIn()}>
          {t("로그인")}
        </button>
      )}
      {!busy && (
        <button type="button" className="icon-button" aria-label={t("닫기")} onClick={close}>
          <X size={14} />
        </button>
      )}
    </p>
  );
}
