import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { chromium } from "../app/node_modules/playwright-core/index.mjs";
import { findChrome } from "../app/tools/lib.mjs";
import { build } from "./build-fallback.mjs";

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

test("the landing page links the verifier, samples and synthetic comparison without assuming publication", (t) => {
  const out = stage(t);
  const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
  for (const needle of ["./verify.html", "samples/chrono-1705.package.json", "samples/molecule-117.package.json", "https://example.test", "./proofdesk-verifier.zip", "./synthetic-replay.zip"]) {
    assert(html.includes(needle), needle);
  }
  assert.match(html, /synthetic/i);
  assert.doesNotMatch(html, /hosted apart|<video/);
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
