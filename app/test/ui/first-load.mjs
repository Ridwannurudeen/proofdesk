// Run from app/ with node test/ui/first-load.mjs. Measures a fresh tab and a repeat
// visit against the real HTTP app and browser assets.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { chromium } from "playwright-core";
import { loadConfig } from "../../server/config.mjs";
import { createApp } from "../../server/index.mjs";
import { findChrome } from "../../tools/lib.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-first-load-"));
const rpc = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const { method, id } = JSON.parse(body);
  res.end(JSON.stringify(method === "node_info"
    ? { id, result: { pubkey: "02" + "11".repeat(32) } }
    : { id, error: { message: "only node_info is available in this test" } }));
});
let browser;
let server;
try {
  await new Promise((resolve) => rpc.listen(0, "127.0.0.1", resolve));
  const rpcUrl = `http://127.0.0.1:${rpc.address().port}`;
  const keyFile = new URL(import.meta.url);
  const cfg = loadConfig({
    PROOFDESK_HUB_RPC: rpcUrl,
    PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/1/ws",
    PROOFDESK_CKB_RPC: "http://127.0.0.1:1",
    PROOFDESK_MAINTAINER_KEY_FILE: keyFile,
    PROOFDESK_POOL_DIR: path.join(root, "pool"),
    PROOFDESK_CHALLENGES_DIR: path.join(root, "challenges"),
    PROOFDESK_OFFERS_DIR: path.join(root, "offers"),
  });
  assert.ok(fs.existsSync(path.join(cfg.wasmDir, "proofdesk_verify_wasm_bg.wasm")), "build verify-wasm/pkg before measuring");
  const key = crypto.createECDH("secp256k1");
  const pubkey = key.generateKeys("hex", "compressed");
  fs.mkdirSync(cfg.challengesDir);
  fs.writeFileSync(path.join(cfg.challengesDir, "chrono-1705.json"), JSON.stringify({
    id: "chrono-1705", title: "Test challenge", repo: "example/repo", old_rev: "12345678",
    rule: "Test rule", price_shannons: 100000000, maintainer_pubkey: pubkey,
  }));
  const offer = path.join(cfg.offersDir, "test-offer");
  fs.mkdirSync(offer, { recursive: true });
  fs.writeFileSync(path.join(offer, "meta.json"), JSON.stringify({ challenge_id: "chrono-1705" }));
  const readFile = fs.readFileSync;
  const read = mock.method(fs, "readFileSync", (file, ...args) =>
    file === keyFile ? key.getPrivateKey().toString("hex").padStart(64, "0") : readFile(file, ...args));
  try {
    ({ server } = await createApp(cfg));
  } finally {
    read.mock.restore();
  }
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: findChrome(), headless: true });
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector("main a.primary")?.textContent.includes("Review the sealed report")) return;
      observer.disconnect();
      performance.mark("sealed-offer");
      requestAnimationFrame(() => requestAnimationFrame(() => performance.mark("sealed-offer-painted")));
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: 200, downloadThroughput: 10_000_000 / 8, uploadThroughput: 10_000_000 / 8,
  });
  const requests = [];
  cdp.on("Network.requestWillBeSent", ({ request, timestamp, loaderId }) => {
    if (request.url.startsWith(origin + "/")) requests.push({ path: new URL(request.url).pathname, time: timestamp * 1000, loaderId });
  });
  const trace = [];
  cdp.on("Tracing.dataCollected", ({ value }) => trace.push(...value));
  for (const visit of ["cold", "warm"]) {
    requests.length = 0;
    await cdp.send("Tracing.start", { categories: "devtools.timeline,blink.user_timing" });
    const loaded = await page.goto(origin + "/app", { timeout: 60000 });
    assert.equal(loaded.status(), 200);
    const { frameTree } = await cdp.send("Page.getFrameTree");
    await page.waitForFunction(() => performance.getEntriesByName("sealed-offer-painted").length, null, { timeout: 60000 });
    assert.match(await page.locator("main a.primary").textContent(), /1 test CKB/);
    const timing = await page.evaluate(() => ({
      painted: performance.getEntriesByName("sealed-offer-painted")[0].startTime,
      load: performance.getEntriesByType("navigation")[0].loadEventEnd,
    }));
    const complete = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
    await cdp.send("Tracing.end");
    await complete;
    const renderMark = trace.find((event) => event.name === "sealed-offer");
    const paintMark = trace.find((event) => event.name === "sealed-offer-painted");
    assert.ok(renderMark && paintMark);
    trace.length = 0;
    const before = (ms) => requests.filter(({ time, loaderId }) => loaderId === frameTree.frame.loaderId && time <= ms);
    // CDP network timestamps and trace marks use the same monotonic clock.
    const offerRequests = before(renderMark.ts / 1000);
    const loadRequests = before(paintMark.ts / 1000 - timing.painted + timing.load);
    console.log(JSON.stringify({
      visit, chrome: browser.version(), offerMs: Math.round(timing.painted), loadMs: Math.round(timing.load),
      beforeOffer: offerRequests.length, beforeLoad: loadRequests.length,
      yamlBeforeOffer: offerRequests.filter((r) => r.path.startsWith("/vendor/yaml/")).length,
    }));
    for (const required of ["/app", "/api/challenges"]) {
      assert.ok(offerRequests.some(({ path }) => path === required), `trace missed ${required}`);
    }
    // 21 since the work desk redesign added /css/review-desk.css and its two fonts,
    // /css/fonts/PublicSans-Regular.woff2 and /css/fonts/PublicSans-SemiBold.woff2.
    assert.ok(offerRequests.length <= 21, `started ${offerRequests.length} requests before the offer rendered`);
    assert.deepEqual(offerRequests.filter(({ path }) => /^\/(vendor(?:-bundle)?\/|wasm\/|js\/node\.js$)/.test(path)), [],
      "Fiber and verifier assets must stay off the first offer's request path");
  }

  for (const [asset, cache] of [
    ["/", "no-store"],
    ["/app", "no-store"],
    ["/verify.html", "no-store"],
    ["/api/challenges", "no-store"],
    ["/api/config", "no-store"],
    ["/api/demo-maintainer-key", "no-store"],
    ["/js/app.js", "public, max-age=300"],
    ["/css/proofdesk.css", "public, max-age=300"],
    ["/vendor/fiber-js.js", "public, max-age=300"],
    ["/vendor-bundle/yaml.js", "public, max-age=300"],
    ["/wasm/proofdesk_verify_wasm_bg.wasm", "public, max-age=300"],
  ]) {
    const response = await fetch(origin + asset);
    await response.body.cancel();
    assert.equal(response.status, 200, asset);
    assert.equal(response.headers.get("cache-control"), cache, asset);
    assert.equal(response.headers.get("cross-origin-opener-policy"), "same-origin", asset);
    assert.equal(response.headers.get("cross-origin-embedder-policy"), "require-corp", asset);
    assert.match(response.headers.get("content-security-policy"), /script-src 'self' 'wasm-unsafe-eval'/, asset);
  }
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => rpc.close(resolve));
  fs.rmSync(root, { recursive: true, force: true });
}
