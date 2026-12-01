// The tests must pass on the real function and fail on each broken version of it.
import { spawnSync } from "node:child_process";
import { writeFileSync, existsSync } from "node:fs";
const ORIGINAL = "// \"Hello, World!\" -> \"hello-world\"\nexport function slugify(text) {\n  return String(text)\n    .trim()\n    .toLowerCase()\n    .replace(/[^a-z0-9\\s-]/g, \"\")\n    .replace(/[\\s-]+/g, \"-\")\n    .replace(/^-+|-+$/g, \"\");\n}\n";
const broken = {
  "no lowercase": ORIGINAL.replace(".toLowerCase()", "").replace("[^a-z0-9", "[^a-zA-Z0-9"),
  "spaces kept": ORIGINAL.replace('.replace(/[\\s-]+/g, "-")', ""),
  "special characters kept": ORIGINAL.replace('.replace(/[^a-z0-9\\s-]/g, "")', ""),
};
const passes = () => spawnSync(process.execPath, ["--test", "test/slug.test.js"], { encoding: "utf8", timeout: 30000 }).status === 0;
let ok = true;
const fail = (m) => { console.log("FAIL:", m); ok = false; };
if (!existsSync("test/slug.test.js")) fail("test/slug.test.js is missing");
else {
  writeFileSync("src/slug.js", ORIGINAL);
  if (!passes()) fail("tests do not pass on the real function");
  for (const [name, text] of Object.entries(broken)) {
    if (text === ORIGINAL) throw new Error("bad mutant " + name);
    writeFileSync("src/slug.js", text);
    if (passes()) fail("tests still pass when: " + name);
  }
  writeFileSync("src/slug.js", ORIGINAL);
}
process.exit(ok ? 0 : 1);
