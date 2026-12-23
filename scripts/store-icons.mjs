import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";

const widths = {
  "StoreLogo.png": 50,
  "Square44x44Logo.png": 44,
  "Square150x150Logo.png": 150,
  "Wide310x150Logo.png": 310,
  "SmallTile.png": 71,
  "LargeTile.png": 310,
};

export async function writeStoreIcons(directory) {
  const svg = await readFile(
    new URL("../build/icon.svg", import.meta.url),
    "utf8",
  );
  const wide = `<svg xmlns="http://www.w3.org/2000/svg" width="310" height="150" viewBox="0 0 1024 1024" preserveAspectRatio="xMidYMid meet">${svg}</svg>`;

  await mkdir(directory, { recursive: true });

  for (const [name, width] of Object.entries(widths)) {
    const resvg =
      name === "Wide310x150Logo.png"
        ? new Resvg(wide)
        : new Resvg(svg, { fitTo: { mode: "width", value: width } });
    const png = resvg.render().asPng();
    await writeFile(join(directory, name), png);
  }

  return Object.keys(widths);
}
