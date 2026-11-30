// Shared key-add form used by first-run (KeySetup) and settings (SecretSettings)
import React, { useState, useEffect, FormEvent, ChangeEvent } from "react";
import { t } from "./i18n";
import { models } from "./routing";
import type { SecretName, ProviderStatus, SecretsState, FreeHost } from "./routing";

export interface ServiceEntry {
  name: SecretName;
  label: string;
  gives: string;
  signup?: FreeHost | "gemini" | "openai" | "anthropic";
  envFlag?: (s: ProviderStatus) => boolean;
  free: boolean;
  /** One key opens models from several companies. */
  router?: boolean;
}

/** The catalog models one service's key can call. Counted from the catalog, nothing else. */
export function modelsFor(name: SecretName) {
  const host = ({ NVIDIA_API_KEY: "nvidia", OPENROUTER_API_KEY: "openrouter", GROQ_API_KEY: "groq", GEMINI_API_KEY: "google" } as Partial<Record<SecretName, string>>)[name];
  return models.filter((m) =>
    name === "AURORA_OPENAI_COMPAT_KEY"
      ? m.provider === "compat"
      : name === "OPENAI_API_KEY"
        ? m.provider === "openai"
        : name === "ANTHROPIC_API_KEY"
          ? m.provider === "anthropic"
          : (name === "GEMINI_API_KEY" && m.provider === "gemini") ||
            (m.provider === "compat" && !!host && !!m.hosts?.[host]),
  );
}
/** "모델 3개: A, B, C" for a saved key; the custom server only gets what it actually serves. */
export function modelsLine(name: SecretName) {
  const list = modelsFor(name);
  if (!list.length) return "";
  return name === "AURORA_OPENAI_COMPAT_KEY"
    ? t("목록의 무료 모델 {n}개를 이 서버에도 보냅니다. 서버가 주는 모델만 답합니다.", { n: list.length })
    : t("이 키로 쓸 수 있는 모델 {n}개: {names}", { n: list.length, names: list.map((m) => m.name).join(", ") });
}

export const SERVICES: ServiceEntry[] = [
  {
    name: "NVIDIA_API_KEY",
    label: "NVIDIA",
    gives: t("Nemotron Super·Ultra·Lightning 무료"),
    signup: "nvidia",
    envFlag: (s) => !!s.hosts?.nvidia,
    free: true,
  },
  {
    name: "OPENROUTER_API_KEY",
    label: "OpenRouter",
    gives: t("Nemotron 무료 예비 경로"),
    signup: "openrouter",
    envFlag: (s) => !!s.hosts?.openrouter,
    free: true,
    router: true,
  },
  {
    name: "GROQ_API_KEY",
    label: "Groq",
    gives: t("GPT-OSS 120B 무료"),
    signup: "groq",
    envFlag: (s) => !!s.hosts?.groq,
    free: true,
  },
  {
    name: "GEMINI_API_KEY",
    label: "Gemini (Google AI Studio)",
    gives: t("Gemini Flash·Flash Lite 무료 한도"),
    signup: "gemini",
    envFlag: (s) => s.gemini,
    free: true,
  },
  {
    name: "OPENAI_API_KEY",
    label: "OpenAI",
    gives: t("GPT 모델 (유료)"),
    signup: "openai",
    envFlag: (s) => s.openai,
    free: false,
  },
  {
    name: "ANTHROPIC_API_KEY",
    label: "Claude (Anthropic)",
    gives: t("Claude 모델 (유료)"),
    signup: "anthropic",
    envFlag: (s) => s.anthropic,
    free: false,
  },
  {
    name: "AURORA_OPENAI_COMPAT_KEY",
    label: t("직접 넣은 서버"),
    gives: t("내가 주소를 넣은 OpenAI 호환 서버"),
    free: false,
    router: true,
  },
];

export function guessService(value: string): SecretName | null {
  const v = value.trim();
  if (!v || /\s/.test(v) || v.length > 500) return null;
  if (v.startsWith("sk-ant-")) return "ANTHROPIC_API_KEY";
  if (v.startsWith("sk-or-")) return "OPENROUTER_API_KEY";
  if (v.startsWith("gsk_")) return "GROQ_API_KEY";
  if (v.startsWith("nvapi-")) return "NVIDIA_API_KEY";
  if (v.startsWith("AIza")) return "GEMINI_API_KEY";
  if (v.startsWith("sk-")) return "OPENAI_API_KEY";
  return null;
}

interface KeyAddFormProps {
  submitLabel: string;
  compatUrl?: string;
  unusable?: SecretName[];
  disabled?: boolean;
  autoFocus?: boolean;
  onSaved: (state: SecretsState | null, message: string) => void;
  onCancel?: () => void;
}

export function KeyAddForm(props: KeyAddFormProps) {
  const bridge = window.auroraAI?.secrets;
  const [key, setKey] = useState("");
  const [service, setService] = useState<SecretName | "">("");
  const [picked, setPicked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [compatUrl, setCompatUrl] = useState(props.compatUrl ?? "");

  // Auto-guess service when key changes and user hasn't picked manually
  useEffect(() => {
    if (!picked) {
      const guessed = guessService(key);
      setService(guessed ?? "");
    }
  }, [key, picked]);

  const handleKeyChange = (e: ChangeEvent<HTMLInputElement>) => {
    setKey(e.target.value);
    setError("");
  };

  const handleServiceChange = (e: ChangeEvent<HTMLSelectElement>) => {
    setService(e.target.value as SecretName);
    setPicked(true);
    setError("");
  };

  const handleCompatUrlChange = (e: ChangeEvent<HTMLInputElement>) => {
    setCompatUrl(e.target.value);
    setError("");
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!bridge || saving) return;
    if (!service) {
      if (bridge.add) {
        try {
          setSaving(true);
          await bridge.add(key);
        } catch (e) {
          setError(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
        } finally {
          setSaving(false);
          setKey("");
        }
      } else {
        setError(t("서비스를 골라 주세요"));
      }
      return;
    }
    if (service === "AURORA_OPENAI_COMPAT_KEY") {
      if (!compatUrl.trim()) {
        setError(t("서버 주소를 넣어 주세요."));
        return;
      }
      if (compatUrl !== (props.compatUrl ?? "")) {
        try {
          setSaving(true);
          await bridge.setCompatUrl(compatUrl);
        } catch (e) {
          setError(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
          setSaving(false);
          return;
        }
      }
      if (key.trim()) {
        try {
          setSaving(true);
          const state = await bridge.set(service, key);
          props.onSaved(state, `${t("직접 넣은 서버를 저장했습니다.")} ${modelsLine(service)}`);
        } catch (e) {
          setError(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
        } finally {
          setSaving(false);
          setKey("");
        }
      } else {
        props.onSaved(await bridge.list(), `${t("직접 넣은 서버를 저장했습니다.")} ${modelsLine(service)}`);
        setSaving(false);
      }
      return;
    }
    const guessed = guessService(key);
    if (guessed === service && bridge.add) {
      try {
        setSaving(true);
        const r = await bridge.add(key);
        const message = r.check === "ok"
          ? t("{provider} 키를 확인하고 저장했습니다.", { provider: r.provider })
          : t("{provider} 키를 저장했습니다. 이 회사는 미리 확인할 방법이 없어 첫 질문에서 확인됩니다.", { provider: r.provider });
        props.onSaved(r.state, `${message} ${modelsLine(service)}`);
      } catch (e) {
        setError(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
      } finally {
        setSaving(false);
        setKey("");
        setService("");
        setPicked(false);
      }
      return;
    }
    try {
      setSaving(true);
      const state = await bridge.set(service, key);
      const entry = SERVICES.find((s) => s.name === service);
      props.onSaved(state, `${t("{label} 키를 암호화해 저장했습니다.", { label: entry?.label ?? service })} ${modelsLine(service)}`);
    } catch (e) {
      setError(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    } finally {
      setSaving(false);
      setKey("");
      setService("");
      setPicked(false);
    }
  };

  const keyEmpty = !key.trim();
  const hasSomethingToSave = service === "AURORA_OPENAI_COMPAT_KEY" ? (compatUrl.trim() !== "" || !keyEmpty) : !keyEmpty;
  const isCustom = service === "AURORA_OPENAI_COMPAT_KEY";

  // Hint text
  let hint: React.ReactNode = null;
  if (error) {
    hint = <p className="key-error" role="alert">{error}</p>;
  } else if (keyEmpty) {
    hint = <p className="key-add-hint">{t("키를 붙여 넣으면 어느 서비스인지 알아맞힙니다.")}</p>;
  } else {
    const guessed = guessService(key);
    if (guessed && !picked) {
      const entry = SERVICES.find((s) => s.name === guessed);
      hint = <p className="key-add-hint">{t("앞머리로 보아 {service} 키입니다. 아니면 바꾸세요.", { service: entry?.label ?? guessed })}</p>;
    } else if (!guessed && !picked) {
      hint = <p className="key-add-hint">{t("어느 서비스 키인지 알아보지 못했습니다. 서비스를 골라 주세요.")}</p>;
    }
  }
  // A router-type service: say so, since one key there opens several companies' models.
  const chosen = SERVICES.find((x) => x.name === service);
  if (!error && chosen?.router)
    hint = (
      <p className="key-add-hint">
        {t("{service}: 여러 회사 모델을 한 키로 씁니다.", { service: chosen.label })}
      </p>
    );

  return (
    <form className="key-add" onSubmit={handleSubmit}>
      <input
        type="password"
        aria-label={t("API 키")}
        placeholder={t("키를 붙여 넣으세요")}
        autoComplete="off"
        spellCheck={false}
        className="key-add-key"
        value={key}
        onChange={handleKeyChange}
        autoFocus={props.autoFocus}
        disabled={saving || props.disabled}
      />
      <select
        aria-label={t("서비스")}
        className="key-add-service"
        value={service}
        onChange={handleServiceChange}
        disabled={saving || props.disabled}
      >
        <option value="">{t("서비스 고르기")}</option>
        {SERVICES.map((s) => (
          <option key={s.name} value={s.name} disabled={props.unusable?.includes(s.name)}>
            {props.unusable?.includes(s.name)
              ? `${s.label} (${t("웹에서는 못 씀")})`
              : s.router
                ? `${s.label} · ${t("여러 회사 모델을 한 키로")}`
                : s.label}
          </option>
        ))}
      </select>
      {isCustom && (
        <input
          type="url"
          aria-label={t("OpenAI 호환 서버 주소")}
          placeholder="https://…/v1/chat/completions"
          className="key-add-url"
          value={compatUrl}
          onChange={handleCompatUrlChange}
          disabled={saving || props.disabled}
        />
      )}
      <button
        type="submit"
        className="key-add-submit"
        disabled={saving || props.disabled || !hasSomethingToSave}
      >
        {saving ? t("확인 중…") : props.submitLabel}
      </button>
      {props.onCancel && (
        <button type="button" className="quiet" onClick={props.onCancel} disabled={saving}>
          {t("취소")}
        </button>
      )}
      {hint}
    </form>
  );
}

export function KeySources({ web }: { web: boolean }) {
  const bridge = window.auroraAI?.secrets;
  const sources: { host: FreeHost | "gemini" | "openai" | "anthropic"; label: string; note: string }[] = [
    { host: "openrouter", label: "OpenRouter", note: "Nemotron" },
    { host: "groq", label: "Groq", note: "GPT-OSS 120B" },
    { host: "gemini", label: "Google AI Studio", note: "Gemini Flash" },
    { host: "nvidia", label: "NVIDIA", note: "Nemotron Super" },
  ];
  return (
    <div className="key-sources">
      <span>{t("무료 키 받기")}</span>
      {sources
        .filter((s) => !(web && s.host === "nvidia"))
        .map((s) => (
          <button
            key={s.host}
            type="button"
            onClick={() => void bridge?.openSignup(s.host)}
          >
            <strong>{s.label}</strong>
            <small>{s.note}</small>
          </button>
        ))}
    </div>
  );
}