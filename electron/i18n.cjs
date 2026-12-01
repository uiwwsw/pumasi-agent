// Main-process messages in the language the window chose. Same dictionary files as the window.
const EN = Object.assign(
  {},
  require("../src/i18n/en-electron.json"),
  require("../src/i18n/en-domain.json"),
);
let lang = "ko";
function setLang(next) {
  if (next === "ko" || next === "en") lang = next;
}
// Korean particles after a filled-in name: "{model}이(가)" becomes "푸마시가" or "Lightning이".
const PARTICLE = /\{(\w+)\}(이\(가\)|을\(를\)|은\(는\)|와\(과\)|\(으\)로)?/g;
/** 0 = ends in a vowel sound, 1 = ends in a consonant, 2 = ends in ㄹ. */
function ending(word) {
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
function particle(word, mark) {
  const e = ending(word);
  if (mark === "(으)로") return e === 1 ? "으로" : "로";
  const [closed, open] = mark === "이(가)" ? ["이", "가"] : mark === "을(를)" ? ["을", "를"] : mark === "은(는)" ? ["은", "는"] : ["과", "와"];
  return e ? closed : open;
}
function tr(ko, vars) {
  const s = lang === "en" ? (EN[ko] ?? ko) : ko;
  if (!vars) return s;
  return s.replace(PARTICLE, (m, k, mark) => {
    if (!(k in vars)) return m;
    const v = String(vars[k]);
    return mark ? v + particle(v, mark) : v;
  });
}
/** Catalog model names in the window's language. */
function modelName(name) {
  if (lang !== "en") return name;
  return String(name)
    .replace(/^자동$/, "Auto")
    .replace("(무료 한도)", "(free tier)")
    .replace("Ollama 로컬", "Ollama local")
    .replace("(무료)", "(free)");
}
module.exports = { tr, particle, setLang, getLang: () => lang, modelName };
