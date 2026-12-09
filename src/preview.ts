// A block of HTML or SVG in an answer can be looked at instead of read. It is drawn in a frame
// that runs no script (the frame's sandbox) and fetches nothing (the policy below).

/** The code without an XML declaration in front of it. */
const bare = (code: string) => code.trim().replace(/^<\?xml\b[^>]*\?>\s*/i, "");
const isSvg = (lang: string, code: string) =>
  lang === "svg" || ((lang === "xml" || !lang) && /^<svg\b/i.test(bare(code)));

/** Whether a code block is something that can be drawn: HTML or SVG. */
export function canPreview(lang: string | undefined, code: string): boolean {
  if (!code.trim()) return false;
  const name = (lang ?? "").toLowerCase();
  if (name === "html" || isSvg(name, code)) return true;
  return !name && /^(<!doctype\s+html|<html\b)/i.test(code.trim());
}

/** Nothing from the network: styles written in the document, pictures and fonts carried inside it. */
export const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";

/** The document shown in the preview frame. The policy comes before anything the code brings. */
export function previewDoc(lang: string | undefined, code: string): string {
  const policy = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;
  const name = (lang ?? "").toLowerCase();
  if (isSvg(name, code))
    return `<!doctype html><html><head><meta charset="utf-8">${policy}<style>html,body{margin:0;height:100%}body{display:grid;place-items:center;background:#fff}svg{max-width:100%;max-height:100vh}</style></head><body>${bare(code)}</body></html>`;
  const html = code.trim();
  if (/<head\b/i.test(html)) return html.replace(/<head\b[^>]*>/i, (head) => head + policy);
  // A piece of a page, not a whole one, gets a plain page around it.
  const piece = !/<(html|body)\b/i.test(html);
  return `<!doctype html><meta charset="utf-8">${policy}${piece ? "<style>body{margin:16px;font-family:system-ui,sans-serif;color:#222;background:#fff}</style>" : ""}${html}`;
}
