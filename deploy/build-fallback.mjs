import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { buildKit, crc32, encodeInputBytes, writeStoredZip } from "../app/web/js/kit.js";
import { archiveName as REPLAY, rehearsalEntries } from "./build-rehearsal.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const STOCK = ["chrono-1705", "molecule-117"];
const REPLAY_KIT_ID = "chrono-1705";
const REPLAY_KIT = `${REPLAY_KIT_ID}-replay-kit.zip`;
const WEB_JS = ["public-verifier.js", "verifier.js", "util.js"];
const WASM = ["proofdesk_verify_wasm.js", "proofdesk_verify_wasm_bg.wasm"];
const ARCHIVE = "proofdesk-verifier.zip";
const DEMO_LABEL = "The stock programs reproduce real, already fixed historical bugs for demonstration only.";

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const read = (file) => fs.readFileSync(path.join(repo, file));
const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");

export function parseStoredZip(zipBytes) {
  const bytes = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes);
  assert(bytes.length >= 22, "zip archive is truncated");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.length) {
        eocd = i;
        break;
      }
    }
  }
  assert(eocd >= 0, "zip EOCD record missing");
  const diskEntries = view.getUint16(eocd + 8, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  assert.equal(diskEntries, totalEntries, "multi-disk zip is unsupported");
  assert(cdOffset + cdSize <= eocd, "central directory overflows archive");

  const dec = new TextDecoder("utf-8", { fatal: true });
  const entries = [];
  const seen = new Set();
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    assert(pos + 46 <= cdOffset + cdSize, "central directory entry truncated");
    assert.equal(view.getUint32(pos, true), 0x02014b50, "bad central directory signature");
    const method = view.getUint16(pos + 10, true);
    const cdCrc = view.getUint32(pos + 16, true);
    const cdCompSize = view.getUint32(pos + 20, true);
    const cdUncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    assert.equal(method, 0, "expected stored zip entry");
    assert.equal(cdCompSize, cdUncompSize, "stored entry size mismatch");
    const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    assert(!name.startsWith("/") && !name.includes("\\") && !name.split("/").some((s) => !s || s === "." || s === ".."), `unsafe zip path: ${name}`);
    assert(!seen.has(name), `duplicate zip entry: ${name}`);
    seen.add(name);

    assert(localOffset + 30 <= cdOffset, `local header out of bounds for ${name}`);
    assert.equal(view.getUint32(localOffset, true), 0x04034b50, `bad local header for ${name}`);
    assert.equal(view.getUint16(localOffset + 8, true), 0, `local method mismatch for ${name}`);
    const localCrc = view.getUint32(localOffset + 14, true);
    const localCompSize = view.getUint32(localOffset + 18, true);
    const localUncompSize = view.getUint32(localOffset + 22, true);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    assert.equal(localCrc, cdCrc, `local CRC mismatch for ${name}`);
    assert.equal(localCompSize, cdCompSize, `local compressed size mismatch for ${name}`);
    assert.equal(localUncompSize, cdUncompSize, `local uncompressed size mismatch for ${name}`);
    const localName = dec.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLen));
    assert.equal(localName, name, `local name mismatch for ${name}`);

    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    assert(dataStart + cdCompSize <= cdOffset, `entry payload out of bounds for ${name}`);
    const data = bytes.subarray(dataStart, dataStart + cdCompSize);
    assert.equal(crc32(data), cdCrc, `CRC-32 mismatch for ${name}`);
    entries.push({ name, data });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(pos, cdOffset + cdSize, "central directory size mismatch");
  return entries;
}

const KIT_README_REWRITES = [
  [
    "It lets you re-run the disclosed failing input on any machine with Node.js 18\nor newer, with no network access and no account.",
    "It lets you re-run the public failing example input on any machine with Node.js 22\nor newer, with no network access and no account.",
  ],
  [
    "2. Run the replay script with Node 18+:",
    "2. Run the replay script with Node 22+:",
  ],
  [
    "- This kit does not include the RISC Zero receipt or re-verify the\n  zero-knowledge proof that linked the sealed report to the payment.",
    "- This kit does not include a RISC Zero receipt or verify any zero-knowledge\n  proof. It proves nothing about a payment or a sealed report.",
  ],
  [
    "- This kit contains the plaintext report. It excludes the payment preimage and maintainer private key.",
    "- This kit contains the public failing example input, not a sealed report.\n  There is no payment key, payment, or maintainer private key in it.",
  ],
  [
    "- input.json                      Revealed input in CLI JSON shape",
    "- input.json                      Public example input in CLI JSON shape",
  ],
  [
    "- input.bin                       Revealed 1024-byte padded input",
    "- input.bin                       Public example 1024-byte padded input",
  ],
  [
    "- replay.mjs                      Offline Node 18+ verification and replay script",
    "- replay.mjs                      Offline Node 22+ verification and replay script",
  ],
];

function buildPublicReplayKit() {
  const challengeFile = read(`challenges/${REPLAY_KIT_ID}.json`);
  const challenge = JSON.parse(challengeFile.toString("utf8"));
  const signatureHex = read(`challenges/${REPLAY_KIT_ID}.sig`).toString("utf8");
  const fix = JSON.parse(read(`challenges/${REPLAY_KIT_ID}.fix.json`).toString("utf8"));
  const inputJson = JSON.parse(read(`prover/inputs/${REPLAY_KIT_ID}.bad.json`).toString("utf8"));
  const rawZip = buildKit({
    challengeFile,
    signatureHex,
    program: REPLAY_KIT_ID,
    inputJson,
    wasm: {
      js: read("verify-wasm/pkg/proofdesk_verify_wasm.js"),
      wasmBytes: read("verify-wasm/pkg/proofdesk_verify_wasm_bg.wasm"),
    },
    challengeId: REPLAY_KIT_ID,
    oldRev: challenge.old_rev,
    fixedRev: fix.fixed_rev,
  });
  const entries = parseStoredZip(rawZip).map((entry) => {
    if (entry.name !== "README.txt") return entry;
    let base = Buffer.from(entry.data).toString("utf8");
    for (const [before, after] of KIT_README_REWRITES) {
      assert(base.includes(before), `unexpected kit README text: missing ${JSON.stringify(before)}`);
      base = base.replace(before, after);
    }
    const extra = [
      `Public fallback notes`,
      `---------------------`,
      `- ${DEMO_LABEL} (${challenge.repo},`,
      `  ${fix.pull_request}).`,
      `- No opened sealed report exists in the repository as plain files: the`,
      `  sealed sample in samples/${REPLAY_KIT_ID}/ omits the payment key and`,
      `  plaintext input.`,
      `- This fallback kit pairs the signed stock challenge (${REPLAY_KIT_ID}.json and`,
      `  ${REPLAY_KIT_ID}.sig) with the repository's public failing example input`,
      `  (prover/inputs/${REPLAY_KIT_ID}.bad.json) and verify-wasm so you can check the`,
      `  signature and run the old-fails / fixed-passes replay offline.`,
      `- Testnet only. This kit does not verify a payment, open a sealed report,`,
      `  or use Fiber. To verify the sealed sample receipt and proof bindings`,
      `  offline, load samples/${REPLAY_KIT_ID}.package.json in verify.html from the`,
      `  verifier bundle.`,
      ``,
    ].join("\n");
    return { name: entry.name, data: `${base}\n${extra}` };
  });
  return writeStoredZip(entries);
}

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
  <h2>Try a practice comparison</h2>
  <p><a href="./rehearsal.html">Check a one-letter fix in your browser</a>. Test the original signature, try an altered copy and compare three report counts.</p>
  <p>This invented example uses its own sample key. It does not open a sealed report, check a zero-knowledge proof or make a Fiber payment.</p>
  <h2>Check a sealed report yourself</h2>
  <ul>
    <li><a href="./verify.html">Open the verifier</a>, then choose one of the sample packages:</li>
    ${STOCK.map((id) => `<li><a href="./samples/${id}.package.json" download>${id}.package.json</a></li>`).join("\n    ")}
    ${appUrl ? `<li><a href="${escapeHtml(appUrl)}">Open the live Proofdesk testnet app</a></li>` : ""}
    ${repoLine}
  </ul>
  <p class="small">Testnet only. ${DEMO_LABEL} The verifier checks the maintainer's signature on the challenge and the proof's bindings. Payment and report opening are outside this check.</p>
  <h2>Work offline</h2>
  ${appUrl ? `<p><a class="button primary" href="./${ARCHIVE}" download>Download the verifier and samples (ZIP)</a></p>` : ""}
  <p>Extract the verifier ZIP and follow README.txt to serve it locally.</p>
  <h3>Offline replay kit (${REPLAY_KIT_ID} public example)</h3>
  <p><a href="./${REPLAY_KIT}" download>Download the ${REPLAY_KIT_ID} offline replay kit (ZIP)</a></p>
  <p>Extract it and run <code>node replay.mjs</code> with Node 22 or newer (no network required). It checks the maintainer signature on <code>${REPLAY_KIT_ID}.json</code> and replays the public failing example (<code>prover/inputs/${REPLAY_KIT_ID}.bad.json</code>) to show the old revision fails and the fixed revision passes.</p>
  <p class="small">${DEMO_LABEL} Testnet only. Together with the verifier above, these checks establish the maintainer signature, the sealed sample's proof bindings, and that the public example fails on the old revision and passes on the fixed revision. They do not verify a payment, open a sealed report, or use Fiber.</p>
  <h3>Synthetic comparison</h3>
  <p><a href="./${REPLAY}" download>Download the synthetic replay (ZIP)</a></p>
  <p>Extract it and open <code>rehearsal.html</code>, or run <code>node replay.mjs</code> using Node 22 or newer.</p>
</main>
</body>
</html>
`;
}

export function verifyBundle(out) {
  const archiveBytes = fs.readFileSync(path.join(out, ARCHIVE));
  const archiveEntries = parseStoredZip(archiveBytes);
  const byName = new Map(archiveEntries.map((e) => [e.name, e.data]));

  const expectedStatic = new Map([
    ["verify.html", "app/web/verify.html"],
    ["css/proofdesk.css", "app/web/css/proofdesk.css"],
    ...WEB_JS.map((name) => [`js/${name}`, `app/web/js/${name}`]),
    ...WASM.map((name) => [`wasm/${name}`, `verify-wasm/pkg/${name}`]),
    ["LICENSE", "LICENSE"],
    ["THIRD-PARTY-NOTICES.md", "THIRD-PARTY-NOTICES.md"],
    ...STOCK.flatMap((id) => [
      [`challenges/${id}.json`, `challenges/${id}.json`],
      [`challenges/${id}.sig`, `challenges/${id}.sig`],
      [`samples/${id}/receipt.bin`, `samples/${id}/receipt.bin`],
      [`samples/${id}/meta.json`, `samples/${id}/meta.json`],
    ]),
  ]);

  const expectedArchiveNames = new Set([
    ...expectedStatic.keys(),
    ...STOCK.map((id) => `samples/${id}.package.json`),
    "rehearsal.html",
    REPLAY,
    REPLAY_KIT,
    "README.txt",
    "index.html",
  ]);
  assert.deepEqual(
    [...byName.keys()].sort(),
    [...expectedArchiveNames].sort(),
    `${ARCHIVE} entries do not match expected bundle manifest`,
  );

  for (const [name, srcRel] of expectedStatic) {
    assert.equal(sha256Hex(byName.get(name)), sha256Hex(read(srcRel)), `${ARCHIVE}:${name} hash differs from ${srcRel}`);
  }
  for (const [name, data] of byName) {
    if (name === "index.html") continue;
    const diskBytes = fs.readFileSync(path.join(out, name));
    assert.equal(sha256Hex(data), sha256Hex(diskBytes), `${ARCHIVE}:${name} hash differs from ${name} on disk`);
  }

  for (const id of STOCK) {
    const pkg = JSON.parse(Buffer.from(byName.get(`samples/${id}.package.json`)).toString("utf8"));
    assert.equal(pkg.version, 1, `unexpected package version for ${id}`);
    assert.equal(pkg.challenge_b64, read(`challenges/${id}.json`).toString("base64"), `${id} package challenge mismatch`);
    assert.equal(pkg.signature, read(`challenges/${id}.sig`).toString("utf8").trim(), `${id} package signature mismatch`);
    assert.equal(pkg.receipt_b64, read(`samples/${id}/receipt.bin`).toString("base64"), `${id} package receipt mismatch`);
    assert.deepEqual(pkg.meta, JSON.parse(read(`samples/${id}/meta.json`).toString("utf8")), `${id} package meta mismatch`);
  }

  const diskKitBytes = fs.readFileSync(path.join(out, REPLAY_KIT));
  assert(diskKitBytes.equals(Buffer.from(buildPublicReplayKit())), `${REPLAY_KIT} bytes do not match deterministic build`);
  assert(Buffer.from(byName.get(REPLAY_KIT)).equals(diskKitBytes), `${ARCHIVE}:${REPLAY_KIT} bytes differ from ${REPLAY_KIT} on disk`);
  const kitEntries = parseStoredZip(diskKitBytes);
  const kitByName = new Map(kitEntries.map((e) => [e.name, e.data]));
  const expectedKitNames = [
    "README.txt",
    `${REPLAY_KIT_ID}.json`,
    `${REPLAY_KIT_ID}.sig`,
    "input.bin",
    "input.json",
    "replay.mjs",
    "verify-wasm/package.json",
    "verify-wasm/proofdesk_verify_wasm.js",
    "verify-wasm/proofdesk_verify_wasm_bg.wasm",
  ].sort();
  assert.deepEqual([...kitByName.keys()].sort(), expectedKitNames, `${REPLAY_KIT} entries do not match kit layout`);
  assert.equal(sha256Hex(kitByName.get(`${REPLAY_KIT_ID}.json`)), sha256Hex(read(`challenges/${REPLAY_KIT_ID}.json`)), `${REPLAY_KIT} challenge hash mismatch`);
  assert.equal(sha256Hex(kitByName.get(`${REPLAY_KIT_ID}.sig`)), sha256Hex(read(`challenges/${REPLAY_KIT_ID}.sig`)), `${REPLAY_KIT} signature hash mismatch`);
  assert.equal(sha256Hex(kitByName.get("verify-wasm/proofdesk_verify_wasm.js")), sha256Hex(read("verify-wasm/pkg/proofdesk_verify_wasm.js")), `${REPLAY_KIT} wasm js hash mismatch`);
  assert.equal(sha256Hex(kitByName.get("verify-wasm/proofdesk_verify_wasm_bg.wasm")), sha256Hex(read("verify-wasm/pkg/proofdesk_verify_wasm_bg.wasm")), `${REPLAY_KIT} wasm binary hash mismatch`);
  const expectedInput = JSON.parse(read(`prover/inputs/${REPLAY_KIT_ID}.bad.json`).toString("utf8"));
  const kitInput = JSON.parse(Buffer.from(kitByName.get("input.json")).toString("utf8"));
  assert.deepEqual(kitInput, expectedInput, `${REPLAY_KIT} input.json differs from prover/inputs/${REPLAY_KIT_ID}.bad.json`);
  assert.equal(sha256Hex(kitByName.get("input.bin")), sha256Hex(encodeInputBytes(REPLAY_KIT_ID, expectedInput)), `${REPLAY_KIT} input.bin mismatch`);
  const kitReadme = Buffer.from(kitByName.get("README.txt")).toString("utf8");
  assert.doesNotMatch(
    kitReadme,
    /plaintext report|disclosed|revealed|linked the sealed report|payment preimage|Node(?:\.js)? 18/i,
    `${REPLAY_KIT} README contains stale sealed-report or Node 18 text`,
  );
  assert.match(kitReadme, /public failing example input, not a sealed report/, `${REPLAY_KIT} README missing public-example statement`);
  assert(kitReadme.includes(DEMO_LABEL), `${REPLAY_KIT} README missing historical-bug label`);
  assert.doesNotMatch(Buffer.from(byName.get("README.txt")).toString("utf8"), /Node(?:\.js)? 18/i, `${ARCHIVE}:README.txt mentions Node 18`);

  const expectedRehearsal = new Map(rehearsalEntries().map(({ name, data }) => [name, Buffer.from(data)]));
  const diskSynBytes = fs.readFileSync(path.join(out, REPLAY));
  assert(diskSynBytes.equals(expectedRehearsal.get(REPLAY)), `${REPLAY} bytes do not match deterministic build`);
  assert(Buffer.from(byName.get(REPLAY)).equals(diskSynBytes), `${ARCHIVE}:${REPLAY} bytes differ from ${REPLAY} on disk`);
  assert(
    Buffer.from(byName.get("rehearsal.html")).equals(expectedRehearsal.get("rehearsal.html")),
    `${ARCHIVE}:rehearsal.html bytes do not match deterministic build`,
  );
  const synEntries = parseStoredZip(diskSynBytes);
  const synByName = new Map(synEntries.map((e) => [e.name, e.data]));
  assert.deepEqual(
    [...synByName.keys()].sort(),
    ["README.txt", "SHA256SUMS.txt", "example.json", "rehearsal.html", "rehearsal.mjs", "replay.mjs", "report-count.rs"],
    `${REPLAY} entries mismatch`,
  );

  // Extract the re-read archives into a temp directory and verify both signed stock samples
  // with the bundled verifier code path plus run both replay scripts offline.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pd-fallback-check-"));
  try {
    const verifierDir = path.join(scratch, "verifier");
    for (const { name, data } of archiveEntries) {
      const target = path.join(verifierDir, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
    }
    const kitDir = path.join(scratch, "kit");
    for (const { name, data } of kitEntries) {
      const target = path.join(kitDir, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
    }
    const synDir = path.join(scratch, "syn");
    for (const { name, data } of synEntries) {
      const target = path.join(synDir, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
    }

    const checkScript = [
      `import assert from "node:assert/strict";`,
      `import fs from "node:fs";`,
      `import path from "node:path";`,
      `import { pathToFileURL } from "node:url";`,
      `const dir = process.argv[1];`,
      `const wasmJs = pathToFileURL(path.join(dir, "wasm", "proofdesk_verify_wasm.js")).href;`,
      `const wasmMod = await import(wasmJs);`,
      `wasmMod.initSync({ module: fs.readFileSync(path.join(dir, "wasm", "proofdesk_verify_wasm_bg.wasm")) });`,
      `const { loadVerifier, verifyChallengeSignature, verifyReceipt } = await import(pathToFileURL(path.join(dir, "js", "verifier.js")).href);`,
      `const { fromBase64, sha256Hex, strip0x } = await import(pathToFileURL(path.join(dir, "js", "util.js")).href);`,
      `await loadVerifier(wasmJs);`,
      `for (const id of ${JSON.stringify(STOCK)}) {`,
      `  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "samples", id + ".package.json"), "utf8"));`,
      `  const bytes = fromBase64(pkg.challenge_b64);`,
      `  const challenge = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));`,
      `  const sig = verifyChallengeSignature(bytes, pkg.signature, challenge.maintainer_pubkey);`,
      `  assert.equal(sig.ok, true, id + " challenge signature failed: " + (sig.error ?? ""));`,
      `  const proof = verifyReceipt(fromBase64(pkg.receipt_b64), challenge.image_id);`,
      `  assert(!proof.error, id + " receipt failed: " + proof.error);`,
      `  assert.equal(strip0x(proof.journal.challenge_sha256), await sha256Hex(bytes), id + " challenge hash binding failed");`,
      `  assert.equal(strip0x(proof.journal.M), strip0x(challenge.maintainer_pubkey), id + " recipient binding failed");`,
      `  assert.equal(pkg.meta.challenge_id, challenge.id, id + " meta challenge_id mismatch");`,
      `  assert.equal(strip0x(pkg.meta.payee), strip0x(proof.journal.payee), id + " payee binding failed");`,
      `}`,
    ].join("\n");
    execFileSync(process.execPath, ["--input-type=module", "-e", checkScript, verifierDir], { encoding: "utf8" });

    const kitOut = execFileSync(process.execPath, ["replay.mjs"], { cwd: kitDir, encoding: "utf8" });
    assert.match(kitOut, /Signature check:\s+PASS/);
    assert.match(kitOut, /Input check:\s+PASS/);
    assert.match(kitOut, /Old revision:\s+FAILS/);
    assert.match(kitOut, /Fixed revision:\s+PASSES/);
    assert.match(kitOut, /Result:\s+PASS \(old fails, fixed passes\)/);

    const synOut = execFileSync(process.execPath, ["replay.mjs"], { cwd: synDir, encoding: "utf8" });
    assert.match(synOut, /Old revision failed.*1 reports/);
    assert.match(synOut, /Fixed revision passed.*1 report/);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

export function build({ out, appUrl, videoPath, repoUrl, verify = verifyBundle }) {
  assert(out && !fs.existsSync(out), "output directory must not exist yet");
  for (const value of [appUrl, ...(repoUrl ? [repoUrl] : [])]) {
    const url = new URL(value);
    assert(url.protocol === "https:" && !url.username && !url.password, "use HTTPS links without credentials");
  }
  if (videoPath) assert(path.extname(videoPath).toLowerCase() === ".mp4", "expected an MP4 file");

  let created = false;
  try {
    fs.mkdirSync(out, { recursive: true });
    created = true;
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
    for (const { name, data } of rehearsalEntries()) add(name, data);
    add(REPLAY_KIT, buildPublicReplayKit());
    add("README.txt", `Serve this directory with Python 3 (use python on Windows):
  python3 -m http.server 8765 --bind 127.0.0.1
Open http://127.0.0.1:8765/verify.html and choose a .package.json file
from samples/. Select Verify proof. Repeat with the other file.
These checks do not require a connection to Proofdesk.

Extract ${REPLAY_KIT} and run node replay.mjs with Node 22 or newer to
check the signed ${REPLAY_KIT_ID} challenge and replay the public failing example
(prover/inputs/${REPLAY_KIT_ID}.bad.json): the old revision fails and the fixed
revision passes. ${DEMO_LABEL} Testnet only; this kit
contains no payment, Fiber state, or opened sealed report.

Open rehearsal.html for a signed practice comparison. For terminal tests,
extract ${REPLAY} and run node replay.mjs with Node 22 or newer.
The synthetic comparison changes "1 reports" to "1 report".
It is independent of the signed samples and contains no sealed report.
`);
    entries.push({ name: "index.html", data: landingPage({}) });
    fs.writeFileSync(path.join(out, ARCHIVE), writeStoredZip(entries));
    const videoFile = videoPath ? "demo.mp4" : "";
    if (videoPath) fs.copyFileSync(videoPath, path.join(out, videoFile));
    fs.writeFileSync(path.join(out, "index.html"), landingPage({ appUrl, videoFile, repoUrl }));
    verify(out);
    return out;
  } catch (err) {
    if (created) fs.rmSync(out, { recursive: true, force: true });
    throw err;
  }
}

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [out, appUrl, videoPath, repoUrl] = process.argv.slice(2);
  assert(out && appUrl, "usage: node deploy/build-fallback.mjs <new-output-dir> <app-url> [video.mp4] [repo-url]");
  console.log(`fallback bundle written to ${build({ out: path.resolve(out), appUrl, videoPath, repoUrl })}`);
}
