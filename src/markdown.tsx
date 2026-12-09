// Answers come back as Markdown, the way every chat model writes. Render it instead of showing
// the raw marks. Raw HTML is never run: the only tag models commonly emit, <br>, becomes a line
// break, and everything else stays visible as text.
import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { CopyButton } from "./message-actions";
import { Eye, Code } from "lucide-react";
import { t } from "./i18n";
import { canPreview, previewDoc } from "./preview";

const BR = "";
export type Node = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
};

/** Swap <br> for a marker, leaving code spans and fenced blocks exactly as written. */
export function markBreaks(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : part.replace(/<br\s*\/?>/gi, BR)))
    .join("");
}

const outsideCode = (text: string, fn: (part: string) => string) =>
  text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : fn(part)))
    .join("");
// Something a formula has and a price does not: a command, a power, an index, an equals sign.
const MATHY = /^[a-zA-Z]$|[\\^_=]|[a-zA-Z]\s*[+\-*/<>]\s*[a-zA-Z0-9]/;
/**
 * Formulas the way models write them, turned into the one form the renderer reads ($$…$$).
 * \( … \) and \[ … \] always are formulas. A single-dollar pair is one only when what is between
 * looks like a formula, so "$5 and $10" stays as written. Code is left alone.
 */
export function markMath(text: string): string {
  return outsideCode(text, (part) =>
    part
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, body: string) => `\n\n$$\n${body.trim()}\n$$\n\n`)
      .replace(/\\\(([^\n]+?)\\\)/g, (_, body: string) => `$$${body.trim()}$$`)
      .replace(/(^|[^$\\])\$([^\s$][^$\n]*?)\$(?![$\d])/g, (all: string, lead: string, body: string) =>
        /\s$/.test(body) || !MATHY.test(body) ? all : `${lead}$$${body}$$`,
      ),
  );
}

function breaks() {
  const walk = (node: Node) => {
    if (!node.children) return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text" || !child.value?.includes(BR)) {
        walk(child);
        return [child];
      }
      return child.value.split(BR).flatMap((value, i) => [
        ...(i ? [{ type: "element", tagName: "br", properties: {}, children: [] } as Node] : []),
        ...(value ? [{ type: "text", value }] : []),
      ]);
    });
  };
  return (tree: Node) => walk(tree);
}

const textOf = (node?: Node): string =>
  !node ? "" : node.type === "text" ? (node.value ?? "") : (node.children ?? []).map(textOf).join("");

/** Extract plain text from a hast node, collapsing line breaks to spaces. */
function textOfNode(node?: Node): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  if (node.tagName === "br") return " ";
  return (node.children ?? []).map(textOfNode).join("");
}

/** Convert a hast table node to tab-separated text for copying to a spreadsheet. */
export function tableText(node?: Node): string {
  if (!node || node.tagName !== "table") return "";
  const rows = (node.children ?? []).filter((c) => c.tagName === "thead" || c.tagName === "tbody" || c.tagName === "tr");
  const lines: string[] = [];
  for (const section of rows) {
    const trs = section.tagName === "tr" ? [section] : (section.children ?? []).filter((c) => c.tagName === "tr");
    for (const tr of trs) {
      const cells = (tr.children ?? []).filter((c) => c.tagName === "th" || c.tagName === "td");
      if (cells.length === 0) continue;
      const cellTexts = cells.map((cell) => textOfNode(cell).replace(/\n/g, " ").trim());
      lines.push(cellTexts.join("\t"));
    }
  }
  return lines.join("\n");
}

/** A block of code: its language named above it, a preview button for HTML/SVG, and a copy button. */
function CodeBlock({ node, children }: { node?: Node; children?: React.ReactNode }) {
  const code = node?.children?.find((c) => c.tagName === "code");
  const names = code?.properties?.className;
  const lang = (Array.isArray(names) ? names : [])
    .map(String)
    .find((c) => c.startsWith("language-"))
    ?.slice(9);
  const text = textOf(code).replace(/\n$/, "");
  const [showPreview, setShowPreview] = useState(false);
  const previewable = canPreview(lang, text);

  return (
    <div className="md-code">
      <div className="md-code-head">
        <span>{lang || t("코드")}</span>
        <span className="md-code-actions">
          {previewable && (
            <button
              type="button"
              className="msg-action"
              aria-pressed={showPreview}
              aria-label={showPreview ? t("코드 보기") : t("미리보기")}
              title={showPreview ? t("코드 보기") : t("미리보기")}
              onClick={() => setShowPreview(!showPreview)}
            >
              {showPreview ? <Code size={14} /> : <Eye size={14} />}
            </button>
          )}
          <CopyButton text={text} label={t("코드 복사")} />
        </span>
      </div>
      {showPreview && previewable ? (
        <iframe
          className="md-preview"
          title={t("미리보기 (스크립트는 실행하지 않습니다)")}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={previewDoc(lang, text)}
        />
      ) : (
        <pre>{children}</pre>
      )}
    </div>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        // One "~" is a range in Korean ("2시간~3시간"), not the start of struck-out text.
        // Formulas are marked with $$ by markMath; a lone $ is money and stays text.
        remarkPlugins={[[remarkGfm, { singleTilde: false }], [remarkMath, { singleDollarTextMath: false }]]}
        // Code is coloured by the language its block names; an unnamed block is left plain.
        // A formula that cannot be drawn is shown as it was written, not as an error.
        rehypePlugins={[breaks, rehypeHighlight, [rehypeKatex, { throwOnError: false, errorColor: "currentColor" }]]}
        components={{
          pre: CodeBlock as never,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
          // No remote images: an answer must not make the app fetch arbitrary addresses.
          img: ({ src, alt }) => (
            <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer noopener">
              {alt || (typeof src === "string" ? src : "")}
            </a>
          ),
          table: ({ node, children }) => (
            <div className="md-table">
              <div className="md-table-head">
                <CopyButton text={tableText(node)} label={t("표 복사")} />
              </div>
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {markMath(markBreaks(text))}
      </ReactMarkdown>
    </div>
  );
}
