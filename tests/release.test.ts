import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const yaml = createRequire(import.meta.url)("js-yaml");
const script = fileURLToPath(
  new URL("../scripts/publish-release.mjs", import.meta.url),
);
function fixture(fn: (root: string, files: string[]) => void) {
  const root = mkdtempSync(path.join(tmpdir(), "aurora-release-"));
  const assets = path.join(root, "release-assets");
  const files: string[] = [];
  mkdirSync(assets);
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ version: "0.1.2" }),
  );
  for (const [platform, arch] of [
    ["mac", "arm64"],
    ["mac", "x64"],
    ["linux", "x64"],
    ["linux", "arm64"],
  ]) {
    const dir = path.join(assets, `${platform}-${arch}`);
    mkdirSync(dir);
    const entries = [];
    for (const ext of platform === "mac" ? ["dmg", "zip"] : ["tar.gz"]) {
      const name = `Pumasi-Agent-0.1.2-${platform}-${arch}.${ext}`;
      const bytes = Buffer.alloc(1000001, arch === "arm64" ? 1 : 2);
      writeFileSync(path.join(dir, name), bytes);
      files.push(path.join(dir, name));
      entries.push({
        url: name,
        sha512: createHash("sha512").update(bytes).digest("base64"),
        size: bytes.length,
      });
      if (platform === "mac")
        writeFileSync(path.join(dir, name + ".blockmap"), "fixture blockmap");
    }
    if (platform === "mac")
      writeFileSync(
        path.join(dir, "latest-mac.yml"),
        yaml.dump({
          version: "0.1.2",
          files: entries,
          path: entries[0].url,
          sha512: entries[0].sha512,
        }),
      );
    writeFileSync(
      path.join(dir, `build-info-${platform}-${arch}.json`),
      JSON.stringify({
        version: "0.1.2",
        platform,
        arch,
        developerSigned: platform === "mac",
        notarized: platform === "mac",
      }),
    );
  }
  try {
    fn(root, files);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function verify(cwd: string) {
  return execFileSync(process.execPath, [script, "--verify-only"], {
    cwd,
    env: {
      ...process.env,
      GITHUB_REF: "refs/tags/v0.1.2",
      GITHUB_REPOSITORY: "uiwwsw/pumasi-agent",
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
test("release merges macOS architectures and verifies update checksums before publishing", () =>
  fixture((root) => {
    assert.match(verify(root), /Verified 6 installers/);
    assert.match(verify(root), /Verified 6 installers/);
    const merged = yaml.load(
      readFileSync(path.join(root, "release-assets/latest-mac.yml"), "utf8"),
    );
    assert.equal(merged.files.length, 4);
    assert.ok(merged.files.some((f: any) => f.url.endsWith("arm64.zip")));
    assert.ok(merged.files.some((f: any) => f.url.endsWith("x64.zip")));
    const manifest = JSON.parse(
      readFileSync(
        path.join(root, "release-assets/release-manifest.json"),
        "utf8",
      ),
    );
    assert.equal(manifest.signing["mac-arm64"].developerSigned, true);
    assert.deepEqual(
      manifest.assets
        .filter((a: any) => a.name.endsWith(".tar.gz"))
        .map((a: any) => a.name),
      [
        "Pumasi-Agent-0.1.2-linux-x64.tar.gz",
        "Pumasi-Agent-0.1.2-linux-arm64.tar.gz",
      ],
    );
    assert.ok(
      !manifest.assets.some((a: any) =>
        /windows|\.exe|^latest\.yml$/.test(a.name),
      ),
    );
    const notes = readFileSync(
      path.join(root, "release-assets/release-notes.md"),
      "utf8",
    );
    assert.ok(notes.includes("https://apps.microsoft.com/detail/9N87V24TLQ9M"));
    assert.ok(!notes.includes(".exe"));
  }));
test("missing Linux archive blocks publication", () =>
  fixture((root, files) => {
    rmSync(files.find((f) => f.endsWith("linux-arm64.tar.gz"))!);
    assert.throws(() => verify(root), /Missing or duplicate installer/);
  }));
test("unsigned macOS output cannot be published", () =>
  fixture((root) => {
    const file = path.join(
      root,
      "release-assets/mac-arm64/build-info-mac-arm64.json",
    );
    const report = JSON.parse(readFileSync(file, "utf8"));
    report.notarized = false;
    writeFileSync(file, JSON.stringify(report));
    assert.throws(() => verify(root), /signed and notarized/);
  }));
test("tampered installer aborts release before any GitHub write", () =>
  fixture((root, files) => {
    writeFileSync(files[0], Buffer.alloc(1000001, 9));
    assert.throws(() => verify(root), /checksum mismatch/);
  }));
test("missing platform metadata aborts release", () =>
  fixture((root) => {
    rmSync(path.join(root, "release-assets/mac-x64/latest-mac.yml"));
    assert.throws(() => verify(root), /Missing platform update feeds/);
  }));

test("every file the main process requires from outside electron/ is packaged", async () => {
  const fs = await import("node:fs");
  const files: string[] = yaml.load(
    fs.readFileSync("electron-builder.yml", "utf8"),
  ).files;
  const needed = new Set<string>();
  for (const f of fs
    .readdirSync("electron")
    .filter((n: string) => n.endsWith(".cjs")))
    for (const m of fs
      .readFileSync(`electron/${f}`, "utf8")
      .matchAll(/require\("\.\.\/([^"]+)"\)/g))
      needed.add(m[1]);
  assert.ok(needed.size > 0);
  for (const path of needed)
    assert.ok(
      files.includes(path) ||
        files.some(
          (g) => g.endsWith("/**/*") && path.startsWith(g.slice(0, -4)),
        ),
      `${path} is required by the main process but missing from electron-builder.yml files`,
    );
});
