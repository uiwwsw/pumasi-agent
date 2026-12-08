import test from "node:test";
import assert from "node:assert/strict";
import { createWebWorkspace, DirHandle, FileHandle } from "../src/web-workspace.ts";

// Extended DirHandle for test setup with addEntry helper
type TestDirHandle = DirHandle & {
  addEntry(entry: DirHandle | FileHandle): void;
};

// Copied from electron/secret-names.cjs for test use
function isSecretName(basename: string) {
  if (/^\.env(\..*)?$/.test(basename) && basename !== ".env.example") {
    return true;
  }
  if (/\.(pem|key|p12|pfx|keystore|jks)$/.test(basename)) {
    return true;
  }
  if (/^id_(rsa|ed25519)($|[^a-zA-Z0-9])/.test(basename)) {
    return true;
  }
  if (basename === "credentials.json" || basename === ".npmrc") {
    return true;
  }
  return false;
}

function createFakeFileHandle(name: string, content: string = ""): FileHandle {
  let fileContent = content;
  return {
    kind: "file",
    name,
    getFile() {
      return Promise.resolve({
        size: new TextEncoder().encode(fileContent).length,
        text() {
          return Promise.resolve(fileContent);
        },
      });
    },
    createWritable() {
      let written = "";
      return Promise.resolve({
        write(text: string) {
          written += text;
          return Promise.resolve();
        },
        close() {
          fileContent = written;
          return Promise.resolve();
        },
      });
    },
  };
}

function createFakeDirHandle(name: string): TestDirHandle {
  const entries = new Map<string, DirHandle | FileHandle>();

  const handle: TestDirHandle = {
    kind: "directory",
    name,
    async *values() {
      for (const entry of entries.values()) {
        yield entry;
      }
    },
    getDirectoryHandle(name: string, options?: { create?: boolean }) {
      if (entries.has(name)) {
        const existing = entries.get(name)!;
        if (existing.kind === "directory") return Promise.resolve(existing);
        return Promise.reject(new Error("이미 파일이 존재합니다."));
      }
      if (options?.create) {
        const dir = createFakeDirHandle(name);
        entries.set(name, dir);
        return Promise.resolve(dir);
      }
      return Promise.reject(new Error(`디렉터리 '${name}'을(를) 찾을 수 없습니다.`));
    },
    getFileHandle(name: string, options?: { create?: boolean }) {
      if (entries.has(name)) {
        const existing = entries.get(name)!;
        if (existing.kind === "file") return Promise.resolve(existing);
        return Promise.reject(new Error("이미 디렉터리가 존재합니다."));
      }
      if (options?.create) {
        const file = createFakeFileHandle(name);
        entries.set(name, file);
        return Promise.resolve(file);
      }
      return Promise.reject(new Error(`파일 '${name}'을(를) 찾을 수 없습니다.`));
    },
    removeEntry(name: string) {
      if (!entries.has(name)) {
        return Promise.reject(new Error(`항목 '${name}'을(를) 찾을 수 없습니다.`));
      }
      entries.delete(name);
      return Promise.resolve();
    },
    addEntry(entry: DirHandle | FileHandle) {
      entries.set(entry.name, entry);
    },
  };

  return handle;
}

test("web-workspace allow / current", async () => {
  const ws = createWebWorkspace();
  const fakeRoot = createFakeDirHandle("my-project");

  // before allow, current returns null
  assert.equal(ws.current(), null);

  // list before allow rejects
  try {
    await ws.list("");
    assert.fail("should have thrown");
  } catch (e: any) {
    assert.ok(e.message.includes("먼저 폴더를 열어 주세요"));
  }

  // allow returns root and name
  const result = ws.allow(fakeRoot);
  assert.equal(result.root, "web:my-project");
  assert.equal(result.name, "my-project");

  // current returns the same
  const current = ws.current();
  assert.equal(current?.root, "web:my-project");
  assert.equal(current?.name, "my-project");

  // list after allow works
  const listResult = await ws.list("");
  assert.deepEqual(listResult, []);
});

test("web-workspace list orders dirs first then files, hides .git and node_modules", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");

  // create some entries
  const adir = createFakeDirHandle("adir");
  const bdir = createFakeDirHandle("bdir");
  const cdir = createFakeDirHandle(".git");
  const ndir = createFakeDirHandle("node_modules");
  const afile = createFakeFileHandle("afile.txt", "a");
  const bfile = createFakeFileHandle("bfile.txt", "b");

  root.addEntry(adir);
  root.addEntry(bdir);
  root.addEntry(cdir);
  root.addEntry(ndir);
  root.addEntry(afile);
  root.addEntry(bfile);

  ws.allow(root);

  const result = await ws.list("");
  const names = result.map((e) => e.name);
  // dirs first (adir, bdir), then files (afile.txt, bfile.txt)
  assert.deepEqual(names, ["adir", "bdir", "afile.txt", "bfile.txt"]);

  // .git and node_modules hidden
  assert.ok(!names.includes(".git"));
  assert.ok(!names.includes("node_modules"));

  // paths are relative posix
  const paths = result.map((e) => e.path);
  assert.deepEqual(paths, ["adir", "bdir", "afile.txt", "bfile.txt"]);
});

test("web-workspace list('src') gives nested paths", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");
  const src = createFakeDirHandle("src");
  const a = createFakeFileHandle("a.ts", "a");
  const b = createFakeFileHandle("b.ts", "b");

  src.addEntry(a);
  src.addEntry(b);
  root.addEntry(src);

  ws.allow(root);

  const result = await ws.list("src");
  const paths = result.map((e) => e.path);
  assert.deepEqual(paths, ["src/a.ts", "src/b.ts"]);
});

test("web-workspace read returns { path, text, size }", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");
  const file = createFakeFileHandle("hello.txt", "hello world");

  root.addEntry(file);

  ws.allow(root);

  const result = await ws.read("hello.txt");
  assert.equal(result.path, "hello.txt");
  assert.equal(result.text, "hello world");
  assert.equal(result.size, 11);
});

test("web-workspace read rejects secret files", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");

  const env = createFakeFileHandle(".env", "SECRET=1");
  const pem = createFakeFileHandle("key.pem", "pem");
  const key = createFakeFileHandle("id_rsa", "private");

  root.addEntry(env);
  root.addEntry(pem);
  root.addEntry(key);

  ws.allow(root);

  try {
    await ws.read(".env");
    assert.fail("should have thrown");
  } catch (e: any) {
    assert.ok(e.message.includes("비밀 정보"));
  }

  try {
    await ws.read("key.pem");
    assert.fail("should have thrown");
  } catch (e: any) {
    assert.ok(e.message.includes("비밀 정보"));
  }

  try {
    await ws.read("id_rsa");
    assert.fail("should have thrown");
  } catch (e: any) {
    assert.ok(e.message.includes("비밀 정보"));
  }
});

test("web-workspace read rejects paths outside root", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");

  ws.allow(root);

  for (const rel of ["../x", "/etc/passwd", "a/../../b", ".env", "key.pem", "id_rsa"]) {
    try {
      await ws.read(rel);
      assert.fail(`should have thrown for ${rel}`);
    } catch (e: any) {
      assert.ok(e.message.includes("폴더 밖") || e.message.includes("비밀 정보") || e.message.includes("먼저 폴더"));
    }
  }
});

test("web-workspace read rejects NUL character and large files", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");

  const binaryFile = createFakeFileHandle("binary.bin", "hello\0world");
  const largeFile = createFakeFileHandle("large.txt", "x".repeat(1_000_001));

  root.addEntry(binaryFile);
  root.addEntry(largeFile);

  ws.allow(root);

  try {
    await ws.read("binary.bin");
    assert.fail("should have thrown for NUL");
  } catch (e: any) {
    assert.ok(e.message.includes("바이너리"));
  }

  try {
    await ws.read("large.txt");
    assert.fail("should have thrown for large file");
  } catch (e: any) {
    assert.ok(e.message.includes("너무 큽니다"));
  }
});

test("web-workspace write creates parent folders and read gives back content", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");

  ws.allow(root);

  // Write creates nested dirs
  const result = await ws.write("a/b/c/test.txt", "hello");
  assert.equal(result.path, "a/b/c/test.txt");
  assert.equal(result.size, 5);

  // Read gives back what was written
  const readResult = await ws.read("a/b/c/test.txt");
  assert.equal(readResult.text, "hello");
});

test("web-workspace write rejects secret filenames and outside paths", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");

  ws.allow(root);

  try {
    await ws.write(".env", "x");
    assert.fail("should have thrown");
  } catch (e: any) {
    assert.ok(e.message.includes("비밀 정보"));
  }

  try {
    await ws.write("../out.txt", "x");
    assert.fail("should have thrown");
  } catch (e: any) {
    assert.ok(e.message.includes("폴더 밖"));
  }
});

test("web-workspace remove deletes a file", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");
  const file = createFakeFileHandle("test.txt", "hello");

  root.addEntry(file);

  ws.allow(root);

  // First read works
  const before = await ws.read("test.txt");
  assert.equal(before.text, "hello");

  // Remove the file
  await ws.remove("test.txt");

  // Now read should reject
  try {
    await ws.read("test.txt");
    assert.fail("should have thrown");
  } catch (e: any) {
    assert.ok(e.message.includes("찾을 수 없습니다") || e.message.includes("not found"));
  }
});

test("web-workspace search finds lines case-insensitively", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");

  const file1 = createFakeFileHandle("a.ts", "TODO: fix this\nconst x = 1;\ntodo: another");
  const file2 = createFakeFileHandle("b.ts", "no match here");
  const secretFile = createFakeFileHandle(".env", "TODO: secret");

  const src = createFakeDirHandle("src");
  src.addEntry(file1);
  root.addEntry(src);
  root.addEntry(file2);
  root.addEntry(secretFile);

  ws.allow(root);

  const hits = await ws.search("todo");
  // Should find 2 hits (2 in a.ts)
  // .env should be skipped by isSecretName
  assert.equal(hits.length, 2);
  assert.ok(hits.some((h) => h.path === "src/a.ts" && h.line === 1));
  assert.ok(hits.some((h) => h.path === "src/a.ts" && h.line === 3));
  // .env should not appear
  assert.ok(!hits.some((h) => h.path === ".env"));
});

test("web-workspace search skips node_modules and secret-named files", async () => {
  const ws = createWebWorkspace();
  const root = createFakeDirHandle("root");

  const nmFile = createFakeFileHandle("index.js", "TODO: in node_modules");
  const secretFile = createFakeFileHandle("credentials.json", "TODO: secret");
  const normalFile = createFakeFileHandle("normal.txt", "TODO: normal");

  const nmDir = createFakeDirHandle("node_modules");
  nmDir.addEntry(nmFile);
  root.addEntry(nmDir);
  root.addEntry(secretFile);
  root.addEntry(normalFile);

  ws.allow(root);

  const hits = await ws.search("TODO");
  // Only normal.txt should be found
  assert.equal(hits.length, 1);
  assert.equal(hits[0].path, "normal.txt");
  assert.equal(hits[0].line, 1);
});