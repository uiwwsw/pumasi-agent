// UI language. Korean source strings are the keys; English comes from src/i18n/en-*.json.
// Placeholders look like {name} and are filled from the second argument.
import main from "./i18n/en-main.json";
import secrets from "./i18n/en-secrets.json";
import domain from "./i18n/en-domain.json";
import electron from "./i18n/en-electron.json";
import pumasi from "./i18n/en-pumasi.json";
import code from "./i18n/en-code.json";

export type Lang = "ko" | "en";
export const LANG_KEY = "aurora.lang";
const EN: Record<string, string> = {
  ...electron,
  ...pumasi,
  ...code,
  ...domain,
  ...secrets,
  ...main,
};

function detect(): Lang {
  // Outside a window (tests, build scripts) the Korean source text is used.
  if (typeof window === "undefined") return "ko";
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "ko" || saved === "en") return saved;
  } catch {}
  const nav = typeof navigator === "undefined" ? "ko" : navigator.language;
  return /^ko\b/i.test(nav ?? "") ? "ko" : "en";
}
let lang: Lang = detect();
if (typeof document !== "undefined") document.documentElement.lang = lang;

export const getLang = () => lang;
/** Save the choice and reload so every screen is drawn in the new language. */
export function setLang(next: Lang) {
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {}
  lang = next;
  if (typeof location !== "undefined") location.reload();
}
// Korean particles after a filled-in name: "{model}이(가)" becomes "푸마시가" or "Lightning이".
const PARTICLE = /\{(\w+)\}(이\(가\)|을\(를\)|은\(는\)|와\(과\)|\(으\)로)?/g;
/** 0 = ends in a vowel sound, 1 = ends in a consonant, 2 = ends in ㄹ. */
function ending(word: string): 0 | 1 | 2 {
  const w = String(word).replace(/\s*\([^)]*\)\s*$/, "").replace(/[^0-9A-Za-z가-힣]+$/, "");
  const c = w.slice(-1);
  if (!c) return 0;
  if (c >= "가" && c <= "힣") {
    const jong = (c.charCodeAt(0) - 0xac00) % 28;
    return jong === 0 ? 0 : jong === 8 ? 2 : 1;
  }
  if (/\d/.test(c)) return "178".includes(c) ? 2 : "036".includes(c) ? 1 : 0;
  if (/[A-Z]$/.test(w) && /(^|[^A-Za-z])[A-Z]+$/.test(w)) return "LR".includes(c) ? 2 : "MN".includes(c) ? 1 : 0;
  if (/l$/i.test(w)) return 2;
  return /(?:[mn]|ng)$/i.test(w) ? 1 : 0;
}
export function particle(word: string, mark: string): string {
  const e = ending(word);
  if (mark === "(으)로") return e === 1 ? "으로" : "로";
  const [closed, open] = mark === "이(가)" ? ["이", "가"] : mark === "을(를)" ? ["을", "를"] : mark === "은(는)" ? ["은", "는"] : ["과", "와"];
  return e ? closed : open;
}
export function t(ko: string, vars?: Record<string, string | number>) {
  const s = lang === "en" ? (EN[ko] ?? ko) : ko;
  if (!vars) return s;
  return s.replace(PARTICLE, (m, k, mark) => {
    if (!(k in vars)) return m;
    const v = String(vars[k]);
    return mark ? v + particle(v, mark) : v;
  });
}
// Korean screens write the name in Hangul; the installed app keeps its English product name.
export const appName = () => (lang === "en" ? "Pumasi Agent" : "푸마시 에이전트");

/** Model names from the catalog in the current language: "(무료)" -> "(free)" and so on. */
export function modelName(name: string) {
  if (lang !== "en") return name.replace(/^Pumasi mode$/, "푸마시");
  return name
    .replace(/^자동$/, "Auto")
    .replace("(무료 한도)", "(free tier)")
    .replace("Ollama 로컬", "Ollama local")
    .replace("(무료)", "(free)");
}

// The desktop window takes its title from the UI language; the web pages keep their own.
if (typeof document !== "undefined" && typeof window !== "undefined" && window.auroraAI)
  document.title = appName();
