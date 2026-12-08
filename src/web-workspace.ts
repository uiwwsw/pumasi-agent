// Code mode on the web: read and write files inside the one folder the user picked in the
// browser's own folder dialog (File System Access API). The same rules as electron/workspace.cjs:
// nothing outside that folder, no secret files, no binary or oversized files.
import i18n from "../electron/i18n.cjs";
import secretNames from "../electron/secret-names.cjs";

const tr = (s: string) => i18n.tr(s) as string;
const isSecretName = secretNames.isSecretName as (name: string) => boolean;
const SKIP = new Set([".git", "node_modules", ".DS_Store", "dist", "build", ".next", ".venv"]);
const OUTSIDE = "열어 둔 폴더 밖의 파일은 다룰 수 없습니다.";

/** The part of FileSystemDirectoryHandle this file uses, so a test can stand in for a folder. */
export type DirHandle = {
  kind: "directory";
  name: string;
  values(): AsyncIterable<DirHandle | FileHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  removeEntry(name: string): Promise<void>;
};
export type FileHandle = {
  kind: "file";
  name: string;
  getFile(): Promise<{ size: number; text(): Promise<string> }>;
  createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void> }>;
};

/** Whether this browser can open a folder for reading and writing. */
export const canOpenFolder = () => typeof window !== "undefined" && typeof (window as any).showDirectoryPicker === "function";

export function createWebWorkspace() {
  let root: DirHandle | null = null;

  /** Path segments of a path inside the folder. A way out of the folder is refused. */
  const parts = (rel: string) => {
    if (!root) throw new Error(tr("먼저 폴더를 열어 주세요."));
    const text = String(rel ?? "");
    if (/^([\\/]|[A-Za-z]:)/.test(text) || text.includes("\0")) throw new Error(tr(OUTSIDE));
    const segments = text.split(/[\\/]/).filter((s) => s !== "" && s !== ".");
    if (segments.includes("..")) throw new Error(tr(OUTSIDE));
    return segments;
  };
  const dirAt = async (segments: string[], create = false) => {
    let dir = root as DirHandle;
    for (const s of segments) dir = await dir.getDirectoryHandle(s, { create });
    return dir;
  };
  const fileAt = async (rel: string, create = false) => {
    const segments = parts(rel);
    const name = segments.pop();
    if (!name) throw new Error(tr("파일이 아닙니다."));
    if (isSecretName(name)) throw new Error(tr("비밀 정보가 들어 있을 수 있는 파일이라 열지 않습니다."));
    const dir = await dirAt(segments, create);
    return { dir, name, handle: await dir.getFileHandle(name, { create }), path: [...segments, name].join("/") };
  };
  const textOf = async (handle: FileHandle) => {
    const file = await handle.getFile();
    if (file.size > 1_000_000) throw new Error(tr("파일이 너무 큽니다 (1MB 초과)."));
    const text = await file.text();
    if (text.slice(0, 8000).includes("\0")) throw new Error(tr("바이너리 파일이라 열 수 없습니다."));
    return { text, size: file.size };
  };

  return {
    /** A page has no path to a folder: the folder is known by its name. */
    allow(handle: DirHandle) {
      if (handle?.kind !== "directory") throw new Error(tr("디렉터리가 아닙니다."));
      root = handle;
      return { root: `web:${handle.name}`, name: handle.name };
    },
    current() {
      return root ? { root: `web:${root.name}`, name: root.name } : null;
    },
    async list(rel: string) {
      const segments = parts(rel);
      const dir = await dirAt(segments);
      const out: { path: string; name: string; dir: boolean }[] = [];
      for await (const entry of dir.values()) {
        if (entry.name === ".git" || entry.name === "node_modules" || entry.name === ".DS_Store") continue;
        out.push({ path: [...segments, entry.name].join("/"), name: entry.name, dir: entry.kind === "directory" });
      }
      out.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name)));
      return out.slice(0, 2000);
    },
    async read(rel: string) {
      const f = await fileAt(rel);
      return { path: rel, ...(await textOf(f.handle)) };
    },
    async write(rel: string, text: string) {
      if (typeof text !== "string") throw new Error(tr("저장할 내용이 올바르지 않습니다."));
      if (text.length > 2_000_000) throw new Error(tr("저장할 내용이 너무 깁니다."));
      const f = await fileAt(rel, true);
      const out = await f.handle.createWritable();
      await out.write(text);
      await out.close();
      return { path: rel, size: (await f.handle.getFile()).size };
    },
    /** Delete one file in the folder (used only to undo a file the agent created). */
    async remove(rel: string) {
      const f = await fileAt(rel);
      await f.dir.removeEntry(f.name);
    },
    /** Lines containing the text (case-insensitive) in readable files under the folder. */
    async search(query: string, { maxHits = 100, maxFiles = 5000 } = {}) {
      if (!root) throw new Error(tr("먼저 폴더를 열어 주세요."));
      const q = String(query ?? "").toLowerCase();
      if (!q.trim()) return [];
      const hits: { path: string; line: number; text: string }[] = [];
      let files = 0;
      const walk = async (dir: DirHandle, prefix: string) => {
        let entries: (DirHandle | FileHandle)[] = [];
        try {
          for await (const e of dir.values()) entries.push(e);
        } catch {
          return;
        }
        entries = entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const e of entries) {
          if (hits.length >= maxHits || files >= maxFiles) return;
          if (SKIP.has(e.name)) continue;
          const path = prefix ? `${prefix}/${e.name}` : e.name;
          if (e.kind === "directory") await walk(e, path);
          else if (!isSecretName(e.name)) {
            files++;
            let text: string;
            try {
              text = (await textOf(e)).text;
            } catch {
              continue;
            }
            if (text.includes("\0")) continue;
            text.split("\n").forEach((line, i) => {
              if (hits.length < maxHits && line.toLowerCase().includes(q)) hits.push({ path, line: i + 1, text: line.slice(0, 300) });
            });
          }
        }
      };
      await walk(root, "");
      return hits;
    },
  };
}
