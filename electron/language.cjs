// A free model asked in Korean sometimes answers in Japanese, Chinese or English, or drops kana
// into a Korean sentence. The app notices from the letters alone and asks once more; nothing here
// calls a model.

/** Added to the request when it is asked again. */
const LANGUAGE_NOTE =
  "Write the whole answer in Korean (한국어), in Hangul. Do not use Japanese kana or Chinese characters, and do not answer in English.";

// The user asked for another language, or about one: any script may be the right answer.
const OTHER_LANGUAGE = /번역|통역|영어|영문|영작|일본어|일어|중국어|한자|한문|성어|외국어|translat|english|japanese|chinese/i;
// A text in Latin letters this long was pasted in with the question (a mail, a paragraph).
const PASTED_LATIN = 60;
// With such a text, a request to write (a reply, a polish) may rightly be answered in its language.
// An explanation or a summary of it is still for a Korean reader.
const WRITES = /답장|회신|고쳐|다듬|교정|첨삭|작성|써\s*(줘|주|봐)|rewrite|proofread|reply/i;
// Fewer letters than this is too little to judge.
const MIN_LETTERS = 60;

const count = (s, re) => (s.match(re) ?? []).length;
const letters = (s) => ({
  hangul: count(s, /[가-힣]/g),
  kana: count(s, /[ぁ-ゟ゠-ヿ]/g),
  han: count(s, /[一-鿿]/g),
  latin: count(s, /[A-Za-z]/g),
});
/** Prose only: code, addresses and attached files say nothing about the language of the writing. */
const prose = (s) =>
  String(s ?? "")
    .replace(/<file name="[^"\n]*">[\s\S]*?(?:<\/file>|$)/g, "")
    .replace(/```[\s\S]*?(?:```|$)/g, "")
    .replace(/`[^`\n]*`/g, "")
    .replace(/\]\([^)\s]*\)/g, "]")
    .replace(/https?:\/\/\S+/g, "");

/** True when a question written in Korean got an answer written in another language. */
function drifted(question, answer) {
  const q = prose(question);
  const asked = letters(q);
  if (asked.hangul < 2 || asked.kana || asked.han > 2 || OTHER_LANGUAGE.test(q)) return false;
  const a = letters(prose(answer));
  const all = a.hangul + a.kana + a.han + a.latin;
  if (all < MIN_LETTERS) return false;
  // Japanese, whole or mixed into Korean sentences.
  if (a.kana >= 4) return true;
  // Chinese.
  if (a.han >= 20 && a.hangul < a.han) return true;
  // English.
  if (asked.latin >= PASTED_LATIN && WRITES.test(q)) return false;
  return a.hangul / all < 0.15;
}

module.exports = { drifted, LANGUAGE_NOTE };
