#!/usr/bin/env node
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("usage: count.js <file> [--lines]");
  process.exit(1);
}
const text = readFileSync(file, "utf8");
if (args.includes("--lines")) {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  console.log(`lines: ${lines.length}`);
  process.exit(0);
}
console.log(`chars: ${text.length}`);
