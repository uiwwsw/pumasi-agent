// Answers read aloud, and a question spoken instead of typed. Both use what the browser itself
// provides: nothing is sent anywhere by the app, and where the browser has neither, no button shows.
import React, { useEffect, useRef, useState } from "react";
import { Volume2, Square, Mic } from "lucide-react";
import { t, getLang } from "./i18n";

/** Turn an answer written in Markdown into plain text worth reading aloud. */
export function speakable(markdown: string): string {
  if (!markdown) return "";

  let text = markdown;

  // Remove fenced code blocks (``` … ```) including unclosed at the end
  text = text.replace(/```[\s\S]*?```/g, "");
  text = text.replace(/```[\s\S]*$/g, "");

  // Remove "찾아본 곳:" or "Sources:" section to end
  text = text.replace(/^(찾아본 곳:|Sources:)[\s\S]*$/gm, "");

  // Remove display and inline formulas between $$ … $$
  text = text.replace(/\$\$[\s\S]*?\$\$/g, "");

  // Remove images ![alt](url)
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, "");

  // Links [text](url) become text
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

  // Remove bare URLs (http…/https…)
  text = text.replace(/\bhttps?:\/\/\S+/g, "");

  // Remove heading marks (#)
  text = text.replace(/^#+\s*/gm, "");

  // Remove quote marks (>)
  text = text.replace(/^>\s*/gm, "");

  // Remove list marks (-, *, +, "1." at line start)
  text = text.replace(/^[\s]*[-*+]\s+/gm, "");
  text = text.replace(/^[\s]*\d+\.\s+/gm, "");

  // Remove task boxes ([ ] [x])
  text = text.replace(/\[\s*[xX]?\s*\]/g, "");

  // Remove emphasis marks (*, _, ~~, `)
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1"); // **bold**
  text = text.replace(/\*([^*]+)\*/g, "$1"); // *italic*
  text = text.replace(/__([^_]+)__/g, "$1"); // __bold__
  text = text.replace(/_([^_]+)_/g, "$1"); // _italic_
  text = text.replace(/~~([^~]+)~~/g, "$1"); // ~~strikethrough~~
  text = text.replace(/`([^`]+)`/g, "$1"); // `code`

  // Remove table divider lines (| --- | --- |) BEFORE removing pipes - match single line only
  text = text.replace(/^\s*\|[^|\n]*[-:][^|\n]*\|/gm, "");

  // Remove table pipes (|)
  text = text.replace(/\|/g, " ");

  // Remove leftover table divider dashes (---, ---: etc.) that may remain after pipe removal
  text = text.replace(/^\s*[-:]{3,}\s*$/gm, "");

  // Remove horizontal rule lines (---, ***, or a line with only "—")
  text = text.replace(/^[-*]{3,}\s*$/gm, "");
  text = text.replace(/^—+\s*$/gm, "");

  // Replace HTML tags with space to preserve word boundaries
  text = text.replace(/<[^>]+>/g, " ");

  // Collapse whitespace: each line trimmed, empty lines dropped, lines joined with "\n"
  // Also collapse multiple spaces to single space
  const lines = text
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line.length > 0);

  return lines.join("\n");
}

/** Split text for the speech engine (long utterances get cut off by browsers). */
export function speechChunks(text: string, max = 180): string[] {
  if (!text) return [];

  // Split at sentence ends (. ! ? 。 and newlines) - keep the delimiters
  const parts = text.split(/([.!?。]\s*|\n+)/);

  const chunks: string[] = [];
  let current = "";

  for (const part of parts) {
    if (!part) continue;

    // Check if this part is a delimiter (ends with punctuation or is newline)
    const isDelimiter = /^[.!?。]\s*$/.test(part) || /^\n+$/.test(part);

    if (isDelimiter) {
      // Append delimiter to current without extra space
      current += part.trimEnd();
      // If we have content, push as a chunk and reset
      if (current.trim()) {
        chunks.push(current.trim());
        current = "";
      }
    } else {
      // Regular text part
      const trimmed = part.trim();
      if (!trimmed) continue;

      // Check if adding this would exceed max
      const candidate = current ? current + " " + trimmed : trimmed;

      if (candidate.length <= max) {
        current = candidate;
      } else {
        // Push current chunk if it has content
        if (current) {
          chunks.push(current);
          current = "";
        }

        // If single part is longer than max, cut it
        if (trimmed.length > max) {
          let remaining = trimmed;
          while (remaining.length > max) {
            const cutIndex = remaining.lastIndexOf(" ", max);
            if (cutIndex > 0) {
              chunks.push(remaining.slice(0, cutIndex).trim());
              remaining = remaining.slice(cutIndex).trim();
            } else {
              // No space found, hard cut
              chunks.push(remaining.slice(0, max));
              remaining = remaining.slice(max);
            }
          }
          if (remaining) {
            current = remaining;
          }
        } else {
          current = trimmed;
        }
      }
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks.filter((c) => c.length > 0);
}

/** "ko-KR" when the text contains Hangul, otherwise "en-US". */
export function speechLang(text: string): string {
  return /[가-힣]/.test(text) ? "ko-KR" : "en-US";
}

// One answer is read at a time: starting another stops the one before it.
let stopCurrent: (() => void) | null = null;

export function ReadAloudButton({ text }: { text: string }) {
  const [speaking, setSpeaking] = useState(false);
  // Counts the runs started here. Stopping speech also "ends" the utterances already queued:
  // a run that is no longer the current one must not go on to its next piece.
  const run = useRef(0);
  const stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);
  const can = typeof window !== "undefined" && "speechSynthesis" in window;
  const clean = can ? speakable(text) : "";
  if (!clean) return null;

  const start = () => {
    stopCurrent?.();
    const mine = ++run.current;
    const chunks = speechChunks(clean);
    const lang = speechLang(clean);
    const finish = () => {
      if (run.current !== mine) return;
      run.current++;
      setSpeaking(false);
      if (stopCurrent === halt) stopCurrent = null;
    };
    const halt = () => {
      if (run.current !== mine) return;
      finish();
      window.speechSynthesis.cancel();
    };
    const next = (i: number) => {
      if (run.current !== mine) return;
      if (i >= chunks.length) return finish();
      const utterance = new SpeechSynthesisUtterance(chunks[i]);
      utterance.lang = lang;
      utterance.onend = () => next(i + 1);
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
    };
    stop.current = halt;
    stopCurrent = halt;
    setSpeaking(true);
    next(0);
  };
  const label = speaking ? t("읽기 멈춤") : t("소리 내어 읽기");
  return (
    <button
      type="button"
      className="msg-action"
      aria-label={label}
      title={label}
      aria-pressed={speaking}
      onClick={() => (speaking ? stop.current() : start())}
    >
      {speaking ? <Square size={12} fill="currentColor" /> : <Volume2 size={14} />}
    </button>
  );
}

type Recognizer = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
};

export function DictateButton({
  onText,
  onError,
  disabled = false,
}: {
  onText: (text: string) => void;
  onError?: (message: string) => void;
  disabled?: boolean;
}) {
  const [listening, setListening] = useState(false);
  const recognizer = useRef<Recognizer | null>(null);
  // The newest callbacks, so a re-render never restarts the listening.
  const heard = useRef(onText);
  const failed = useRef(onError);
  heard.current = onText;
  failed.current = onError;
  const stop = () => {
    const now = recognizer.current;
    recognizer.current = null;
    setListening(false);
    try {
      now?.stop();
    } catch {
      // Already stopped.
    }
  };
  useEffect(() => {
    if (disabled && recognizer.current) stop();
  }, [disabled]);
  useEffect(() => stop, []);

  const Recognition: (new () => Recognizer) | undefined =
    typeof window === "undefined"
      ? undefined
      : ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition);
  if (!Recognition) return null;

  const start = () => {
    try {
      const rec = new Recognition();
      rec.lang = getLang() === "ko" ? "ko-KR" : "en-US";
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const said = event.results[i].isFinal ? event.results[i][0].transcript.trim() : "";
          if (said) heard.current(said);
        }
      };
      rec.onerror = (event) => {
        if (recognizer.current !== rec) return;
        if (event.error === "not-allowed" || event.error === "service-not-allowed")
          failed.current?.(t("마이크를 쓸 수 없습니다. 브라우저에서 마이크 권한을 허용해 주세요."));
        else if (event.error !== "no-speech" && event.error !== "aborted")
          failed.current?.(t("음성을 글로 바꾸지 못했습니다."));
        stop();
      };
      rec.onend = () => {
        if (recognizer.current === rec) stop();
      };
      recognizer.current = rec;
      rec.start();
      setListening(true);
    } catch {
      stop();
    }
  };
  return (
    <button
      type="button"
      className={`icon-button dictate-button${listening ? " pressed" : ""}`}
      aria-label={listening ? t("말로 입력 멈춤") : t("말로 입력")}
      title={
        listening
          ? t("말로 입력 멈춤")
          : t("말로 입력합니다. 음성은 이 브라우저의 음성 인식 서비스가 글로 바꿉니다.")
      }
      aria-pressed={listening}
      disabled={disabled}
      onClick={() => (listening ? stop() : start())}
    >
      {listening ? <Square size={12} fill="currentColor" /> : <Mic size={15} />}
    </button>
  );
}
