// Documents attached to a question (PDF, Word, PowerPoint, Excel) are turned into plain text on
// this device: the models here read text, and nothing is uploaded anywhere to convert a file.
import { ATTACH_MAX } from "./domain";
import { t } from "./i18n";

export const isDocument = (file: { name: string }) =>
  /\.(pdf|docx|pptx|xlsx)$/i.test(file.name);

const MAX_ENTRY = 30_000_000;
/** The files inside a ZIP (what .docx, .pptx and .xlsx are), read without a library. */
export async function unzip(data: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const result = new Map<string, Uint8Array>();

  // Find End of Central Directory record (signature 0x06054b50)
  let eocdOffset = -1;
  for (let i = data.length - 4; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("not a zip");

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  // Walk central directory
  let offset = centralDirOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > data.length) break;
    if (view.getUint32(offset, true) !== 0x02014b50) break;

    const compressionMethod = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const nameStart = offset + 46;

    if (nameStart + nameLength > data.length) break;
    const nameBytes = new Uint8Array(data.buffer, data.byteOffset + nameStart, nameLength);
    const name = new TextDecoder("utf-8").decode(nameBytes);

    // Read local header
    const localOffset = localHeaderOffset;
    if (localOffset + 30 > data.length) {
      offset += 46 + nameLength + extraLength + commentLen;
      continue;
    }
    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      offset += 46 + nameLength + extraLength + commentLen;
      continue;
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;

    if (dataStart + compressedSize > data.length) {
      offset += 46 + nameLength + extraLength + commentLen;
      continue;
    }

    // Skip directories
    if (name.endsWith("/")) {
      offset += 46 + nameLength + extraLength + commentLen;
      continue;
    }

    // Skip entries with unsupported compression method
    if (compressionMethod !== 0 && compressionMethod !== 8) {
      offset += 46 + nameLength + extraLength + commentLen;
      continue;
    }

    // Skip entries with uncompressed size too large
    if (uncompressedSize > MAX_ENTRY) {
      offset += 46 + nameLength + extraLength + commentLen;
      continue;
    }

    const entryData = new Uint8Array(data.buffer, data.byteOffset + dataStart, compressedSize);
    let content: Uint8Array;
    if (compressionMethod === 0) {
      content = entryData;
    } else {
      // deflate (method 8)
      const stream = new DecompressionStream("deflate-raw");
      const writer = stream.writable.getWriter();
      await writer.write(entryData as unknown as BufferSource);
      await writer.close();
      const chunks: Uint8Array[] = [];
      const reader = stream.readable.getReader();
      // The size a file claims is not trusted: stop once what comes out passes the limit.
      let grown = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        grown += value.length;
        if (grown > MAX_ENTRY) {
          await reader.cancel();
          throw new Error("zip entry too large");
        }
        chunks.push(value);
      }
      const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
      content = new Uint8Array(totalLength);
      let pos = 0;
      for (const c of chunks) {
        content.set(c, pos);
        pos += c.length;
      }
    }
    result.set(name, content);

    offset += 46 + nameLength + extraLength + commentLen;
  }

  return result;
}

export function xmlText(xml: string): string {
  const point = (n: number) => (Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
  // &amp; last, so "&amp;lt;" stays the text "&lt;".
  return xml
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => point(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => point(parseInt(hex, 16)))
    .replace(/&amp;/g, "&");
}

export function docxText(documentXml: string): string {
  let text = documentXml
    .replace(/<w:tab\s*\/>/g, "\t")
    .replace(/<w:br\s*\/>/g, "\n")
    .replace(/<w:cr\s*\/>/g, "\n")
    .replace(/<\/w:tc>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "");

  text = xmlText(text);
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return text;
}

export function pptxText(slides: string[]): string {
  const slideOutputs: string[] = [];
  for (let i = 0; i < slides.length; i++) {
    const slideXml = slides[i];
    let text = slideXml
      .replace(/<\/a:p>/g, "\n")
      .replace(/<[^>]+>/g, "");
    text = xmlText(text);
    const lines = text.split("\n").filter((line) => line.trim() !== "");
    if (lines.length === 0) continue;
    slideOutputs.push(`[slide ${i + 1}]\n${lines.join("\n")}`);
  }
  return slideOutputs.join("\n\n");
}

function columnIndexFromRef(ref: string): number {
  let idx = 0;
  for (const ch of ref) {
    if (ch >= "A" && ch <= "Z") {
      idx = idx * 26 + (ch.charCodeAt(0) - 65 + 1);
    }
  }
  return idx - 1;
}

export function xlsxText(sheets: string[], sharedStringsXml: string | null): string {
  // Parse shared strings
  const sharedStrings: string[] = [];
  if (sharedStringsXml) {
    const siMatches = sharedStringsXml.match(/<si>[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      const tMatches = si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? [];
      let str = "";
      for (const tMatch of tMatches) {
        str += tMatch.replace(/<t[^>]*>([\s\S]*?)<\/t>/, "$1");
      }
      sharedStrings.push(xmlText(str));
    }
  }

  const sheetOutputs: string[] = [];
  for (let s = 0; s < sheets.length; s++) {
    const sheetXml = sheets[s];
    const rowMatches = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) ?? [];
    const rows: string[] = [];

    for (const rowXml of rowMatches) {
      const cellMatches = rowXml.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g) ?? [];
      const cells = new Map<number, string>();

      for (const cellXml of cellMatches) {
        const rMatch = cellXml.match(/r="([A-Z]+)(\d+)"/);
        let colIdx = -1;
        if (rMatch) {
          colIdx = columnIndexFromRef(rMatch[1]);
        }

        let value = "";
        const tMatch = cellXml.match(/t="([^"]*)"/);
        const cellType = tMatch ? tMatch[1] : "";

        if (cellType === "s") {
          const vMatch = cellXml.match(/<v>([\s\S]*?)<\/v>/);
          if (vMatch) {
            const idx = Number(vMatch[1]);
            value = sharedStrings[idx] ?? "";
          }
        } else if (cellType === "inlineStr") {
          const tContentMatch = cellXml.match(/<is>\s*<t[^>]*>([\s\S]*?)<\/t>\s*<\/is>/);
          if (tContentMatch) {
            value = xmlText(tContentMatch[1]);
          }
        } else {
          const vMatch = cellXml.match(/<v>([\s\S]*?)<\/v>/);
          if (vMatch) {
            value = xmlText(vMatch[1]);
          }
        }

        if (colIdx >= 0) {
          cells.set(colIdx, value);
        } else {
          // No r attribute, append in order
          const nextIdx = cells.size;
          cells.set(nextIdx, value);
        }
      }

      if (cells.size === 0) continue;

      const maxCol = Math.max(...cells.keys());
      const rowValues: string[] = [];
      for (let c = 0; c <= maxCol; c++) {
        rowValues.push(cells.get(c) ?? "");
      }
      // Drop trailing empty values
      while (rowValues.length > 0 && rowValues[rowValues.length - 1] === "") {
        rowValues.pop();
      }
      if (rowValues.some((v) => v !== "")) {
        rows.push(rowValues.join("\t"));
      }
    }

    if (rows.length > 0) {
      sheetOutputs.push(`[sheet ${s + 1}]\n${rows.join("\n")}`);
    }
  }
  return sheetOutputs.join("\n\n");
}

export async function readDocument(file: {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}): Promise<{ name: string; text: string; image?: string; thumb?: string }> {
  if (file.size > 25_000_000) {
    throw new Error(t("{name}: 파일이 너무 큽니다.", { name: file.name }));
  }

  let text = "";
  const data = new Uint8Array(await file.arrayBuffer());

  if (/\.pdf$/i.test(file.name)) {
    try {
      const { pdfText } = await import("./pdf-text");
      text = await pdfText(data);
    } catch {
      throw new Error(t("{name}: 파일을 읽지 못했습니다.", { name: file.name }));
    }
  } else if (/\.docx$/i.test(file.name)) {
    let entries: Map<string, Uint8Array>;
    try {
      entries = await unzip(data);
    } catch {
      throw new Error(t("{name}: 파일을 읽지 못했습니다.", { name: file.name }));
    }
    const docXml = entries.get("word/document.xml");
    if (!docXml) throw new Error(t("{name}: 파일을 읽지 못했습니다.", { name: file.name }));
    text = docxText(new TextDecoder().decode(docXml));
  } else if (/\.pptx$/i.test(file.name)) {
    let entries: Map<string, Uint8Array>;
    try {
      entries = await unzip(data);
    } catch {
      throw new Error(t("{name}: 파일을 읽지 못했습니다.", { name: file.name }));
    }
    const slideEntries: { num: number; xml: string }[] = [];
    for (const [name, content] of entries) {
      const match = name.match(/^ppt\/slides\/slide(\d+)\.xml$/);
      if (match) {
        slideEntries.push({ num: Number(match[1]), xml: new TextDecoder().decode(content) });
      }
    }
    slideEntries.sort((a, b) => a.num - b.num);
    if (slideEntries.length === 0) throw new Error(t("{name}: 파일을 읽지 못했습니다.", { name: file.name }));
    text = pptxText(slideEntries.map((e) => e.xml));
  } else if (/\.xlsx$/i.test(file.name)) {
    let entries: Map<string, Uint8Array>;
    try {
      entries = await unzip(data);
    } catch {
      throw new Error(t("{name}: 파일을 읽지 못했습니다.", { name: file.name }));
    }
    const sheetEntries: { num: number; xml: string }[] = [];
    let sharedStringsXml: string | null = null;
    for (const [name, content] of entries) {
      const sheetMatch = name.match(/^xl\/worksheets\/sheet(\d+)\.xml$/);
      if (sheetMatch) {
        sheetEntries.push({ num: Number(sheetMatch[1]), xml: new TextDecoder().decode(content) });
      } else if (name === "xl/sharedStrings.xml") {
        sharedStringsXml = new TextDecoder().decode(content);
      }
    }
    sheetEntries.sort((a, b) => a.num - b.num);
    if (sheetEntries.length === 0) throw new Error(t("{name}: 파일을 읽지 못했습니다.", { name: file.name }));
    text = xlsxText(sheetEntries.map((e) => e.xml), sharedStringsXml);
  } else {
    throw new Error(t("{name}: 파일을 읽지 못했습니다.", { name: file.name }));
  }

  text = text.trim();
  if (!text) {
    throw new Error(
      t("{name}: 읽을 글자가 없습니다. 스캔한 문서라면 이미지로 붙여 주세요.", { name: file.name }),
    );
  }

  if (text.length > ATTACH_MAX) {
    throw new Error(t("{name}: 파일이 너무 큽니다.", { name: file.name }));
  }

  return { name: file.name.slice(0, 200), text };
}