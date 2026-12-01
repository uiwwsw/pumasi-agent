#!/usr/bin/env node
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("usage: count.js <file>");
  process.exit(1);
}
const text = readFileSync(file, "utf8");
console.log(`chars: ${text.length}`);
