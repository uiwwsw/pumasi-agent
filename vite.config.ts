import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const stub = (name: string) =>
  fileURLToPath(new URL(`./src/web-stubs/${name}.ts`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  base: "./",
  // Shown at the bottom of settings, so a user can tell which version they are running.
  define: {
    __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version),
  },
  // The web version runs the app's provider and team code (electron/*.cjs) in the browser.
  resolve: {
    alias: { "node:path": stub("node-path"), "node:fs": stub("node-fs") },
  },
  optimizeDeps: { include: [] },
  build: {
    // Fonts stay files: the page's policy loads fonts from this site only, not from inline data.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined),
    commonjsOptions: { include: [/node_modules/, /electron\//], transformMixedEsModules: true },
  },
});
