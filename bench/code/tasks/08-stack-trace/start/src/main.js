import { readFileSync } from "node:fs";
import { render } from "./report.js";

const posts = JSON.parse(readFileSync(new URL("../data/posts.json", import.meta.url), "utf8"));
console.log(render(posts));
