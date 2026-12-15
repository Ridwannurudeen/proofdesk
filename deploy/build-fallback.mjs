import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { writeStoredZip } from "../app/web/js/kit.js";

const repo = fileURLToPath(new URL("../", import.meta.url));
const STOCK = ["chrono-1705", "molecule-117"];
const WEB_JS = ["public-verifier.js", "verifier.js", "util.js"];
const WASM = ["proofdesk_verify_wasm.js", "proofdesk_verify_wasm_bg.wasm"];
const ARCHIVE = "proofdesk-verifier.zip";
const REPLAY = "synthetic-replay.zip";

const replayScript = `import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { count, expected } = JSON.parse(readFileSync(new URL("./example.json", import.meta.url), "utf8"));
const oldLabel = count + " reports";
const fixedLabel = count + (count === 1 ? " report" : " reports");
assert.notEqual(oldLabel, expected, "The original label should disagree with the example");
assert.equal(fixedLabel, expected, "The corrected label should match the example");
console.log("Synthetic report-count example");
console.log("Old revision failed:", oldLabel);
console.log("Fixed revision passed:", fixedLabel);
`;

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const read = (file) => fs.readFileSync(path.join(repo, file));

export function landingPage({ appUrl, videoFile, repoUrl }) {
  const video = videoFile
    ? `<video controls preload="metadata" width="960" aria-label="Proofdesk demonstration" src="./${escapeHtml(videoFile)}"></video>`
    : `<p class="notice">The demo video is not included in this copy.</p>`;
  const repoLine = repoUrl ? `<li><a href="${escapeHtml(repoUrl)}">Source code and docs</a></li>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>Proofdesk · Video and offline verifier</title>
<link rel="stylesheet" href="./css/proofdesk.css">
<style>
  video { max-width: 100%; height: auto; }
  a { display: inline-flex; align-items: center; min-height: 44px; overflow-wrap: anywhere; }
  li + li { margin-top: 8px; }
</style>
</head>
<body>
<header class="masthead"><a class="brand" href="./">Proofdesk</a></header>
<main id="main">
  <h1>Proofdesk: video and offline verifier</h1>
  <p class="lede">Check two sealed reports in your browser without connecting to the payment service.</p>
  ${video}
  <h2>Check a sealed report yourself</h2>
  <ul>
    <li><a href="./verify.html">Open the verifier</a>, then choose one of the sample packages:</li>
    ${STOCK.map((id) => `<li><a href="./samples/${id}.package.json" download>${id}.package.json</a></li>`).join("\n    ")}
    ${appUrl ? `<li><a href="${escapeHtml(appUrl)}">Open the live Proofdesk testnet app</a></li>` : ""}
    ${repoLine}
  </ul>
  <p class="small">Testnet only. The verifier checks the maintainer's signature on the challenge and the proof's bindings. Payment and report opening are outside this check.</p>
  <h2>Work offline</h2>
  ${appUrl ? `<p><a class="button primary" href="./${ARCHIVE}" download>Download the verifier and samples (ZIP)</a></p>` : ""}
  <p>Extract the verifier ZIP and follow README.txt to serve it locally.</p>
  <p><a href="./${REPLAY}" download>Download the synthetic replay (ZIP)</a></p>
  <p>Extract it and run <code>node replay.mjs</code> to compare a report count before and after a wording fix. This example is separate from the two sealed reports.</p>
</main>
</body>
</html>
`;
}

export function build({ out, appUrl, videoPath, repoUrl }) {
  assert(out && !fs.existsSync(out), "output directory must not exist yet");
  for (const value of [appUrl, ...(repoUrl ? [repoUrl] : [])]) {
    const url = new URL(value);
    assert(url.protocol === "https:" && !url.username && !url.password, "use HTTPS links without credentials");
  }
  if (videoPath) assert(path.extname(videoPath).toLowerCase() === ".mp4", "expected an MP4 file");

  const entries = [];
  const add = (name, data) => {
    const file = path.join(out, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    entries.push({ name, data });
  };
  for (const file of ["verify.html", "css/proofdesk.css", ...WEB_JS.map((name) => "js/" + name)]) {
    add(file, read("app/web/" + file));
  }
  for (const name of WASM) add("wasm/" + name, read("verify-wasm/pkg/" + name));
  for (const name of ["LICENSE", "THIRD-PARTY-NOTICES.md"]) add(name, read(name));
  for (const id of STOCK) {
    const challenge = read(`challenges/${id}.json`);
    const signature = read(`challenges/${id}.sig`);
    const receipt = read(`samples/${id}/receipt.bin`);
    const meta = read(`samples/${id}/meta.json`);
    add(`challenges/${id}.json`, challenge);
    add(`challenges/${id}.sig`, signature);
    add(`samples/${id}/receipt.bin`, receipt);
    add(`samples/${id}/meta.json`, meta);
    add(`samples/${id}.package.json`, JSON.stringify({
      version: 1,
      challenge_b64: challenge.toString("base64"),
      signature: signature.toString("utf8").trim(),
      receipt_b64: receipt.toString("base64"),
      meta: JSON.parse(meta.toString("utf8")),
    }));
  }
  add(REPLAY, writeStoredZip([
    { name: "example.json", data: JSON.stringify({ count: 1, expected: "1 report" }) },
    { name: "replay.mjs", data: replayScript },
  ]));
  add("README.txt", `Serve this directory with Python 3 (use python on Windows):
  python3 -m http.server 8765 --bind 127.0.0.1
Open http://127.0.0.1:8765/verify.html and choose a .package.json file
from samples/. Select Verify proof. Repeat with the other file.
These checks do not require a connection to Proofdesk.

Extract ${REPLAY} and run node replay.mjs with Node 22 or newer.
The synthetic comparison changes "1 reports" to "1 report".
It is independent of the signed samples and contains no sealed report.
`);
  entries.push({ name: "index.html", data: landingPage({}) });
  fs.writeFileSync(path.join(out, ARCHIVE), writeStoredZip(entries));
  const videoFile = videoPath ? "demo.mp4" : "";
  if (videoPath) fs.copyFileSync(videoPath, path.join(out, videoFile));
  fs.writeFileSync(path.join(out, "index.html"), landingPage({ appUrl, videoFile, repoUrl }));
  return out;
}

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [out, appUrl, videoPath, repoUrl] = process.argv.slice(2);
  assert(out && appUrl, "usage: node deploy/build-fallback.mjs <new-output-dir> <app-url> [video.mp4] [repo-url]");
  console.log(`fallback bundle written to ${build({ out: path.resolve(out), appUrl, videoPath, repoUrl })}`);
}
