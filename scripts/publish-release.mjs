import { readFile, readdir, writeFile, copyFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { createRequire } from "node:module";
const yaml = createRequire(import.meta.url)("js-yaml");
const pkg = JSON.parse(await readFile("package.json", "utf8"));
const tag = `v${pkg.version}`;
if (
  process.env.RELEASE_TAG !== tag &&
  process.env.GITHUB_REF !== `refs/tags/${tag}`
)
  throw new Error("Release tag must match package.json version.");
const repo = process.env.GITHUB_REPOSITORY;
if (repo !== "uiwwsw/pumasi-agent")
  throw new Error("Publishing is configured for uiwwsw/pumasi-agent only.");
const directory = "release-assets";
const expected = [
  `Pumasi-Agent-${pkg.version}-mac-arm64.dmg`,
  `Pumasi-Agent-${pkg.version}-mac-arm64.zip`,
  `Pumasi-Agent-${pkg.version}-mac-x64.dmg`,
  `Pumasi-Agent-${pkg.version}-mac-x64.zip`,
  `Pumasi-Agent-${pkg.version}-linux-x64.tar.gz`,
  `Pumasi-Agent-${pkg.version}-linux-arm64.tar.gz`,
];
const discovered = await readdir(directory, { recursive: true });
// Rechecking generated output must use the original runner artifacts, rather
// than treating flattened copies and merged feeds as a second input build.
const nestedBasenames = new Set(
  discovered
    .filter((name) => path.basename(name) !== name)
    .map((name) => path.basename(name)),
);
const names = discovered.filter(
  (name) => path.basename(name) !== name || !nestedBasenames.has(name),
);
const manifest = {
  version: pkg.version,
  tag,
  preview: true,
  signing: {},
  assets: [],
};
for (const name of expected) {
  const candidates = names.filter(
    (candidate) => path.basename(candidate) === name,
  );
  if (candidates.length !== 1)
    throw new Error(`Missing or duplicate installer: ${name}`);
  if (candidates[0] !== name)
    await copyFile(
      path.join(directory, candidates[0]),
      path.join(directory, name),
    );
  const bytes = await readFile(path.join(directory, name));
  if (bytes.length < 1000000)
    throw new Error(`Installer unexpectedly small: ${name}`);
  manifest.assets.push({
    name,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
  });
}
// Preserve both macOS architectures; parallel runners each produce latest-mac.yml.
const macFeeds = [];

for (const name of names) {
  const base = path.basename(name);
  if (/^build-info-.*\.json$/.test(base)) {
    const info = JSON.parse(await readFile(path.join(directory, name), "utf8"));
    if (info.version !== pkg.version)
      throw new Error("Build info version mismatch");
    manifest.signing[`${info.platform}-${info.arch}`] = info;
  }
  if (base === "latest-mac.yml") {
    const feed = yaml.load(await readFile(path.join(directory, name), "utf8"));
    if (feed.version !== pkg.version || !Array.isArray(feed.files))
      throw new Error("Update metadata version mismatch");
    for (const file of feed.files) {
      const decoded = decodeURIComponent(file.url);
      if (!expected.includes(decoded) || !decoded.includes("-mac-"))
        throw new Error(`Unexpected update file: ${decoded}`);
      const bytes = await readFile(path.join(directory, decoded));
      if (
        createHash("sha512").update(bytes).digest("base64") !== file.sha512 ||
        bytes.length !== file.size
      )
        throw new Error(`Update checksum mismatch: ${decoded}`);
    }
    macFeeds.push(feed);
  }
}
for (const key of ["mac-arm64", "mac-x64", "linux-x64", "linux-arm64"])
  if (!manifest.signing[key]) throw new Error(`Missing signing report: ${key}`);
if (macFeeds.length !== 2) throw new Error("Missing platform update feeds");
const merged = { ...macFeeds[0], files: macFeeds.flatMap((f) => f.files) };
for (const arch of ["arm64", "x64"])
  if (!merged.files.some((f) => f.url.includes(`mac-${arch}.zip`)))
    throw new Error(`Missing macOS ZIP: ${arch}`);
await writeFile(path.join(directory, "latest-mac.yml"), yaml.dump(merged));
const updateAssets = ["latest-mac.yml"];
for (const name of names.filter((n) => n.endsWith(".blockmap"))) {
  const base = path.basename(name);
  if (!expected.includes(base.replace(/\.blockmap$/, "")))
    throw new Error(`Unexpected blockmap: ${base}`);
  if (updateAssets.includes(base))
    throw new Error(`Duplicate blockmap: ${base}`);
  if (name !== base)
    await copyFile(path.join(directory, name), path.join(directory, base));
  updateAssets.push(base);
}
for (const name of updateAssets) {
  const bytes = await readFile(path.join(directory, name));
  manifest.assets.push({
    name,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
  });
}
const checksums =
  manifest.assets.map((a) => `${a.sha256}  ${a.name}`).join("\n") + "\n";
await writeFile(path.join(directory, "SHA256SUMS.txt"), checksums);
await writeFile(
  path.join(directory, "release-manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
const signedMac = ["mac-arm64", "mac-x64"].every(
  (k) => manifest.signing[k].developerSigned && manifest.signing[k].notarized,
);
if (!signedMac)
  throw new Error(
    "Public releases require both macOS architectures to be signed and notarized.",
  );
const notes = `Pumasi Agent ${pkg.version}

| 운영체제 | 다운로드 |
| --- | --- |
| macOS · Apple Silicon | [DMG](${manifest.assets[0].url}) |
| macOS · Intel | [DMG](${manifest.assets[2].url}) |
| Linux · x64 | [tar.gz](${manifest.assets[4].url}) |
| Linux · ARM64 | [tar.gz](${manifest.assets[5].url}) |
| Windows | [Microsoft Store](https://apps.microsoft.com/detail/9N87V24TLQ9M) |

macOS는 Developer ID 서명과 Apple 공증을 거쳤습니다. DMG를 열어 앱을 응용 프로그램 폴더로 옮기세요. 자동 업데이트를 지원합니다.
Linux는 압축을 풀고 pumasi-agent를 실행하세요. 새 버전은 이 페이지에서 다시 받으세요.
Windows는 Microsoft Store에서 설치하고 업데이트하세요. 기존 EXE 사용자는 Store에서 한 번 다시 설치해야 합니다.

파일별 체크섬은 SHA256SUMS.txt에 있습니다.

[README](https://github.com/${repo}#readme) · [변경 기록](https://github.com/${repo}/blob/${tag}/CHANGELOG.md)
`;
await writeFile(path.join(directory, "release-notes.md"), notes);
if (process.argv.includes("--verify-only")) {
  console.log(
    `Verified ${expected.length} installers and ${updateAssets.length} update assets.`,
  );
  process.exit(0);
}
const gh = (args) =>
  execFileSync("gh", args, {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  }).trim();
let existing = null;
try {
  existing = JSON.parse(
    gh(["release", "view", tag, "--repo", repo, "--json", "isDraft"]),
  );
} catch {}
if (existing && !existing.isDraft)
  throw new Error(
    "Release is already public; never overwrite published installers.",
  );
if (!existing)
  gh([
    "release",
    "create",
    tag,
    "--repo",
    repo,
    "--verify-tag",
    "--draft",
    // Alpha and beta builds are prereleases; only stable builds become the latest release,
    // which is all the stable update channel reads.
    ...(/-(alpha|beta)\./.test(tag) ? ["--prerelease"] : ["--latest"]),
    "--title",
    `Pumasi Agent ${tag}${/-alpha\./.test(tag) ? " — Alpha" : /-beta\./.test(tag) ? " — Beta" : ""}`,
    "--notes-file",
    path.join(directory, "release-notes.md"),
  ]);
else
  gh([
    "release",
    "edit",
    tag,
    "--repo",
    repo,
    "--notes-file",
    path.join(directory, "release-notes.md"),
  ]);
gh([
  "release",
  "upload",
  tag,
  "--repo",
  repo,
  ...[...expected, ...updateAssets].map((n) => path.join(directory, n)),
  path.join(directory, "SHA256SUMS.txt"),
  path.join(directory, "release-manifest.json"),
  "--clobber",
]);
const uploaded = JSON.parse(
  gh(["release", "view", tag, "--repo", repo, "--json", "assets,isDraft"]),
);
const allowed = [
  ...manifest.assets,
  ...(await Promise.all(
    ["release-manifest.json", "SHA256SUMS.txt"].map(async (name) => ({
      name,
      sha256: createHash("sha256")
        .update(await readFile(path.join(directory, name)))
        .digest("hex"),
    })),
  )),
];
if (
  !uploaded.isDraft ||
  uploaded.assets.length !== allowed.length ||
  !allowed.every((file) =>
    uploaded.assets.some(
      (a) =>
        a.name === file.name &&
        a.state === "uploaded" &&
        a.digest === "sha256:" + file.sha256,
    ),
  )
)
  throw Error("Unexpected or incomplete draft assets");
gh(["release", "edit", tag, "--repo", repo, "--draft=false"]);
console.log(
  `Published ${expected.length} installers: https://github.com/${repo}/releases/tag/${tag}`,
);
