// How deep an ordinary question is thought about, and Team. Asking other people (Pumasi mode) is
// not picked here: it is a button on an answer.
import React, { useEffect, useRef, useState } from "react";
import { Feather, Layers, Telescope, Check, SlidersHorizontal, ChevronLeft } from "lucide-react";
import { t } from "./i18n";
import { models, modelById, modelReady, type Depth, type ProviderStatus } from "./routing";

export const MODES: {
  id: Depth;
  name: () => string;
  about: () => string;
  Icon: typeof Feather;
  /** Not yet shown by measurement to be better than the default depth. */
  beta?: boolean;
}[] = [
  {
    id: "light",
    name: () => t("얕게"),
    about: () => t("빠른 모델 하나가 바로 답합니다. 토큰을 가장 적게 씁니다."),
    Icon: Feather,
  },
  {
    id: "auto",
    name: () => t("깊게"),
    about: () => t("질문을 보고 정합니다. 필요하면 나눠 풀고 프로그램으로 계산합니다."),
    Icon: Layers,
  },
  {
    id: "deep",
    name: () => "Team",
    about: () => t("여러 모델이 각자 풀고 답을 맞춰 봅니다. 토큰을 많이 쓰고 오래 걸립니다."),
    Icon: Telescope,
    beta: true,
  },
];
export const modeOf = (depth: Depth) => MODES.find((m) => m.id === depth) ?? MODES[1];

/** The model list, grouped the way keys are: one group per kind of key. */
const GROUPS: { provider: string; heading: () => string }[] = [
  { provider: "compat", heading: () => t("무료 모델") },
  { provider: "gemini", heading: () => "Gemini" },
  { provider: "openai", heading: () => "OpenAI" },
  { provider: "anthropic", heading: () => "Claude" },
  { provider: "ollama", heading: () => "Ollama" },
];

/** The composer's depth button: a small menu of the depths and Team, and the model list. */
export function ModePicker({
  depth,
  executor,
  status,
  onPick,
  onModel,
  onNeedKey,
  showModels = 0,
}: {
  depth: Depth;
  /** The model that answers; "auto-free" lets the app choose. */
  executor: string;
  status: ProviderStatus;
  onPick: (depth: Depth) => void;
  onModel: (id: string) => void;
  /** A model whose key is missing was picked: open settings to add the key. */
  onNeedKey: () => void;
  /** Counts up when something else (a key just saved in settings) asks for the model list. */
  showModels?: number;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"modes" | "models">("modes");
  const single = executor === "auto-free" ? undefined : modelById(executor)?.name;
  useEffect(() => {
    if (!showModels) return;
    setView("models");
    setOpen(true);
  }, [showModels]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const current = modeOf(depth);
  return (
    <div className="mode-picker" ref={box}>
      <button
        type="button"
        className="model-control"
        aria-haspopup="menu"
        aria-expanded={open}
        title={single ? t("모델 바꾸기") : current.about()}
        onClick={() => {
          setView("modes");
          setOpen((v) => !v);
        }}
      >
        {single ? <SlidersHorizontal size={14} /> : <current.Icon size={14} />}
        {single ?? current.name()}
        {!single && current.beta && <em className="beta-tag">Beta</em>}
      </button>
      {open && view === "models" && (
        <div className="mode-menu" role="menu">
          <button type="button" role="menuitem" className="mode-menu-back" onClick={() => setView("modes")}>
            <ChevronLeft size={16} />
            <span>
              <strong>{t("모델 고르기")}</strong>
            </span>
          </button>
          <div className="model-list">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={executor === "auto-free"}
              className="model-option"
              onClick={() => {
                onModel("auto-free");
                setOpen(false);
              }}
            >
              <span>
                <strong>{t("자동")}</strong>
                <small>{t("연결된 모델을 알아서 고릅니다.")}</small>
              </span>
              {executor === "auto-free" && <Check size={15} />}
            </button>
            {GROUPS.map((g) => {
              // A local Ollama needs no key: listed only while it is running.
              const list = models.filter(
                (m) => m.provider === g.provider && (m.provider !== "ollama" || status.ollama),
              );
              if (!list.length) return null;
              return (
                <div key={g.provider} className="model-group" role="group" aria-label={g.heading()}>
                  <div className="model-group-title">{g.heading()}</div>
                  {list.map((m) => {
                    const ready = modelReady(m.id, status);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={m.id === executor}
                        className={`model-option ${ready ? "" : "needs-key"}`}
                        onClick={() => {
                          setOpen(false);
                          if (ready) onModel(m.id);
                          else onNeedKey();
                        }}
                      >
                        <span>
                          <strong>{m.name}</strong>
                        </span>
                        {!ready ? (
                          <em className="model-need">{t("키 필요")}</em>
                        ) : (
                          m.id === executor && <Check size={15} />
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {open && view === "modes" && (
        <div className="mode-menu" role="menu">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="menuitemradio"
              aria-checked={!single && m.id === depth}
              onClick={() => {
                onPick(m.id);
                setOpen(false);
              }}
            >
              <m.Icon size={16} />
              <span>
                <strong>
                  {m.name()}
                  {m.beta && <em className="beta-tag">Beta</em>}
                </strong>
                <small>{m.about()}</small>
              </span>
              {!single && m.id === depth && <Check size={15} />}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            className="mode-menu-models"
            onClick={() => setView("models")}
          >
            <SlidersHorizontal size={16} />
            <span>
              <strong>{single ? t("고른 모델: {name}", { name: single }) : t("모델 고르기")}</strong>
              <small>{t("자동 대신 한 모델만 쓰게 합니다.")}</small>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
