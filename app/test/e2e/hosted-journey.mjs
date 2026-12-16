// Run from app with node test/e2e/hosted-journey.mjs.
// HOSTED_MODE=buy spends two stock offers on one channel.
// Never run buy against live inventory.
// HOSTED_MODE=visitor publishes one challenge, queues one proof and buys one offer.
// Both spending modes require HOSTED_SPEND=1 and use a fresh browser context.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { findChrome } from "../../tools/lib.mjs";
import { buildKit } from "../../web/js/kit.js";
import { regressionTest } from "../../web/js/regression.js";
import { hexdump } from "../../web/js/util.js";

const root = new URL("../../../", import.meta.url);
const chrono = "chrono-1705";
const molecule = "molecule-117";
const payName = /^Pay [\d.]+ CKB & open$/;
const desktop = { width: 1280, height: 900 };
const phone = { width: 375, height: 800 };
const screenBudget = 3000;

function chromeArgs(resolve) {
  if (!resolve) return [];
  const rules = resolve.split(",").map((entry) => {
    const [host, address, extra] = entry.trim().split("=");
    assert.ok(
      /^[a-z\d][a-z\d.-]*$/i.test(host) && isIP(address ?? "") === 4 && extra == null,
      "HOSTED_RESOLVE must contain comma-separated hostname=IPv4 pairs",
    );
    return `MAP ${host} ${address}`;
  });
  return [`--host-resolver-rules=${rules.join(",")}`];
}

function isChainRead(request, appOrigin) {
  if (request.method() !== "POST" || new URL(request.url()).origin === appOrigin) return false;
  // The scratch node resolves CKB contract dependencies using POST JSON-RPC.
  try {
    const body = request.postDataJSON();
    const calls = Array.isArray(body) ? body : [body];
    return calls.length > 0 && calls.every((call) =>
      call?.jsonrpc === "2.0" && typeof call.method === "string" && /^get_[a-z_]+$/.test(call.method));
  } catch {
    return false;
  }
}

export async function step(name, run, page, purchase = false) {
  const previousPay = purchase ? await page.evaluate(() => window.__pdTimings?.payPressed) : undefined;
  const start = performance.now();
  let failed = false;
  try {
    const detail = await run();
    console.log(`PASS ${name} (${Math.round(performance.now() - start)} ms)${detail ? ` ${detail}` : ""}`);
    return detail;
  } catch (error) {
    failed = true;
    if (page) {
      const labels = ["Routing fee", "Node-reported payment duration", "Payment hash", "Buyer channel"];
      const rows = await page.getByRole("region", { name: "Fiber receipt", exact: true }).locator("dt").evaluateAll(
        (terms, wanted) => terms.filter((term) => wanted.includes(term.textContent))
          .map((term) => [term.textContent, term.nextElementSibling?.textContent]),
        labels,
      ).catch(() => []);
      for (const [label, value] of rows) console.log(`  ${label}: ${value}`);
    }
    throw new Error(`${name} (${Math.round(performance.now() - start)} ms) ${error.message}`, { cause: error });
  } finally {
    if (purchase) {
      const timing = await page.evaluate(() => window.__pdTimings).catch(() => null) ?? {};
      if (failed || (timing.payPressed != null && timing.payPressed !== previousPay) || timing.channelReadiness) {
        const stages = Object.entries(timing).filter(([, ms]) => Number.isFinite(ms))
          .map(([stage, at]) => ({ stage, at, path: stage === "sendingPayment" ? timing.paymentRoute : undefined }));
        const readiness = timing.channelReadiness;
        if (readiness) {
          if (Number.isFinite(readiness.peerConnected)) stages.push({ stage: "peer listed connected", at: readiness.peerConnected });
          if (Number.isFinite(readiness.firstEnabledChannel)) stages.push({ stage: "first enabled channel", at: readiness.firstEnabledChannel });
          for (const [name, at] of Object.entries(readiness.channelStates ?? {})) {
            stages.push({ stage: `channel state ${name}`, at });
          }
          for (const [target, attempts] of Object.entries(readiness.dryRuns ?? {})) {
            for (const outcome of ["first", "success"]) {
              if (attempts[outcome]) stages.push({ stage: `${target} dry-run ${outcome}`, ...attempts[outcome] });
            }
          }
        }
        console.table(stages.filter(({ at }) => Number.isFinite(at)).sort((a, b) => a.at - b.at)
          .map(({ stage, at, duration, error, path }) => ({
            stage, "ms from navigation": Math.round(at),
            "ms from Pay": Number.isFinite(timing.payPressed) ? Math.round(at - timing.payPressed) : "",
            "duration ms": Number.isFinite(duration) ? Math.round(duration) : "", path: path ?? "", error: error ?? "",
          })));
      } else {
        console.log("  No purchase timing marks for this step");
      }
    }
  }
}

async function navigate(page, url) {
  const response = await page.goto(url, { waitUntil: "load" });
  assert.ok(response?.ok(), `navigation returned HTTP ${response?.status() ?? "unknown"}`);
  assert.equal(new URL(page.url()).origin, new URL(url).origin, "navigation left HOSTED_URL");
}

async function json(page, pathname) {
  return page.evaluate(async (pathname) => {
    const response = await fetch(pathname);
    if (!response.ok) throw new Error(`${pathname} returned HTTP ${response.status}`);
    return response.json();
  }, pathname);
}

async function healthyConfig(page) {
  const config = await json(page, "/api/config");
  assert.equal(config.researcherOnline, true, "researcher is offline");
  assert.ok(Number.isInteger(config.poolAvailable) && config.poolAvailable > 0, "no pooled channels available");
  assert.equal(config.network, "testnet");
  return config;
}

async function buyerChecks(page, minimum = 14) {
  await page.getByRole("heading", { name: "Review and pay", exact: true }).waitFor();
  const checks = page.getByRole("region", { name: "Checks", exact: true }).locator(".checks li");
  const failures = await checks.evaluateAll((rows) =>
    rows.filter((row) => !row.classList.contains("ok")).map((row) => row.textContent));
  assert.ok(failures.length === 0, failures.join(" | "));
  const count = await checks.count();
  assert.ok(count >= minimum, `expected at least ${minimum} buyer checks, found ${count}`);
  return `${count} checks passed`;
}

export async function payEnabled(page, timeout = Number(process.env.HOSTED_TIMEOUT_MS ?? 120000)) {
  try {
    await page.waitForFunction(() => {
      const button = document.querySelector('main .pay button.primary[aria-describedby="payment-progress"]');
      const status = document.getElementById("payment-progress")?.textContent ?? "";
      return button && !button.disabled && button.getAttribute("aria-disabled") !== "true" &&
        !/setting up your payment channel|waiting for your payment channel to be ready/i.test(status);
    }, undefined, { timeout });
  } catch (error) {
    const status = (await page.locator("main .pay [role=status]").allTextContents()).join(" | ");
    throw new Error(status ? `${error.message} (${status})` : error.message, { cause: error });
  }
  return page.getByRole("button", { name: payName });
}

// Channel setup is its own trusted press and never pays. Setup appears once the
// browser node has started; a browser that already holds a funded channel gets an
// enabled Pay instead.
export async function setUpChannel(page, timeout = Number(process.env.HOSTED_TIMEOUT_MS ?? 120000)) {
  const setup = page.getByRole("button", { name: "Set up payment channel", exact: true });
  await setup.or(page.locator("main .pay button.primary:enabled")).first().waitFor({ timeout });
  if (await setup.isVisible()) await setup.click();
}

const field = (section, label) => section.getByText(label, { exact: true }).locator("+ dd").textContent();

async function noOverflow(page) {
  const { width, scrollWidth } = await page.evaluate(() => ({
    width: innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  assert.equal(width, phone.width);
  assert.ok(scrollWidth <= width, `page is ${scrollWidth}px wide at ${width}px`);
}

function checkTiming(name, elapsed, limit, budget = limit) {
  const detail = `${name} took ${Math.round(elapsed)} ms from navigation start`;
  assert.ok(elapsed < limit, `${detail} (limit ${limit} ms)`);
  if (elapsed >= budget) console.log(`WARN ${detail} (budget ${budget} ms)`);
}

async function readJourney(page, origin, diagnostics, timeout, slowLine) {
  const app = new URL("/app", origin).href;
  let stockHref;
  await step("Home shows a sealed offer and price on the first screen", async () => {
    await navigate(page, app);
    const offer = page.getByRole("link", { name: /^Review the sealed report · [\d.]+ test CKB$/ });
    await offer.waitFor();
    const box = await offer.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= desktop.height, "offer is outside the first screen");
    const elapsed = await page.evaluate(() => performance.now());
    checkTiming("First screen", elapsed, slowLine ? timeout : screenBudget, screenBudget);
    stockHref = await offer.getAttribute("href");
    assert.match(stockHref, /^#\/c\/(chrono-1705|molecule-117)$/);
    return `${Math.round(elapsed)} ms from home navigation start`;
  });

  await step("Hosted config is healthy", async () => {
    const config = await healthyConfig(page);
    return `${config.poolAvailable} channels ready`;
  });

  // Start a new document so the decision timing excludes time spent on the home checks.
  await page.goto("about:blank");
  await step("Stock offer has every buyer check passing", async () => {
    await navigate(page, new URL(stockHref, app).href);
    return buyerChecks(page);
  });
  await step("Time to first decision", async () => {
    const timing = await page.evaluate(() => window.__pdTimings?.offerChecksDone);
    assert.ok(Number.isFinite(timing), "no offer checks completed mark");
    checkTiming("Time to first decision", timing, timeout, slowLine ? screenBudget : timeout);
    return `${Math.round(timing)} ms from offer navigation start to checked offer`;
  });

  const original = await page.locator(".doc-head").textContent();
  const evidence = page.locator("#evidence");
  const openEvidence = page.getByRole("button", { name: "Open the evidence" });
  await openEvidence.click();
  const originalHash = await field(evidence, "Receipt sha256");
  assert.match(originalHash, /^[a-f\d]{64}$/);
  await page.keyboard.press("Escape");
  for (const [variant, link, failedCheck] of [
    ["altered-invoice", /swapped invoice/, "Paying reveals the proof's key"],
    ["altered-proof", /tampered proof/, "Proof verifies"],
  ]) {
    await step(`${variant} is rejected and keeps the original offer`, async () => {
      await page.getByRole("link", { name: link }).click();
      await page.getByRole("heading", { name: "Altered offer", exact: true }).waitFor();
      assert.equal(await page.locator(".doc-head").textContent(), original);
      assert.equal(await page.getByRole("button", { name: payName }).count(), 0);
      const failure = page.locator(".checks li.fail").filter({ hasText: failedCheck });
      assert.equal(await failure.count(), 1);
      await openEvidence.click();
      assert.equal(await field(evidence, "Original receipt sha256"), originalHash);
      const hash = await field(evidence, "Receipt sha256");
      assert.equal(hash === originalHash, variant === "altered-invoice");
      await page.keyboard.press("Escape");
      await page.getByRole("link", { name: "Back to the genuine offer" }).click();
      await buyerChecks(page);
      assert.equal(await page.locator(".doc-head").textContent(), original);
    });
  }

  await step("Home and offer fit a 375 px phone", async () => {
    await page.setViewportSize(phone);
    await noOverflow(page);
    await page.locator(".crumbs").getByRole("link", { name: "Challenges", exact: true }).click();
    await page.getByRole("link", { name: /^Review the sealed report ·/ }).waitFor();
    await noOverflow(page);
  });

  await step("Public verifier verifies the bundled Chrono sample", async () => {
    await navigate(page, new URL("/verify.html", origin).href);
    await page.getByText("Use individual files", { exact: true }).click();
    for (const [label, file] of [
      ["Signed challenge file", `challenges/${chrono}.json`],
      ["Challenge signature", `challenges/${chrono}.sig`],
      ["Proof receipt", `samples/${chrono}/receipt.bin`],
      ["Offer metadata", `samples/${chrono}/meta.json`],
    ]) {
      await page.getByLabel(label).setInputFiles(fileURLToPath(new URL(file, root)));
    }
    await page.getByRole("button", { name: "Verify proof", exact: true }).click();
    await page.locator("#verification-result .verdict").waitFor();
    assert.equal(
      await page.locator("#verification-result .verdict").textContent(),
      "Challenge signature, proof and bindings verified.",
    );
    await noOverflow(page);
  });
  await step("No console errors, CSP violations or blocked requests", () => {
    assert.ok(diagnostics.length === 0, [...new Set(diagnostics)].join(" | "));
  });
}

async function buyReport(page) {
  await setUpChannel(page);
  await (await payEnabled(page)).click();
  await page.getByRole("heading", { name: "Report opened", exact: true }).waitFor({ timeout: 240000 });
  const receipt = page.getByRole("region", { name: "Fiber receipt", exact: true });
  assert.match(await field(receipt, "Payment"), /^Settled according to this browser's Fiber node$/);
  assert.equal(await field(receipt, "Payment key matches"), "Yes");
  await receipt.getByText("Checking…", { exact: true }).waitFor({ state: "hidden", timeout: 12500 });
  return receipt;
}

async function download(page, name) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name, exact: true }).click(),
  ]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

async function verifyDownloads(page, origin, config) {
  const opened = await page.locator(".sealed.opened .doc-head").textContent();
  const offerId = /^REPORT · chrono-1705 · offer (chrono-1705-[a-f\d]{16})$/.exec(opened)?.[1];
  assert.ok(offerId, "opened report does not name a Chrono offer");

  const input = await download(page, "Download the input as a regression test");
  assert.equal(input.name, `${chrono}-regression-${offerId}.bin`);
  assert.equal(input.bytes.length, 1024);
  assert.equal(hexdump(input.bytes), await page.locator(".sealed.opened .raw-input pre").last().textContent());

  const rust = await download(page, "Download Rust regression test");
  const expected = regressionTest(chrono, input.bytes);
  assert.equal(rust.name, expected.filename);
  assert.ok(rust.bytes.equals(Buffer.from(expected.source)), "Rust download differs from the generated source");

  assert.ok(config.wasmEntry, "the site's verifier entry is missing");
  const jsUrl = new URL(config.wasmEntry, origin);
  const wasmUrl = new URL("proofdesk_verify_wasm_bg.wasm", jsUrl);
  assert.equal(jsUrl.origin, origin);
  // Inspect the assets the kit actually downloaded through Chrome.
  const [js, wasm, kit] = await Promise.all([
    page.waitForResponse((response) => response.url() === jsUrl.href),
    page.waitForResponse((response) => response.url() === wasmUrl.href),
    download(page, "Download offline replay kit"),
  ]);
  assert.equal(kit.name, `${chrono}-replay-kit-${offerId}.zip`);
  assert.ok(js.ok() && wasm.ok(), "could not load the hosted verifier assets");
  const [challengeFile, signatureHex, fix] = await Promise.all(
    ["json", "sig", "fix.json"].map((extension) => readFile(new URL(`challenges/${chrono}.${extension}`, root))),
  );
  const expectedKit = buildKit({
    challengeId: chrono,
    challengeFile,
    signatureHex: signatureHex.toString("utf8").trim(),
    fixedRev: JSON.parse(fix).fixed_rev,
    inputBytes: input.bytes,
    wasm: { js: await js.text(), wasmBytes: await wasm.body() },
  });
  assert.ok(kit.bytes.equals(expectedKit), "replay kit differs from the expected ZIP");
  return `${rust.bytes.length} Rust bytes, ${kit.bytes.length} ZIP bytes`;
}

async function buyJourney(page, origin, config, handoffs) {
  await step("Chrono and Molecule both have stock offers", async () => {
    const challenges = await json(page, "/api/challenges");
    for (const id of [chrono, molecule]) {
      assert.ok(challenges.some((c) => c.id === id && c.offers_open > 0), `no open ${id} offer`);
    }
    await page.getByRole("link", { name: "Review the sealed report", exact: true }).and(page.locator(`[href="#/c/${chrono}"]`)).click();
  });
  let firstHash;
  let channel;
  await step("Buy Chrono once and open its report", async () => {
    await buyerChecks(page);
    const receipt = await buyReport(page);
    firstHash = await field(receipt, "Payment hash");
    channel = await field(receipt, "Buyer channel");
    assert.match(firstHash, /^[a-f\d]{64}$/i);
    assert.match(channel, /^(?:0x)?[a-f\d]{64}$/i);
    assert.equal(handoffs.length, 1, "the browser must claim exactly one pooled channel");
  }, page, true);
  await step("Chrono replay fails on the old revision and passes on the fixed revision", async () => {
    await page.getByText("Failure reproduced", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Replay on the fixed revision", exact: true }).click();
    await page.getByText("Rule holds", { exact: true }).waitFor();
  }, page);
  await step("Chrono input, Rust regression test and replay kit download bytes verify", () => verifyDownloads(page, origin, config), page);
  await step("Buy Molecule once and open its report using the same channel", async () => {
    const next = page.getByRole("link", { name: "Review another challenge", exact: true });
    assert.equal(await next.getAttribute("href"), `#/c/${molecule}`);
    await next.click();
    await buyerChecks(page);
    const receipt = await buyReport(page);
    const secondHash = await field(receipt, "Payment hash");
    assert.match(secondHash, /^[a-f\d]{64}$/i);
    assert.notEqual(secondHash, firstHash);
    assert.equal(await field(receipt, "Buyer channel"), channel);
    assert.equal(handoffs.length, 1, "a second pool channel was claimed");
    await receipt.getByText("2 payments observed on the same buyer channel", { exact: true }).waitFor();
    const payments = receipt.getByRole("listitem");
    assert.equal(await payments.count(), 2);
    assert.match(await payments.filter({ hasText: chrono }).textContent(), new RegExp(firstHash));
    assert.match(await payments.filter({ hasText: molecule }).textContent(), new RegExp(secondHash));
  }, page, true);
}

async function visitorJourney(page, origin, handoffs) {
  const challengeId = await step("Write, sign and publish a visitor challenge", async () => {
    await page.getByRole("link", { name: "Write a challenge", exact: true }).click();
    await page.getByRole("button", { name: "Make my key", exact: true }).click();
    await page.getByText(/^New key made\./).waitFor();
    await page.selectOption("#nc-program", chrono);
    await page.selectOption("#nc-price", "1");
    await page.fill("#nc-days", "2");
    await page.fill("#nc-name", "Hosted journey challenge");
    await page.getByRole("button", { name: "Sign and publish", exact: true }).click();
    await page.getByText("Signed with your key and published").waitFor();
    return (await page.locator("dd").filter({ hasText: /^chrono-1705-u[a-f\d]{16}$/ }).textContent()).trim();
  });
  const jobId = await step("Researcher's desk queues one proof", async () => {
    await page.getByRole("link", { name: "Next: prove it at the researcher's desk", exact: true }).click();
    await page.getByRole("heading", { name: "Researcher's desk", exact: true }).waitFor();
    assert.equal(await page.locator(".checks li.ok").count(), 5);
    assert.equal(await page.locator(".checks li:not(.ok)").count(), 0);
    await page.getByText("Prover online", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Use the known public example", exact: true }).click();
    await page.getByRole("button", { name: "Try it", exact: true }).click();
    await page.getByText("Rule broken", { exact: true }).waitFor();
    const [response] = await Promise.all([
      page.waitForResponse((response) =>
        response.url() === `${origin}/api/jobs` && response.request().method() === "POST"),
      page.getByRole("button", { name: "Prove and send sealed offer", exact: true }).click(),
    ]);
    assert.equal(response.status(), 201, "proving job was not accepted");
    const { job_id: jobId } = await response.json();
    assert.match(jobId, /^[a-f\d]{32}$/);
    return jobId;
  });
  await step("Hosted worker publishes the sealed offer", async () => {
    const status = page.locator(".pay .verdict").filter({ hasText: /^(Offer ready|Failed|Not sent)\b/ });
    await status.waitFor({ timeout: 11 * 60000 });
    const verdict = await status.textContent();
    assert.match(verdict, /^Offer ready/, verdict);
    const job = await json(page, `/api/jobs/${jobId}`);
    assert.equal(job.status, "ready");
    assert.match(job.offer_id, new RegExp(`^${challengeId}-[a-f\\d]{16}$`));
    const link = page.getByRole("link", { name: "Next: buy it as the maintainer", exact: true });
    assert.equal(await link.getAttribute("href"), `#/o/${challengeId}/${job.offer_id}`);
    await link.click();
  });
  await step("Visitor buys the offer and opens the report with their own key", async () => {
    await buyerChecks(page, 15);
    await page.getByText(/Your browser checks this offer against your maintainer key/).waitFor();
    await buyReport(page);
    assert.equal(handoffs.length, 1, "the browser must claim exactly one pooled channel");
    await page.getByText("Failure reproduced", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Replay on the fixed revision", exact: true }).click();
    await page.getByText("Rule holds", { exact: true }).waitFor();
  }, page, true);
}

async function main() {
  const mode = process.env.HOSTED_MODE ?? "read";
  assert.ok(["read", "buy", "visitor"].includes(mode), "HOSTED_MODE must be read, buy or visitor");
  assert.ok(mode === "read" || process.env.HOSTED_SPEND === "1", `${mode} requires HOSTED_SPEND=1`);
  const timeoutText = process.env.HOSTED_TIMEOUT_MS;
  const timeout = Number(timeoutText ?? 15000);
  assert.ok(
    (timeoutText === undefined || /^\d+$/.test(timeoutText)) && timeout > 0 && timeout <= 2147483647,
    "HOSTED_TIMEOUT_MS must be a positive integer no greater than 2147483647",
  );
  const url = new URL(process.env.HOSTED_URL ?? "https://proofdesk.gudman.xyz");
  assert.ok(
    !url.username && !url.password && (url.protocol === "https:" ||
      (mode === "read" && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))),
    "HOSTED_URL must be HTTPS, or loopback HTTP in read mode",
  );
  assert.ok(url.pathname === "/" && !url.search && !url.hash, "HOSTED_URL must name the site root");
  const browser = await chromium.launch({
    executablePath: findChrome(),
    headless: true,
    args: chromeArgs(process.env.HOSTED_RESOLVE),
  });
  try {
    const context = await browser.newContext({ viewport: desktop, acceptDownloads: true, serviceWorkers: "block" });
    const page = await context.newPage();
    const diagnostics = [];
    const handoffs = [];
    page.setDefaultTimeout(timeout);
    page.on("pageerror", (error) => diagnostics.push(error.message));
    page.on("console", (message) => {
      if (mode === "read" && message.location().url === `${url.origin}/api/handoff` && /409/.test(message.text())) return;
      if (message.type() === "error" || /content security policy/i.test(message.text())) diagnostics.push(message.text());
    });
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url() === `${url.origin}/api/handoff`) handoffs.push(request);
    });
    if (mode === "read") {
      await context.route("**/*", (route) => {
        const request = route.request();
        // Inspecting a genuine offer can trigger preparation. Keep read mode local even
        // after its timer or an evidence interaction expresses interest in the offer.
        if (request.method() === "POST" && request.url() === `${url.origin}/api/handoff`) {
          return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "The read-only hosted check does not claim a payment channel." }) });
        }
        if (["GET", "HEAD", "OPTIONS"].includes(request.method()) || isChainRead(request, url.origin)) {
          return route.continue();
        }
        diagnostics.push(`blocked ${request.method()} ${new URL(request.url()).pathname}`);
        return route.abort();
      });
      await context.routeWebSocket("**/*", (socket) => {
        diagnostics.push("blocked WebSocket connection in read mode");
        return socket.close();
      });
      await readJourney(page, url.origin, diagnostics, timeout, timeoutText !== undefined);
    } else {
      await navigate(page, new URL("/app", url).href);
      const config = await healthyConfig(page);
      if (mode === "buy") await buyJourney(page, url.origin, config, handoffs);
      else await visitorJourney(page, url.origin, handoffs);
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.log(`FAIL ${error.message.replace(/\s*\r?\n\s*/g, " | ")}`);
    process.exitCode = 1;
  });
}
