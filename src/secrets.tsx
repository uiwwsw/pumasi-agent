// Settings section for API keys. Write-only: a saved key is never read back into the window.
import React, { useEffect, useState } from "react";
import { t } from "./i18n";
import type {
  FreeHost,
  ProviderStatus,
  SecretName,
  SecretsState,
} from "./routing";
import { SERVICES, KeyAddForm, KeySources, modelsLine } from "./key-add";

const day = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : t("{month}월 {day}일 저장", {
        month: d.getMonth() + 1,
        day: d.getDate(),
      });
};

export function SecretSettings({
  status,
  onChanged,
  onPickModel,
}: {
  status: ProviderStatus;
  onChanged: () => void;
  /** Close settings and open the model list under the message box. */
  onPickModel?: () => void;
}) {
  const bridge = window.auroraAI?.secrets;
  const [state, setState] = useState<SecretsState | null>(null);
  const [message, setMessage] = useState("");
  const [adding, setAdding] = useState(false);
  // Right after a key is saved: offer the way to the model list.
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    bridge
      ?.list()
      .then((s) => {
        setState(s);
      })
      .catch(() => setMessage(t("키 상태를 읽지 못했습니다.")));
  }, []);

  if (!bridge) {
    return (
      <p className="small-copy">
        {t("API 키는 데스크톱 앱에서만 저장할 수 있습니다.")}{" "}
        {t("웹 데모에서는 키를 받지 않습니다.")}
      </p>
    );
  }

  const done = (s: SecretsState | null, text: string) => {
    if (s) setState(s);
    setJustSaved(false);
    setMessage(text);
    onChanged();
  };

  const fail = (e: unknown) =>
    setMessage(
      String((e as Error)?.message ?? e).replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        "",
      ),
    );

  const remove = async (name: SecretName, label: string) => {
    try {
      const s = await bridge.remove(name);
      // If it's the custom server, also clear the URL
      if (name === "AURORA_OPENAI_COMPAT_KEY") {
        const s2 = await bridge.setCompatUrl("");
        done(s2, t("{label} 키를 지웠습니다.", { label }));
      } else {
        done(s, t("{label} 키를 지웠습니다.", { label }));
      }
    } catch (e) {
      fail(e);
    }
  };

  const closeAdd = () => {
    setAdding(false);
    setMessage("");
  };

  const handleSaved = (s: SecretsState | null, text: string) => {
    if (s) {
      setState(s);
    } else {
      // If state is null, reload from bridge
      bridge?.list().then((fresh) => setState(fresh));
    }
    setMessage(text);
    setJustSaved(true);
    onChanged();
    setAdding(false);
  };

  return (
    <section className="secret-settings" aria-label={t("API 키")}>
      <h3>{t("API 키")}</h3>
      <p className="small-copy">
        {state?.browser
          ? t(
              "웹에서는 키를 이 브라우저에만 저장합니다. 우리 서버로는 보내지 않고, 질문할 때 브라우저에서 각 회사로 바로 보냅니다. 운영체제 키체인으로 암호화하지는 않으니 공용 컴퓨터에서는 쓰지 마세요.",
            )
          : t(
              "키는 이 기기의 키체인으로 암호화해 저장하고, 모델을 부를 때만 앱 내부에서 꺼내 씁니다.",
            )}{" "}
        {t(
          "저장한 키는 화면에 다시 보이지 않고, 모델에게 보내는 글이나 기록에도 들어가지 않습니다.",
        )}
      </p>
      {state && !state.encryption && (
        <p className="secret-warning" role="alert">
          {t(
            "이 기기에서는 키 암호화를 쓸 수 없어 키를 저장하지 않습니다. 환경 변수로 넣어 주세요.",
          )}
        </p>
      )}
      <h4>{t("연결된 키")}</h4>
      {Object.entries(status.retryAt ?? {}).map(([model, at]) => at > Date.now() && (
        <p key={model} className="small-copy">
          {t("{model} · 재시도 예상 시각 {time}", { model, time: new Date(at).toLocaleTimeString() })}
        </p>
      ))}
      {state ? (
        <>
          {(() => {
            const rows = [];
            for (const entry of SERVICES) {
              const saved = state?.keys[entry.name];
              const fromEnv = !saved?.set && !!entry.envFlag?.(status);
              const isCustom = entry.name === "AURORA_OPENAI_COMPAT_KEY";
              const hasCustomUrl = state?.compatUrl && state.compatUrl.length > 0;
              const showRow =
                saved?.set ||
                saved?.stale ||
                fromEnv ||
                (isCustom && hasCustomUrl);
              if (!showRow) continue;
              let labelText: string;
              if (saved?.set) {
                labelText = t("저장됨 · {date}", { date: day(saved.savedAt) });
              } else if (saved?.stale) {
                labelText = t("저장된 키를 열 수 없어 다시 넣어야 합니다");
              } else if (fromEnv) {
                labelText = t("환경 변수에서 사용 중");
              } else if (isCustom && hasCustomUrl) {
                labelText = t("키 없이 주소만 저장됨");
              } else {
                labelText = t("없음");
              }
              rows.push(
                <div className="secret-row" key={entry.name}>
                  <div className="secret-head">
                    <strong>{entry.label}</strong>
                    <small>{entry.gives}</small>
                    <small className={saved?.set ? "on" : ""}>{labelText}</small>
                    {isCustom && hasCustomUrl && (
                      <small>{state.compatUrl}</small>
                    )}
                    {!state?.unusable?.includes(entry.name) && modelsLine(entry.name) && (
                      <small className="secret-models">{modelsLine(entry.name)}</small>
                    )}
                    {state?.unusable?.includes(entry.name) && (
                      <small className="secret-note">
                        {t("웹에서는 NVIDIA가 브라우저 호출을 막아 이 키를 쓸 수 없습니다. 같은 Nemotron 모델을 OpenRouter 키로 쓸 수 있습니다.")}
                      </small>
                    )}
                  </div>
                  <div className="secret-actions">
                    {(saved?.set || (isCustom && hasCustomUrl)) && (
                      <button
                        type="button"
                        className="quiet"
                        aria-label={t("{label} 키 지우기", { label: entry.label })}
                        onClick={() => void remove(entry.name, entry.label)}
                        disabled={state?.encryption === false}
                      >
                        {t("지우기")}
                      </button>
                    )}
                  </div>
                </div>
              );
            }
            return rows;
          })()}
          {state && Object.keys(state.keys).length > 0 && SERVICES.every((entry) => {
            const saved = state?.keys[entry.name];
            const fromEnv = !saved?.set && !!entry.envFlag?.(status);
            const isCustom = entry.name === "AURORA_OPENAI_COMPAT_KEY";
            const hasCustomUrl = state?.compatUrl && state.compatUrl.length > 0;
            return !(saved?.set || saved?.stale || fromEnv || (isCustom && hasCustomUrl));
          }) && (
            <p className="small-copy">
              {t("아직 연결된 키가 없습니다. 무료 키 하나면 시작할 수 있습니다.")}
            </p>
          )}
        </>
      ) : (
        <p className="small-copy">
          {t("아직 연결된 키가 없습니다. 무료 키 하나면 시작할 수 있습니다.")}
        </p>
      )}
      {!adding ? (
        <button
          type="button"
          className="key-add-open"
          disabled={state?.encryption === false}
          onClick={() => setAdding(true)}
        >
          {t("키 추가")}
        </button>
      ) : (
        <KeyAddForm
          submitLabel={t("저장")}
          autoFocus
          compatUrl={state?.compatUrl}
          unusable={state?.unusable}
          disabled={state?.encryption === false}
          onCancel={closeAdd}
          onSaved={handleSaved}
        />
      )}
      {message && (
        <p className="small-copy secret-message" role="status">
          {message}
          {justSaved && onPickModel && (
            <button type="button" className="text-button" onClick={onPickModel}>
              {t("모델 고르기")}
            </button>
          )}
        </p>
      )}
      <KeySources web={!!state?.browser} />
      <p className="small-copy">
        {t("무료 키를 여러 개 넣어 두면 한 곳이 한도에 걸려도 다른 곳으로 넘어갑니다.")}
      </p>
    </section>
  );
}