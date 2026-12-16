import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { writeStoredZip } from "../app/web/js/kit.js";
import { signedExample } from "../app/web/js/rehearsal.js";

export const archiveName = "synthetic-replay.zip";
const read = file => fs.readFileSync(new URL(file, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const hash = (data, format = "hex") => createHash("sha256").update(data).digest(format);
const checksum = entries => entries.map(({ name, data }) => hash(data) + "  " + name + "\n").join("");

function inlinePage(script, css, download) {
  const html = read("../app/web/rehearsal.html");
  const result = html
    .replace("script-src 'self'", "script-src 'sha256-" + hash(script, "base64") + "'")
    .replace("style-src 'self'", "style-src 'sha256-" + hash(css, "base64") + "'")
    .replace('<link rel="stylesheet" href="./css/rehearsal.css">', () => "<style>" + css + "</style>")
    .replace('<script type="module" src="./js/rehearsal.js"></script>', () => '<script type="module">' + script + "</script>")
    .replace("<!-- rehearsal-download -->", download
      ? '<div><a class="download" href="./' + archiveName + '" download>Download the rehearsal ZIP</a><p>Includes this page and tests for Node 22 or newer.</p></div>'
      : "<div><h2>Offline copy</h2><p>Run <code>node replay.mjs</code> in this extracted folder for the same checks.</p></div>");
  assert(result.includes("<style>") && result.includes('<script type="module">') && !result.includes('src="./'),
    "The rehearsal page must be self-contained");
  return result;
}

// Both the independent fallback and the rehearsal-only build use these exact bytes.
export function rehearsalEntries() {
  const script = read("../app/web/js/rehearsal.js");
  const css = read("../app/web/css/rehearsal.css");
  const entries = [
    { name: "README.txt", data: read("./rehearsal/README.txt") },
    { name: "example.json", data: JSON.stringify(signedExample) },
    { name: "rehearsal.html", data: inlinePage(script, css, false) },
    { name: "rehearsal.mjs", data: script },
    { name: "replay.mjs", data: read("./rehearsal/replay.mjs") },
    { name: "report-count.rs", data: read("./rehearsal/report-count.rs") },
  ];
  entries.push({ name: "SHA256SUMS.txt", data: checksum(entries) });
  return [
    { name: "rehearsal.html", data: inlinePage(script, css, true) },
    { name: archiveName, data: writeStoredZip(entries) },
  ];
}

export function buildRehearsal(out) {
  assert(out && !fs.existsSync(out), "output directory must not exist yet");
  const files = rehearsalEntries();
  files.push({ name: "SHA256SUMS.txt", data: checksum(files) });
  fs.mkdirSync(out);
  for (const { name, data } of files) fs.writeFileSync(path.join(out, name), data, { flag: "wx" });
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [out] = process.argv.slice(2);
  assert(out, "usage: node deploy/build-rehearsal.mjs <new-output-dir>");
  console.log("Open " + path.join(buildRehearsal(path.resolve(out)), "rehearsal.html"));
}
