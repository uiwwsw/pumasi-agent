import test from "node:test";
import assert from "node:assert/strict";
import { readFile, rm, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error plain mjs
import { writeStoreIcons } from "../scripts/store-icons.mjs";
import { Resvg } from "@resvg/resvg-js";

const sizes: Record<string, [number, number]> = {
  "StoreLogo.png": [50, 50],
  "Square44x44Logo.png": [44, 44],
  "Square150x150Logo.png": [150, 150],
  "Wide310x150Logo.png": [310, 150],
  "SmallTile.png": [71, 71],
  "LargeTile.png": [310, 310],
};

test("Store tiles use Pumasi artwork at Windows dimensions", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "store-icons-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const svg = await readFile(
    new URL("../build/icon.svg", import.meta.url),
    "utf8",
  );
  const names = await writeStoreIcons(dir);
  assert.deepEqual([...names].sort(), Object.keys(sizes).sort());

  for (const [name, [width, height]] of Object.entries(sizes)) {
    const png = await readFile(join(dir, name));
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
    const expected =
      width === height
        ? new Resvg(svg, { fitTo: { mode: "width", value: width } })
        : new Resvg(
            svg.replace(
              'width="1024" height="1024"',
              'width="310" height="150"',
            ),
          );
    assert.deepEqual(png, expected.render().asPng(), name);
  }
});
