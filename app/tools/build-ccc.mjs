// Builds app/vendor/ccc.js, the browser bundle of the CKB wallet library served at /vendor/ccc.js.
// Usage: node tools/build-ccc.mjs (or npm run build:ccc from app/)
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const appDir = path.resolve(import.meta.dirname, "..");
const output = path.join(appDir, "vendor", "ccc.js");

const result = await build({
  stdin: { contents: 'export { ccc } from "@ckb-ccc/ccc";', resolveDir: appDir, loader: "js" },
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  sourcemap: false,
  write: false,
  logLevel: "warning",
});

const bundle = result.outputFiles[0].contents;
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, bundle);
console.log(`wrote ${path.relative(appDir, output)} (${bundle.length} bytes)`);
