import { readFile } from "node:fs/promises";
import path from "node:path";
import unzipper from "unzipper";

// electron-builder silently supplies SampleAppx artwork for missing logos.
// Verify the actual submission, including the links Windows will use.
export async function verifyStoreIcons(packagePath, directory, names) {
  const { files } = await unzipper.Open.file(packagePath);
  function entry(name) {
    const matches = files.filter((file) => file.path === name);
    if (matches.length !== 1)
      throw new Error(`Expected one APPX entry: ${name}`);
    return matches[0].buffer();
  }
  const manifest = (await entry("AppxManifest.xml"))
    .toString("utf8")
    .replaceAll("\\", "/");
  for (const name of names) {
    const asset = `assets/${name}`;
    if (!manifest.includes(asset))
      throw new Error(`Missing APPX manifest reference: ${asset}`);
    const expected = await readFile(path.join(directory, name));
    if (!(await entry(asset)).equals(expected))
      throw new Error(`Unexpected APPX artwork: ${asset}`);
  }
}
