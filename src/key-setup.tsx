// First run: there is nothing to answer with until a key is in. One box takes any provider's key;
// the app works out whose it is and checks it with that provider before saving.
import React, { useEffect, useState } from "react";
import { ArrowRight, KeyRound } from "lucide-react";
import { t } from "./i18n";
import { KeyAddForm, KeySources } from "./key-add";

export function KeySetup({ onAdded }: { onAdded: (message: string) => void }) {
  const bridge = window.auroraAI?.secrets;
  const web = !!window.auroraAI?.web;
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState("");
  const clean = (e: unknown) =>
    String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  // Web: a sign-in that just came back to this page.
  useEffect(() => {
    void bridge?.openRouterResult?.().then((r) => {
      if (!r) return;
      if (r.saved) onAdded(t("OpenRouter에 로그인해 키를 받았습니다."));
      else setSignInError(r.error ?? "");
    });
  }, []);
  const signIn = async () => {
    if (!bridge?.openRouterLogin || signingIn) return;
    setSignInError("");
    setSigningIn(true);
    try {
      await bridge.openRouterLogin();
      onAdded(t("OpenRouter에 로그인해 키를 받았습니다."));
    } catch (e) {
      setSignInError(clean(e));
    } finally {
      setSigningIn(false);
    }
  };
  const manual = (
    <>
      <KeyAddForm
        autoFocus={!bridge?.openRouterLogin}
        submitLabel={t("등록")}
        unusable={web ? ["NVIDIA_API_KEY"] : []}
        onSaved={(_, message) => onAdded(message)}
      />
      <KeySources web={web} />
    </>
  );
  return (
    <section className="key-setup" aria-labelledby="key-setup-title">
      <KeyRound size={22} className="key-setup-icon" />
      <h1 id="key-setup-title">{t("API 키를 등록해 주세요")}</h1>
      <p>
        {t("질문에 답할 AI를 부르려면 키가 하나 필요합니다. 무료 키로 충분합니다.")}
      </p>
      {bridge?.openRouterLogin && (
        <div className="key-signin">
          {signingIn ? (
            <div className="key-waiting" role="status">
              <span>{t("브라우저에서 OpenRouter 로그인을 마쳐 주세요.")}</span>
              <button type="button" onClick={() => void bridge.openRouterCancel?.()}>
                {t("취소")}
              </button>
            </div>
          ) : (
            <button type="button" className="key-signin-button" onClick={() => void signIn()}>
              {t("OpenRouter로 시작하기")}
              <ArrowRight size={16} />
            </button>
          )}
          {signInError && (
            <p className="key-error" role="alert">{signInError}</p>
          )}
          <small>
            {t("로그인하고 허락하면 키가 자동으로 들어옵니다. 무료 Nemotron Super를 바로 씁니다.")}
          </small>
        </div>
      )}
      {bridge?.openRouterLogin ? (
        <details open={signInError ? true : undefined}>
          <summary>{t("또는 다른 회사 키 붙여 넣기")}</summary>
          {manual}
        </details>
      ) : manual}
      <p className="key-where">
        {web
          ? t("키는 이 브라우저에만 저장되고, 질문할 때 브라우저에서 그 회사로 바로 갑니다.")
          : t("키는 이 기기의 키체인으로 암호화해 저장합니다.")}
      </p>
    </section>
  );
}