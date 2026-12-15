import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const app = path.resolve(import.meta.dirname, "../..");
const source = path.join(app, "node_modules/yaml/browser");
const output = path.join(app, "web/vendor-bundle/yaml.js");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sources = fs.readdirSync(source, { recursive: true })
  .map((file) => file.split(path.sep).join("/"))
  .filter((file) => file.endsWith(".js"))
  .sort()
  .map((file) => [file, sha256(fs.readFileSync(path.join(source, file)))]);
const sourceHash = sha256(JSON.stringify(sources));
const banner = "// YAML bundle. Rebuild with: node test/unit/yaml-bundle.test.mjs --rebuild";
const license = fs.readFileSync(path.join(source, "../LICENSE"), "utf8").replaceAll("\r\n", "\n")
  .replace(/^(Copyright [^\n]+) <[^>]+>/, "$1").trimEnd();

if (process.argv.includes("--rebuild")) {
  const code = execSync("npm exec --yes --package=@rollup/wasm-node@4.71.0 -- rollup node_modules/yaml/browser/index.js --format es", { cwd: app });
  const minified = execSync("npm exec --yes --package=esbuild@0.28.2 -- esbuild --loader=js --minify", { cwd: app, input: code });
  const bundle = `/*!\n${license}\n*/\n${minified}`;
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${banner}\n// ${sourceHash} ${sha256(bundle)}\n${bundle}`);
} else {
  test("browser YAML bundle matches the installed sources and generated output", () => {
    const [first, fingerprints, ...body] = fs.readFileSync(output, "utf8").replaceAll("\r\n", "\n").split("\n");
    assert.equal(first, banner);
    assert.equal(fingerprints, `// ${sourceHash} ${sha256(body.join("\n"))}`, banner);
    assert.ok(body.join("\n").startsWith(`/*!\n${license}\n*/\n`), banner);
  });
}
