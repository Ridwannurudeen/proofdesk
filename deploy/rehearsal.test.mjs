import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { chromium } from "../app/node_modules/playwright-core/index.mjs";
import { buildRehearsal, archiveName } from "./build-rehearsal.mjs";
import { landingPage } from "./build-fallback.mjs";
import { compareCounts, signedExample, checkExample } from "../app/web/js/rehearsal.js";

const builder = fileURLToPath(new URL("build-rehearsal.mjs", import.meta.url));
const run = (file, args = [], cwd) => execFileSync(process.execPath, [file, ...args], { encoding: "utf8", cwd });
const text = (dir, name) => fs.readFileSync(path.join(dir, name), "utf8");
const scratch = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-count-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("a real sample signature covers the wording and all three expected counts", async () => {
  assert.equal(await checkExample(signedExample), true);
  const changed = structuredClone(signedExample);
  changed.cases[1].expected = "1 reports";
  assert.equal(await checkExample(changed), false);
  assert.equal(await checkExample({ ...signedExample, rule: "other" }), false);
  assert.equal(await checkExample({ ...signedExample, cases: signedExample.cases.slice(1) }), false);
  assert.equal(await checkExample({ ...signedExample, extra: true }), false);
  assert.equal(await checkExample(null), false);
});

test("only the singular changes; zero and plural stay correct", () => {
  const rows = compareCounts();
  assert.deepEqual(rows.map(({ count, before, after, expected }) => [count, before, after, expected]), [
    [0, "0 reports", "0 reports", "0 reports"],
    [1, "1 reports", "1 report", "1 report"],
    [2, "2 reports", "2 reports", "2 reports"],
  ]);
});

test("clean builds produce the same archive, never overwrite a directory and verify offline", (t) => {
  const dir = scratch(t);
  const out = path.join(dir, "first copy");
  const second = path.join(dir, "second");
  run(builder, [out], dir);
  buildRehearsal(second);
  assert.throws(() => buildRehearsal(out), /exist/);
  for (const name of ["rehearsal.html", archiveName, "SHA256SUMS.txt"]) {
    assert.deepEqual(fs.readFileSync(path.join(out, name)), fs.readFileSync(path.join(second, name)));
  }
  for (const line of text(out, "SHA256SUMS.txt").trim().split("\n")) {
    const [sum, name] = line.split("  ");
    assert.equal(createHash("sha256").update(fs.readFileSync(path.join(out, name))).digest("hex"), sum);
  }
  const extracted = path.join(dir, "without a checkout");
  execFileSync(process.platform === "win32" ? "python" : "python3",
    ["-m", "zipfile", "-e", path.join(out, archiveName), extracted]);
  assert.deepEqual(fs.readdirSync(extracted).sort(),
    ["README.txt", "SHA256SUMS.txt", "example.json", "rehearsal.html", "rehearsal.mjs", "replay.mjs", "report-count.rs"]);
  assert.doesNotMatch(text(extracted, "rehearsal.html"), /href="\.\/synthetic-replay\.zip"/);
  const output = run(path.join(extracted, "replay.mjs"), [], dir);
  assert.match(output, /Old revision failed.*1 reports/);
  assert.match(output, /Fixed revision passed.*1 report/);
  assert.match(output, /3\/3/);
  fs.appendFileSync(path.join(extracted, "example.json"), "\n");
  const check = spawnSync(process.execPath, [path.join(extracted, "replay.mjs")], { cwd: dir, encoding: "utf8" });
  assert.notEqual(check.status, 0);
  assert.match(check.stderr, /Checksum mismatch: example\.json/);
});

test("both fallback landing pages link the practice page and explain its limits", () => {
  for (const options of [{}, { appUrl: "https://example.test", videoFile: "demo.mp4" }]) {
    const html = landingPage(options);
    assert.match(html, /href="\.\/rehearsal\.html"/);
    assert(html.includes('href="./' + archiveName + '"'));
    assert.match(html, /does not open a sealed report/);
    assert.match(html, /or make a Fiber payment/);
    assert.equal(html.includes("<video"), !!options.videoFile);
  }
});

async function browserFor(t) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PROOFDESK_CHROME
      ? { executablePath: process.env.PROOFDESK_CHROME }
      : { channel: "chrome" }),
  });
  t.after(() => browser.close());
  return browser;
}

async function checkPage(page, url, snapshot = "") {
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", event => { if (event.type() === "error") errors.push(event.text()); });
  const take = async step => {
    if (snapshot && process.env.REHEARSAL_SCREEN_DIR) {
      const file = path.join(process.env.REHEARSAL_SCREEN_DIR, snapshot + "-" + step + ".png");
      await page.screenshot({ path: file, fullPage: true });
    }
  };
  const layout = async () => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      "the page must fit without horizontal scrolling");
    const targets = await page.locator("a,button").evaluateAll(nodes => nodes.map(node => {
      const { width, height } = node.getBoundingClientRect();
      return { name: node.textContent, width, height };
    }));
    for (const { name, width, height } of targets) assert(width >= 44 && height >= 44, name);
  };
  await page.goto(url);
  await page.waitForSelector("#action:enabled");
  await layout();
  await take("start");
  const status = page.getByRole("status");
  const action = page.locator("#action");
  const copy = page.locator("#copy");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.id), "action");
  await page.keyboard.press("Enter");
  await page.getByText("Compare both versions", { exact: true }).waitFor();
  assert.match(await status.innerText(), /Signature matches this sample key/);
  await page.keyboard.press("Enter");
  await page.locator("#results").waitFor();
  assert.equal(await page.locator("td[data-match=false]").count(), 1);
  assert.match(await page.locator("td[data-match=false]").innerText(), /1 reports\s+Fail/);
  assert.equal(await page.locator("td[data-match=true]").count(), 5);
  assert.equal(await page.locator("#summary").innerText(), "Original: 2/3 correct. Revised: 3/3 correct.");
  await layout();
  await take("result");
  await copy.click();
  assert.equal(await page.locator("#rows tr").count(), 0, "discard the previous result on a copy change");
  assert.equal(await page.locator("#expected").innerText(), "1 reports");
  await action.click();
  await page.getByText("Comparison blocked", { exact: true }).waitFor();
  assert.equal(await action.isEnabled(), false);
  assert.equal(await page.locator("#results").isVisible(), false);
  assert.match(await status.innerText(), /Signature mismatch/);
  await layout();
  await take("altered");
  await copy.click();
  assert.equal(await page.locator("#expected").innerText(), "1 report");
  await action.click();
  await page.getByText("Compare both versions", { exact: true }).waitFor();
  await action.click();
  await page.locator("#results").waitFor();
  await action.click();
  assert.equal(await page.locator("#results").isVisible(), false);
  assert.equal(await action.innerText(), "Check signature");
  assert.deepEqual(errors, []);
}

test("offline page works with keyboard, mobile and no network, including the ZIP downloaded from the page", async t => {
  const browser = await browserFor(t);
  const dir = scratch(t);
  const out = buildRehearsal(path.join(dir, "bundle"));
  const context = await browser.newContext({ offline: true, reducedMotion: "reduce", acceptDownloads: true });
  const connections = [];
  context.on("request", req => { if (!req.url().startsWith("file:")) connections.push(req.url()); });
  const page = await context.newPage();
  const url = pathToFileURL(path.join(out, "rehearsal.html")).href;
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: width > 400 ? 900 : 740 });
    await checkPage(page, url, String(width));
  }
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: /Download the rehearsal ZIP/ }).click(),
  ]);
  assert.equal(download.suggestedFilename(), archiveName);
  const file = path.join(dir, "downloaded.zip");
  await download.saveAs(file);
  assert.deepEqual(fs.readFileSync(file), fs.readFileSync(path.join(out, archiveName)));
  const extracted = path.join(dir, "extracted");
  execFileSync(process.platform === "win32" ? "python" : "python3", ["-m", "zipfile", "-e", file, extracted]);
  const offline = await context.newPage();
  await checkPage(offline, pathToFileURL(path.join(extracted, "rehearsal.html")).href);
  assert.equal(await offline.getByRole("link").count(), 0, "the archived copy has no dead links");
  assert.deepEqual(connections, []);
  await context.close();
});

test("the source page works independently and loads only its own two assets", async t => {
  const browser = await browserFor(t);
  const web = fileURLToPath(new URL("../app/web/", import.meta.url));
  assert.match(text(web, "index.html"), /href="\/rehearsal\.html"/);
  const assets = new Map([
    ["/rehearsal.html", "text/html"], ["/css/rehearsal.css", "text/css"], ["/js/rehearsal.js", "text/javascript"],
  ]);
  const received = [];
  const server = http.createServer((req, res) => {
    if (req.url === "/favicon.ico") return res.writeHead(204).end();
    received.push([req.method, req.url]);
    if (req.method !== "GET" || !assets.has(req.url)) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": assets.get(req.url) + "; charset=utf-8" });
    res.end(fs.readFileSync(path.join(web, req.url)));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  const blocked = [];
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    blocked.push(url.origin);
    return route.abort();
  });
  await checkPage(page, origin + "/rehearsal.html", "touch");
  assert.deepEqual(blocked, []);
  assert.deepEqual(received.sort(), [...assets.keys()].map(name => ["GET", name]).sort());
});

test("signature verification fails closed if the browser lacks Ed25519 support", async t => {
  const dir = scratch(t);
  const out = buildRehearsal(path.join(dir, "bundle"));
  const browser = await browserFor(t);
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(4000);
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "crypto", { value: {} });
  });
  await page.goto(pathToFileURL(path.join(out, "rehearsal.html")).href);
  await page.locator("#action").click();
  await page.getByText("Check unavailable", { exact: true }).waitFor();
  assert.equal(await page.locator("#action").isEnabled(), false);
  assert.equal(await page.locator("#results").isVisible(), false);
  assert.match(await page.getByRole("status").innerText(), /offline tests/);
});

test("short mobile picker keeps a wrapped source and description in sync", async t => {
  const browser = await browserFor(t);
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, hasTouch: true, isMobile: true });
  const site = "http://127.0.0.1:8888";
  const web = fileURLToPath(new URL("../app/web/", import.meta.url));
  const assets = new Set(["/css/proofdesk.css", "/js/program-field.js", "/js/util.js"]);
  const sources = ["reports/" + "sample-counter-".repeat(4), "dates/formatting"];
  const programs = [
    { program: "reports-v1", repo: sources[0], rule: "One report uses the singular." },
    { program: "dates-v2", repo: sources[1], rule: "Print two digits for a day." },
  ];
  const markup = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<link rel="stylesheet" href="/css/proofdesk.css"><main><section class="checkpanel">' +
    '<div class="form"><label for="nc-program">Program (the rule and the code revision)</label></div></section></main>' +
    '<script type="module">import {programField} from "/js/program-field.js";' +
    'const { select, repo, rule } = programField(' + JSON.stringify(programs) + ');' +
    'document.querySelector(".form").append(select,repo,rule);</script>';
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== site) return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: markup });
    if (!assets.has(url.pathname)) return route.abort();
    return route.fulfill({ path: path.join(web, url.pathname) });
  });
  await page.goto(site);
  const select = page.getByRole("combobox", { name: /Program/ });
  await select.waitFor({ timeout: 5000 });
  assert.deepEqual(await select.locator("option").allTextContents(), programs.map(p => p.program));
  for (const width of [320, 375, 1440]) {
    await page.setViewportSize({ width, height: 740 });
    for (const p of programs) {
      await select.selectOption(p.program);
      assert.equal(await select.inputValue(), p.program);
      assert.equal(await page.locator("#nc-repo").innerText(), "Repository: " + p.repo);
      assert.equal(await page.locator("#nc-rule").innerText(), p.rule);
      assert.equal(await select.getAttribute("aria-describedby"), "nc-repo nc-rule");
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      assert(await select.evaluate(el => el.clientHeight >= 42 && el.scrollWidth <= el.clientWidth));
      if (process.env.REHEARSAL_SCREEN_DIR && width === 320 && p === programs[0]) {
        await page.screenshot({ path: path.join(process.env.REHEARSAL_SCREEN_DIR, "320-selector.png") });
      }
    }
  }
});
