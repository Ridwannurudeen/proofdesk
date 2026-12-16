import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "../app/node_modules/playwright-core/index.mjs";
import { findChrome } from "../app/tools/lib.mjs";
import { writeStoredZip } from "../app/web/js/kit.js";
import { build, parseStoredZip, verifyBundle } from "./build-fallback.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json" };

function stage(t, withVideo = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pd-fallback-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const videoPath = withVideo ? path.join(root, "approved cut.mp4") : undefined;
  if (videoPath) fs.writeFileSync(videoPath, "media fixture");
  return build({ out: path.join(root, "bundle"), appUrl: "https://example.test", videoPath });
}

function extract(archive, dest) {
  execFileSync(process.platform === "win32" ? "python" : "python3", ["-m", "zipfile", "-e", archive, dest]);
}

test("the extracted archive verifies both sealed samples without the app", async (t) => {
  const bundle = stage(t);
  const out = path.join(path.dirname(bundle), "extracted");
  extract(path.join(bundle, "proofdesk-verifier.zip"), out);
  for (const entry of fs.readdirSync(out, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name === "index.html") continue;
    const file = path.join(entry.parentPath, entry.name);
    const relative = path.relative(out, file);
    assert.deepEqual(fs.readFileSync(file), fs.readFileSync(path.join(bundle, relative)), relative);
  }
  const index = fs.readFileSync(path.join(out, "index.html"), "utf8");
  assert.doesNotMatch(index, /example\.test|proofdesk-verifier\.zip|<video/);
  const server = http.createServer((req, res) => {
    const file = path.join(out, req.url === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0]));
    if (!file.startsWith(out + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
  t.after(() => browser.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const requests = [];
  for (const id of ["chrono-1705", "molecule-117"]) {
    const sample = JSON.parse(fs.readFileSync(path.join(out, "samples", `${id}.package.json`)));
    assert.equal(sample.challenge_b64, fs.readFileSync(path.join(out, "challenges", `${id}.json`), "base64"));
    assert.equal(sample.signature, fs.readFileSync(path.join(out, "challenges", `${id}.sig`), "utf8").trim());
    assert.equal(sample.receipt_b64, fs.readFileSync(path.join(out, "samples", id, "receipt.bin"), "base64"));
    assert.deepEqual(sample.meta, JSON.parse(fs.readFileSync(path.join(out, "samples", id, "meta.json"))));
    const page = await browser.newPage();
    page.on("request", (r) => requests.push(new URL(r.url()).origin));
    await page.goto(`${base}/verify.html`);
    await page.setInputFiles("#package", path.join(out, "samples", `${id}.package.json`));
    await page.getByRole("button", { name: "Verify proof" }).click();
    await page.getByText("Challenge signature, proof and bindings verified.").waitFor({ timeout: 30000 });
    await page.close();
  }
  assert.deepEqual([...new Set(requests)], [base], "verifier must not call any other origin");
});

test("the landing page links the verifier, samples, replay kit and synthetic comparison without assuming publication", (t) => {
  const out = stage(t);
  const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
  for (const needle of [
    "./verify.html",
    "samples/chrono-1705.package.json",
    "samples/molecule-117.package.json",
    "https://example.test",
    "./proofdesk-verifier.zip",
    "./chrono-1705-replay-kit.zip",
    "./synthetic-replay.zip",
  ]) {
    assert(html.includes(needle), needle);
  }
  assert.match(html, /synthetic/i);
  assert.match(html, /The stock programs reproduce real, already fixed historical bugs for demonstration only\./);
  assert.match(html, /Node 22 or newer/);
  assert.doesNotMatch(html, /Node(?:\.js)? 18/i);
  assert.match(html, /Testnet only/);
  assert.match(html, /do not verify a payment/);
  assert.match(html, /or use Fiber/);
  assert.doesNotMatch(html, /\u2014/);
  assert.doesNotMatch(html, /hosted apart|<video/);
});

test("the public chrono-1705 replay kit extracts, matches kit layout, verifies challenge and runs offline", (t) => {
  const out = stage(t);
  const extracted = path.join(path.dirname(out), "extracted");
  extract(path.join(out, "proofdesk-verifier.zip"), extracted);
  const kitArchive = "chrono-1705-replay-kit.zip";
  assert.deepEqual(fs.readFileSync(path.join(out, kitArchive)), fs.readFileSync(path.join(extracted, kitArchive)));

  const kitDir = path.join(path.dirname(out), "chrono-kit");
  extract(path.join(out, kitArchive), kitDir);
  const actualFiles = fs.readdirSync(kitDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(kitDir, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .sort();
  assert.deepEqual(actualFiles, [
    "README.txt",
    "chrono-1705.json",
    "chrono-1705.sig",
    "input.bin",
    "input.json",
    "replay.mjs",
    "verify-wasm/package.json",
    "verify-wasm/proofdesk_verify_wasm.js",
    "verify-wasm/proofdesk_verify_wasm_bg.wasm",
  ]);

  assert.deepEqual(fs.readFileSync(path.join(kitDir, "chrono-1705.json")), fs.readFileSync(path.join(repo, "challenges", "chrono-1705.json")));
  assert.deepEqual(fs.readFileSync(path.join(kitDir, "chrono-1705.sig")), fs.readFileSync(path.join(repo, "challenges", "chrono-1705.sig")));
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(kitDir, "input.json"), "utf8")),
    JSON.parse(fs.readFileSync(path.join(repo, "prover", "inputs", "chrono-1705.bad.json"), "utf8")),
  );

  const readme = fs.readFileSync(path.join(kitDir, "README.txt"), "utf8");
  assert.match(readme, /The stock programs reproduce real, already fixed historical bugs for demonstration only\./);
  assert.match(readme, /prover\/inputs\/chrono-1705\.bad\.json/);
  assert.match(readme, /does not verify a payment/);
  assert.match(readme, /public failing example input, not a sealed report/);
  assert.match(readme, /There is no payment key, payment, or maintainer private key in it/);
  assert.match(readme, /Public example input/);
  assert.match(readme, /Node 22\+/);
  assert.doesNotMatch(readme, /plaintext report|disclosed|revealed|linked the sealed report|payment preimage|Node(?:\.js)? 18/i);
  assert.doesNotMatch(readme, /\u2014/);

  const replaySrc = fs.readFileSync(path.join(kitDir, "replay.mjs"), "utf8");
  // proofdesk_verify_wasm.js default export (__wbg_init) calls fetch() on a URL;
  // replay.mjs skips that path and initializes WASM with initSync from local file bytes.
  assert.doesNotMatch(replaySrc, /\bfetch\b|https?:\/\//);
  assert.match(replaySrc, /mod\.initSync\(\{\s*module:\s*readFileSync\(path\.join\(wasmDir,\s*"proofdesk_verify_wasm_bg\.wasm"\)\)\s*\}\)/);
  assert.doesNotMatch(replaySrc, /\.default\s*\(/);

  const output = execFileSync(process.execPath, ["replay.mjs"], {
    cwd: kitDir,
    env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "" },
    encoding: "utf8",
  });
  assert.match(output, /Signature check:\s+PASS/);
  assert.match(output, /Input check:\s+PASS/);
  assert.match(output, /Old revision:\s+FAILS/);
  assert.match(output, /Fixed revision:\s+PASSES/);
  assert.match(output, /Result:\s+PASS \(old fails, fixed passes\)/);

  const challengePath = path.join(kitDir, "chrono-1705.json");
  const originalChallenge = fs.readFileSync(challengePath, "utf8");
  fs.writeFileSync(challengePath, originalChallenge.replace("100000000", "200000000"));
  const badSig = spawnSync(process.execPath, ["replay.mjs"], { cwd: kitDir, encoding: "utf8" });
  assert.notEqual(badSig.status, 0);
  assert.match(badSig.stdout, /Signature check:\s+FAIL/);
});

test("the build-time self-check verifies the bundle and fails loudly on tampered archives", (t) => {
  const out = stage(t);
  verifyBundle(out);

  const kitPath = path.join(out, "chrono-1705-replay-kit.zip");
  const kitBackup = fs.readFileSync(kitPath);
  const corruptKit = Buffer.from(kitBackup);
  const sigIndex = corruptKit.indexOf(Buffer.from("chronotope/chrono"));
  assert(sigIndex >= 0);
  corruptKit[sigIndex] ^= 0x01;
  fs.writeFileSync(kitPath, corruptKit);
  assert.throws(() => verifyBundle(out), /CRC-32|hash|mismatch|bad/i);
  fs.writeFileSync(kitPath, kitBackup);

  const archivePath = path.join(out, "proofdesk-verifier.zip");
  const archiveBackup = fs.readFileSync(archivePath);
  const entries = parseStoredZip(archiveBackup);
  assert(entries.some((e) => e.name === "chrono-1705-replay-kit.zip"));
  const corruptArchive = Buffer.from(archiveBackup);
  const pkgIndex = corruptArchive.indexOf(Buffer.from("challenge_b64"));
  assert(pkgIndex >= 0);
  corruptArchive[pkgIndex] ^= 0x01;
  fs.writeFileSync(archivePath, corruptArchive);
  assert.throws(() => verifyBundle(out), /CRC-32|hash|mismatch|bad/i);
  fs.writeFileSync(archivePath, archiveBackup);
});

test("the bundled and standalone replay are the same benign, executable fixture", (t) => {
  const out = stage(t, true);
  const extracted = path.join(path.dirname(out), "extracted");
  extract(path.join(out, "proofdesk-verifier.zip"), extracted);
  const kit = "synthetic-replay.zip";
  const cwd = path.join(extracted, "replay");
  extract(path.join(extracted, kit), cwd);
  assert.deepEqual(fs.readdirSync(cwd).sort(), ["README.txt", "SHA256SUMS.txt", "example.json", "rehearsal.html", "rehearsal.mjs", "replay.mjs", "report-count.rs"]);
  assert.deepEqual(fs.readFileSync(path.join(out, kit)), fs.readFileSync(path.join(extracted, kit)));
  assert.deepEqual(fs.readFileSync(path.join(out, "rehearsal.html")), fs.readFileSync(path.join(extracted, "rehearsal.html")));
  const output = execFileSync(process.execPath, ["replay.mjs"], { cwd, encoding: "utf8" });
  assert.match(output, /Old revision failed.*1 reports/);
  assert.match(output, /Fixed revision passed.*1 report/);
  assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), /<video .*src="\.\/demo\.mp4"/);
  assert.equal(fs.readFileSync(path.join(out, "demo.mp4"), "utf8"), "media fixture");
  assert(!fs.existsSync(path.join(extracted, "demo.mp4")));
});

test("the builder rejects non-web links and non-MP4 inputs", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pd-fallback-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const out = path.join(root, "bundle");
  assert.throws(() => build({ out, appUrl: "javascript:void(0)" }), /HTTPS/);
  assert.throws(() => build({ out, appUrl: "https://example.test", repoUrl: "data:text/html,test" }), /HTTPS/);
  assert.throws(() => build({ out, appUrl: "https://example.test", videoPath: "index.html" }), /MP4/);
});

test("verifyBundle rejects a CRC-consistent re-packed kit with a replaced replay.mjs", (t) => {
  const out = stage(t);
  const kitPath = path.join(out, "chrono-1705-replay-kit.zip");
  const archivePath = path.join(out, "proofdesk-verifier.zip");
  const kitBackup = fs.readFileSync(kitPath);
  const archiveBackup = fs.readFileSync(archivePath);

  const fakeReplay = [
    'console.log("Signature check:   PASS (spoofed)");',
    'console.log("Input check:       PASS (spoofed)");',
    'console.log("Old revision:      FAILS - spoofed");',
    'console.log("Fixed revision:    PASSES - spoofed");',
    'console.log("Result:            PASS (old fails, fixed passes)");',
  ].join("\n") + "\n";

  const fakeKit = writeStoredZip(
    parseStoredZip(kitBackup).map((entry) => (
      entry.name === "replay.mjs" ? { name: entry.name, data: fakeReplay } : entry
    )),
  );
  fs.writeFileSync(kitPath, fakeKit);
  assert.throws(() => verifyBundle(out), /bytes do not match|differs/i);

  const fakeArchive = writeStoredZip(
    parseStoredZip(archiveBackup).map((entry) => (
      entry.name === "chrono-1705-replay-kit.zip" ? { name: entry.name, data: fakeKit } : entry
    )),
  );
  fs.writeFileSync(archivePath, fakeArchive);
  assert.throws(() => verifyBundle(out), /bytes do not match/i);

  fs.writeFileSync(kitPath, kitBackup);
  fs.writeFileSync(archivePath, archiveBackup);
  verifyBundle(out);
});

test("build removes a half-built output directory when verifyBundle throws and leaves existing directories untouched", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pd-fallback-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const existing = path.join(root, "existing");
  fs.mkdirSync(existing);
  fs.writeFileSync(path.join(existing, "keep.txt"), "sentinel");
  assert.throws(() => build({ out: existing, appUrl: "https://example.test" }), /must not exist/);
  assert.equal(fs.readFileSync(path.join(existing, "keep.txt"), "utf8"), "sentinel");

  const halfBuilt = path.join(root, "half-built");
  assert.throws(
    () => build({
      out: halfBuilt,
      appUrl: "https://example.test",
      verify: (dir) => {
        assert(fs.existsSync(path.join(dir, "index.html")));
        throw new Error("forced verifyBundle failure");
      },
    }),
    /forced verifyBundle failure/,
  );
  assert.equal(fs.existsSync(halfBuilt), false);
});
