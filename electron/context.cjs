// How much goes to a model in one request, and which part of a long conversation goes with a new
// question. A long conversation sent whole costs more with every turn and in the end no model
// takes it: the newest messages go as they are, older long ones are shortened, and what is older
// still is left out. A file the user attached earlier is not shortened: it goes whole for as
// long as it fits, because the next question is usually about it.
const REQUEST_CHARS = 200000; // the most one request carries in all
const QUESTION_CHARS = 180000; // a question with the files attached to it
const ADDED_CHARS = REQUEST_CHARS - QUESTION_CHARS; // what the app adds to a question: search results, pages, notes
const HISTORY_CHARS = 48000; // what was written earlier in the conversation, without attached files
const HISTORY_MESSAGES = 200; // and at most this many messages of it
const OLD_MESSAGE_CHARS = 8000; // an older message longer than this is shortened

// What the model reads in place of an earlier file that no longer fits.
const FILE_LEFT_OUT =
  "[Not sent again: this file no longer fits with the conversation. If you need it, ask the user to attach it again.]";

/** A message as what was typed and the files attached after it (see withFiles in src/domain.ts). */
function parts(whole) {
  const at = whole.search(/(?:^|\n\n)<file name="[^"\n]*">\n/);
  if (at < 0) return { typed: whole, files: [] };
  const tail = whole.slice(at).replace(/^\n\n/, "");
  const files = tail.match(/<file name="[^"\n]*">\n[\s\S]*?\n<\/file>(?=\n\n<file name="|$)/g);
  // Anything that does not read as a list of files is ordinary text.
  if (!files || files.join("\n\n") !== tail) return { typed: whole, files: [] };
  return { typed: whole.slice(0, at), files };
}

/**
 * The part of `context` (oldest first) to send with the question `text`. Messages kept unchanged
 * are the same objects; nothing given is changed.
 * @param {{role:string, text:string}[]} context
 * @param {string} text
 * @param {{budget?:number, total?:number, each?:number, count?:number}} [limits]
 */
function fitContext(context, text, limits = {}) {
  const { budget = HISTORY_CHARS, total = REQUEST_CHARS, each = OLD_MESSAGE_CHARS, count = HISTORY_MESSAGES } = limits;
  const list = Array.isArray(context) ? context : [];
  // Everything earlier together, and within it what was written.
  let left = total - String(text ?? "").length - ADDED_CHARS;
  let room = Math.min(budget, left);
  const kept = [];
  for (let i = list.length - 1; i >= 0 && room > 0 && kept.length < count; i--) {
    const message = list[i];
    const whole = String(message?.text ?? "");
    const { typed, files } = parts(whole);
    // The last exchange is read as it was written; before that, the start and the end of a long
    // message say what it was.
    const recent = list.length - 1 - i < 2;
    let body = !recent && typed.length > each ? `${typed.slice(0, each - 2000)}\n…\n${typed.slice(-1500)}` : typed;
    const last = body.length > room;
    if (last) {
      if (room < 1500) break;
      body = `${body.slice(0, room - 2)}\n…`;
    }
    room -= body.length;
    left -= body.length;
    const sent = files.map((file) => {
      if (file.length <= left) {
        left -= file.length;
        return file;
      }
      return `${file.slice(0, file.indexOf("\n"))}\n${FILE_LEFT_OUT}\n</file>`;
    });
    const now = sent.length ? [body, ...sent].join("\n\n") : body;
    kept.unshift(now === whole ? message : { ...message, text: now });
    if (last) break;
  }
  // A conversation starts with the user.
  while (kept.length && kept[0].role !== "user") kept.shift();
  return kept;
}

module.exports = { fitContext, REQUEST_CHARS, QUESTION_CHARS, ADDED_CHARS, HISTORY_CHARS, HISTORY_MESSAGES, OLD_MESSAGE_CHARS };
