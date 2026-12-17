import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { createApp } from "../../server/index.mjs";
import { loadConfig } from "../../server/config.mjs";
import { findChrome } from "../../tools/lib.mjs";
import { payEnabled, setUpChannel } from "./hosted-journey.mjs";

const stock = /^#\/c\/(chrono-1705|molecule-117)$/;
const stockIds = ["chrono-1705", "molecule-117"];
const catalogueOffer = /^Review (?:the )?sealed report · [\d.]+ test CKB$/;
const payName = /^Pay [\d.]+ CKB & open$/;
const paymentPaths = /\/(?:api\/(?:handoff|jobs|admin|worker)\b|api\/offers\/[^/]+\/settled\b)/;
const timeout = 120000;
const recoveryBudget = 300000;
const sampleEvery = 5000;
const desktop = { width: 1440, height: 900 };
const phone = { width: 375, height: 812 };
const mobile = {
  deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
};
const clean = (message) => String(message).replace(/\b(?:0x)?[a-f\d]{64,}\b/gi, "[redacted]")
  .replace(/https?:\/\/[^\s]+/g, (url) => {
    try { return new URL(url).pathname; } catch { return "[URL]"; }
  });
const failed = ({ errors }) => errors.length > 0;
// The in-tab Fiber node logs each failed send attempt at ERROR level, including the readiness
// dry runs the app retries before it enables Pay. Before the Pay click no real payment exists.
const fiberRouteLog = /^(?:%cERROR%c crates\/fiber-lib\/src\/(?:fiber|rpc)\/payment\.rs:\d+%c (?:build_payment_routes failed to build route: |Failed to send payment: SendPaymentError\("Failed to build route, |Can't find payment session\b|rpc request failed error="Send payment error: Failed to build route, )|ErrorObject \{ code: ServerError\(-32000\), message: "Send payment error: Failed to build route, )/;

// Set aside Fiber route-build lines logged before the Pay click, and only when the app recorded a
// readiness dry run that failed and then succeeded. In an interrupted row, also those the
// reopened page logged between the reopen and the gate's first sight of its channel ready (or the
// first press, if earlier), and only when that page's own readiness record shows a dry run that
// failed and then succeeded. Everything else still fails the session. Runs before
// setAsideNotFoundLogs(), whose reopen index it keeps in step.
export function setAsideReadinessLogs(result) {
  const pre = Boolean(result.readinessRetried) && result.consoleBeforePay != null;
  const from = result.consoleBeforeReopen;
  const to = result.consoleReopenReady;
  const reopen = result.kind === "interrupted" && result.reopenReadinessRetried === true &&
    Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to >= from;
  if (!pre && !reopen) return;
  const kept = [];
  const before = [];
  const reopened = [];
  let shift = 0;
  result.consoleErrors.forEach((line, i) => {
    const inPre = pre && i < result.consoleBeforePay;
    const inReopen = reopen && i >= from && i < to;
    if (!fiberRouteLog.test(line) || !(inPre || inReopen)) return kept.push(line);
    (inPre ? before : reopened).push(line);
    if (Number.isInteger(from) && i < from) shift++;
  });
  if (pre) {
    result.readinessLogs = before;
    result.consoleBeforePay = null;
  }
  if (reopen) {
    result.reopenReadinessLogs = reopened;
    result.consoleReopenReady = null;
  }
  if (Number.isInteger(from)) result.consoleBeforeReopen = from - shift;
  result.consoleErrors = kept;
}

const fiberNotFoundLog = /^(?:%cERROR%c crates\/fiber-lib\/src\/(?:fiber|rpc)\/payment\.rs:\d+%c |ErrorObject \{ )/;
// Matches the strict not-found text that app/web/js/node.js `isNotFound` recognises.
const isStrictNotFound = (line) => /payment session not found/i.test(line);

// Set aside Fiber "Payment session not found" console errors logged after reopen in an
// interrupted row when they name that row's own 64-hex payment hash.
export function setAsideNotFoundLogs(result) {
  if (result.kind !== "interrupted") return;
  if (!Number.isInteger(result.consoleBeforeReopen) || result.consoleBeforeReopen < 0) return;
  if (typeof result.paymentHash !== "string" || !/^(?:0x)?[0-9a-f]{64}$/i.test(result.paymentHash)) return;
  const bareHash = result.paymentHash.replace(/^0x/i, "");
  const hasOwnHash = new RegExp(`(?:^|[^0-9a-f])(?:0x)?${bareHash}(?![0-9a-f])`, "i");
  const matches = (line) => fiberNotFoundLog.test(line) && isStrictNotFound(line) && hasOwnHash.test(line);
  const before = result.consoleErrors.slice(0, result.consoleBeforeReopen);
  const after = result.consoleErrors.slice(result.consoleBeforeReopen);
  result.notFoundLogs = after.filter(matches);
  result.consoleErrors = [...before, ...after.filter((line) => !matches(line))];
  result.consoleBeforeReopen = null;
}
const round = (ms) => Math.round(ms * 10) / 10;
const oldInvoicePollMs = 45000;
const oldInvoiceEveryMs = 5000;

// Milliseconds left in the recovery budget. Once a sample has seen the reopened page's
// channel ready, the 300 s budget runs from that mark so slow readiness does not consume
// the 120 s wait, the next 5 s sample, the press or loading the fresh offer. Before the
// channel is ready it runs from the reopen instead. A later sample whose page read failed
// keeps the latest channel-ready mark ever seen.
export function recoveryLeft(sample, reopenedAt, now = Date.now(), seenReadyMs = null) {
  const sampleReady = sample?.channelReadyMs == null ? null : Math.max(0, sample.at - sample.pageMs + sample.channelReadyMs);
  const ready = Math.max(seenReadyMs ?? 0, sampleReady ?? 0);
  return recoveryBudget - Math.max(0, now - reopenedAt - ready);
}

// Interrupted payment outcomes. Recovered: the same payment settled and its report opened,
// directly or after the one guarded resend, Fiber's failure verdict released the offer, or a
// payment stuck in the browser was set aside on a press after the hub and the payee confirmed it
// had not arrived, and a fresh offer was then bought over the same channel.
const released = "stuck payment released after hub confirmation";
const recovered = new Set(["settled and opened", "resent once and opened", "failed and released", released]);
const paidBy = { "settled and opened": 1, "resent once and opened": 1, "failed and released": 0, "released without Fiber failure": 0, "unpaid and buyable": 0, [released]: 1 };
const exitRuleMs = 120000;

// A sample shows a payment genuinely in flight when Fiber still has it as Created or Inflight
// and a hub channel carries an offered TLC balance.
export function inFlight(sample) {
  const offered = Array.isArray(sample?.channels) && sample.channels.some(({ offered }) => /^0x[\da-f]+$/i.test(offered ?? "") && BigInt(offered) > 0n);
  return ["Created", "Inflight"].includes(sample?.payment?.status) && offered;
}

function assertOldInvoiceUnpaid(fresh) {
  const poll = fresh?.oldInvoicePoll;
  assert.ok(poll && Array.isArray(poll.checks), "the old invoice was not polled after the fresh purchase");
  assert.ok(poll.checks.length >= 6, "the old invoice was polled fewer than 6 times after the fresh purchase");
  const bad = poll.checks.find(({ status }) => status !== "unpaid");
  if (bad) {
    assert.fail(bad.status === "paid"
      ? "the old invoice was reported paid after the fresh purchase"
      : "the old invoice poll could not confirm it stayed unpaid");
  }
  assert.ok(Number.isFinite(poll.spanMs) && poll.spanMs >= oldInvoicePollMs,
    "the old invoice was not watched unpaid for 45 s after the fresh purchase");
  assert.ok(poll.spanMs - poll.checks.at(-1).at <= 10000,
    "the old invoice poll's last check was not within 10 s of the end");
}

// What the reopened page showed after the interruption, judged. Throws on anything that is
// never acceptable: another payment, an unpressed or repeated resend, another channel claim,
// a report for a different payment, or no explanation at all.
export function judgeRecovery(r) {
  assert.equal(r.sends, 0, "retry sent another payment for the same offer");
  assert.ok(r.resends <= (r.resendPressed ? 1 : 0), "the payment was sent again more than once or without a press");
  const recordResends = r.recordResends ?? 0;
  assert.ok(Number.isInteger(recordResends) && recordResends >= 0 && recordResends <= 1, "the purchase record recorded more than one resend");
  assert.equal(r.handoffRequests, 0, "retry requested another channel after sending payment");
  if (r.exitPressed) {
    const presses = r.presses;
    assert.ok(Array.isArray(presses) && presses.length >= 1 && presses.length <= 2,
      "the start-over presses were not logged or there were more than two");
    for (const [i, p] of presses.entries()) {
      assert.ok(p && p.press === i + 1, "the start-over press outcomes are out of order");
      assert.ok(["ready", "unknown", "busy", "paid", "not ready"].includes(p.outcome), "a start-over press logged no outcome");
      if (p.outcome === "busy" || p.outcome === "paid") {
        assert.equal(i, presses.length - 1, `the start-over was pressed again after an answer was ${p.outcome}`);
      }
      if (i > 0) {
        assert.ok(["unknown", "not ready"].includes(presses[i - 1].outcome),
          "the start-over was pressed again after an answer that was not retryable");
      }
    }
  } else {
    assert.equal(r.presses?.length ?? 0, 0, "a start-over press was logged without a press");
  }
  if (r.exitShown) {
    assert.ok(r.exitShown.verdict?.hub === "idle" && r.exitShown.verdict?.payee === "unpaid",
      "the start-over appeared without both the hub and the payee confirming");
    assert.ok(Number.isFinite(r.exitShown.at) && Number.isFinite(r.exitShown.readyAt) && r.exitShown.at - r.exitShown.readyAt >= exitRuleMs,
      "the start-over appeared before the channel was ready for 120 s");
  }
  if (r.exitPressed) {
    assert.ok(r.exitShown, "the start-over was pressed without being recorded as shown");
    assert.ok(!r.resendPressed && r.resends === 0 && recordResends === 0, "the stuck payment was sent again");
    if (r.state !== "abandoned") {
      // A press that did not set the record aside is only recovered if the payment itself
      // settles and opens its report; the press must not have been repeated after a terminal answer.
      if (r.opened && r.samePayment && r.state === "settled") {
        assert.ok(r.messages.every((words) => !/no money moved/i.test(words)), "a settled payment was described as no money moved");
        return "settled and opened";
      }
      assert.equal(r.state, "abandoned", "the start-over did not mark the purchase abandoned");
    }
    assert.equal(r.presses.at(-1)?.outcome, "ready", "the press that abandoned did not log two fresh idle hub answers and an unpaid payee answer");
    assert.ok(r.pressAnswers?.hub === "idle" && r.pressAnswers?.payee === "unpaid",
      "the press did not log fresh idle hub and unpaid payee answers");
    assert.equal(r.serverUnpaid, true, "the server does not report the old offer unpaid");
    assert.equal(r.freshOffer, true, "the page did not show a fresh offer after the start-over");
    // The fresh offer is paid over the same channel that still holds the stuck TLC.
    const f = r.fresh;
    assert.ok(f?.bought, `the fresh offer could not be bought over the same channel${f?.error ? `: ${f.error}` : ""}`);
    assert.ok(f.sends === r.sends + 1 && f.freshState === "settled" && f.otherHash === true,
      "the fresh purchase was not exactly one settled payment for a different hash");
    assert.ok(f.sameChannel === true, "the fresh purchase was not paid over the old buyer channel");
    // The old record stays abandoned, and the fresh purchase added the only send after reopen
    // (no resend marks or record resends), so the old payment hash was not sent again here.
    assert.ok(f.oldState === "abandoned" && f.oldHash !== f.freshHash && r.sends === 0 && r.resends === 0 &&
      recordResends === 0 && f.sends === r.sends + 1,
      "the abandoned purchase changed or was sent again after the fresh purchase");
    assert.equal(f.channelReady, true, "the buyer channel is not ChannelReady after the fresh purchase");
    assertOldInvoiceUnpaid(f);
    assert.equal(r.handoffsAfterExit, 0, "a channel was claimed after the start-over press");
    return released;
  }
  assert.notEqual(r.state, "abandoned", "the purchase was abandoned without the start-over press");
  if (r.opened) {
    assert.ok(r.samePayment && r.state === "settled", "opened report did not match the interrupted payment");
    if (r.resendPressed) return "resent once and opened";
    assert.ok(r.messages.every((words) => !/no money moved/i.test(words)), "a settled payment was described as no money moved");
    return "settled and opened";
  }
  assert.ok(r.messages.length > 0, "recovery showed no explanation");
  if (r.failVerdict && r.state === "failed") {
    return r.last?.payment?.status === "Failed" ? "failed and released" : "released without Fiber failure";
  }
  if (r.buyable && r.state === null && r.notFound) return "unpaid and buyable";
  if (inFlight(r.last)) return "still in flight";
  throw new Error(`same offer did not recover (${r.state ?? "unknown"}): ${r.messages.join(" | ")}`);
}

// The node's view of an interrupted payment, read through the page's own node: the payment's
// status or the exact lookup error, every hub channel, and the record's saved channel balance.
async function sampleInterruption(page, hash, since, offerId) {
  const at = Date.now() - since;
  try {
    const sample = await page.evaluate(async ({ hash, id }) => {
      const { state, purchases } = window.proofdesk ?? {};
      const node = state?.node;
      const rec = purchases?.get(localStorage, id);
      const out = { pageMs: Math.round(performance.now()), record: rec?.state ?? null, usable: state?.usable ?? null,
        resendOffered: state?.resend?.has(id) ?? false,
        saved: rec?.buyer_channel ? { balance: rec.buyer_channel.balance, amount: rec.buyer_channel.amount } : null,
        nodeStartedMs: window.__pdTimings?.nodeStarted ?? null, channelReadyMs: window.__pdTimings?.channelReady ?? null,
        readinessRetried: Object.values(window.__pdTimings?.channelReadiness?.dryRuns ?? {})
          .some(({ first, success }) => Boolean(first?.error) && success != null && success.at > first.at),
        exitOffered: state?.exit?.has(id) ?? false, payment: null, channels: null };
      if (!node) return out;
      const withTimeout = (promise, label) => {
        let timer;
        return Promise.race([
          promise,
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} timed out after 10 s`)), 10000); }),
        ]).finally(() => clearTimeout(timer));
      };
      try {
        const payment = await withTimeout(node.getPayment("0x" + hash), "getPayment");
        out.payment = { status: payment.status, error: payment.failed_error ?? null };
      } catch (error) {
        out.payment = { status: null, error: String(error?.message ?? error) };
      }
      try {
        out.channels = (await withTimeout(node.hubChannels(), "hubChannels")).map((c) => ({ saved: c.channel_id === rec?.buyer_channel?.id,
          state: c.state?.state_name ?? null, enabled: c.enabled, local: c.local_balance,
          offered: c.offered_tlc_balance, received: c.received_tlc_balance }));
      } catch (error) {
        out.channels = String(error?.message ?? error);
      }
      return out;
    }, { hash, id: offerId });
    if (sample.payment?.error) sample.payment.error = clean(sample.payment.error);
    if (typeof sample.channels === "string") sample.channels = clean(sample.channels);
    return { at, ...sample };
  } catch (error) {
    return { at, error: clean(error.message.split("\n")[0]) };
  }
}

function interruptionLine(log) {
  const s = (ms) => (ms == null ? "not yet" : `${round(ms / 1000)} s`);
  const said = (x) => x?.payment ? x.payment.status ?? `lookup error "${x.payment.error}"` : x?.error ?? "no node";
  const offered = (x) => Array.isArray(x?.channels) ? x.channels.map((c) => c.offered).join(",") || "no channel" : "unread";
  const last = log.samples.at(-1);
  const presses = log.presses?.length
    ? `; start-over presses ${log.presses.map(({ press, outcome }) => `${press} ${outcome}`).join(", ")}` : "";
  const oldInvoice = log.oldInvoice
    ? `; old invoice checks ${log.oldInvoice.checks.map(({ at, status }) => `${round(at / 1000)} s ${status}`).join(", ")}` +
      `, old payment ${log.oldInvoice.payment}, offered TLC ${log.oldInvoice.offeredTlc}, hub ${log.oldInvoice.hub}` : "";
  return `recovery log: before close ${said(log.beforeClose)}, offered TLC ${offered(log.beforeClose)}; ` +
    `node started ${s(last?.nodeStartedMs)}, channel ready ${s(last?.channelReadyMs)}; ` +
    `${log.samples.length} samples over ${s(last?.at)}; last ${said(last)}, offered TLC ${offered(last)}` +
    `${log.resendPressedAt != null ? `; resend pressed at ${s(log.resendPressedAt)}` : ""}` +
    `${log.exitPressedAt != null ? `; start-over pressed at ${s(log.exitPressedAt)}, hub ${log.pressAnswers?.hub ?? "unlogged"}, payee ${log.pressAnswers?.payee ?? "unlogged"}` : ""}` +
    presses + oldInvoice;
}

async function json(base, pathname) {
  const res = await fetch(new URL(pathname, base), { redirect: "error", signal: AbortSignal.timeout(15000) });
  assert.ok(res.ok, `${pathname} returned HTTP ${res.status}`);
  return res.json();
}

async function inventory(base) {
  const [config, rows] = await Promise.all([json(base, "/api/config"), json(base, "/api/challenges")]);
  assert.ok(Number.isInteger(config.poolAvailable) && config.poolAvailable >= 0, "missing pool availability");
  assert.equal(config.network, "testnet");
  const offers = rows.filter(({ id }) => stockIds.includes(id)).map(({ id, offers_open, offers_paid }) => {
    assert.ok([offers_open, offers_paid].every((n) => Number.isInteger(n) && n >= 0), `missing counts for ${id}`);
    return { id, open: offers_open, paid: offers_paid };
  });
  return {
    poolAvailable: config.poolAvailable,
    offersOpen: offers.reduce((total, row) => total + row.open, 0),
    offersPaid: offers.reduce((total, row) => total + row.paid, 0),
    offers,
  };
}

function isChainRead(request) {
  if (request.method() === "OPTIONS") return true;
  if (request.method() !== "POST") return false;
  try {
    const body = request.postDataJSON();
    const calls = Array.isArray(body) ? body : [body];
    return calls.length > 0 && calls.every((call) => call?.jsonrpc === "2.0" && call.method === "get_cells");
  } catch {
    return false;
  }
}

async function setupPage(context, base, result, ckbRpc, fixture) {
  context.setDefaultTimeout(timeout);
  if (result.kind === "read") {
    await context.routeWebSocket("**/*", (socket) => {
      result.blockedRequests.push("WebSocket");
      return socket.close();
    });
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (url.origin === base.origin && method === "GET" && !paymentPaths.test(url.pathname)) {
        if (fixture && url.pathname === "/api/demo-maintainer-key") {
          return route.fulfill({ json: { pubkey: fixture.pubkey } });
        }
        if (fixture && url.pathname === "/js/node.js") {
          return route.fulfill({ contentType: "text/javascript", body: `
            export const hasNodeState = () => false;
            export class BuyerNode {
              async start() {}
              async parseInvoice() { return ${JSON.stringify(fixture.invoice)}; }
            }
          ` });
        }
        return route.continue();
      }
      if (url.href === ckbRpc && url.origin !== base.origin && isChainRead(request)) return route.continue();
      result.blockedRequests.push(`${method} ${url.pathname}`);
      return route.abort();
    });
  }
  const page = context.pages()[0] ?? await context.newPage();
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/handoff" && request.method() === "POST") result.handoffRequests++;
  });
  page.on("pageerror", (error) => result.errors.push(`page error: ${clean(error.message)}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // A resource failure names its URL only in the message location.
    const source = /^Failed to load resource/.test(message.text()) ? message.location().url : "";
    result.consoleErrors.push(source ? `${message.text()} (${source})` : message.text());
  });
  page.on("requestfailed", (request) => {
    // Navigations and closing a context can cancel an otherwise healthy request.
    result.failedRequests.push({ method: request.method(), path: new URL(request.url()).pathname,
      error: clean(request.failure()?.errorText), cancelled: request.failure()?.errorText === "net::ERR_ABORTED" });
  });
  page.on("response", (response) => {
    if (response.status() >= 400) {
      result.failedRequests.push({ method: response.request().method(), path: new URL(response.url()).pathname,
        error: `HTTP ${response.status()}`, cancelled: false });
    }
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (result.kind === "read") {
    await cdp.send("Network.setBlockedURLs", { urls: [
      "*/api/handoff*", "*/api/admin/*", "*/api/worker/*", "*/api/jobs*", "*/api/offers/*/settled*",
    ] });
  }
  if (result.throttled) {
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 150, downloadThroughput: 1600000 / 8, uploadThroughput: 750000 / 8,
    });
  }
  return page;
}

async function navigate(page, url) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded" });
  assert.ok(response === null || response.ok(), `navigation returned HTTP ${response?.status()}`);
  assert.equal(page.url(), url, "navigation left the requested route");
}

async function measure(page, result, view, targets) {
  if (result.viewport !== "phone") return;
  const { width, scrollWidth } = await page.evaluate(() => ({
    width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
  }));
  assert.equal(width, phone.width, "phone layout viewport");
  if (scrollWidth > width) result.overflow.push({ view, width, scrollWidth });
  for (const [label, target] of targets) {
    const box = await target.boundingBox();
    assert.ok(box, `${view}: ${label} is missing`);
    const size = { view, label, width: round(box.width), height: round(box.height),
      passes: box.width >= 44 && box.height >= 44 };
    result.tapTargets.push(size);
  }
}

async function openOffer(page, base, result) {
  const app = new URL("/app", base);
  await navigate(page, app.href);
  const offer = page.locator("main a.primary").and(page.getByRole("link", { name: catalogueOffer }));
  const jump = page.getByRole("button", { name: "Go to the testnet catalogue", exact: true });
  const height = result.viewport === "phone" ? phone.height : desktop.height;
  const onScreen = (box) => box && box.y >= 0 && box.y + box.height <= height;
  await offer.waitFor();
  // The practice case leads the work desk and the catalogue below it is one named press away.
  const practice = await page.locator("main .work-desk h1").boundingBox();
  assert.ok(onScreen(practice), "the practice case does not lead the first screen");
  assert.ok(onScreen(await jump.boundingBox()), "the catalogue control is outside the first screen");
  assert.ok(practice.y < (await offer.boundingBox()).y, "the practice case must come before the testnet offer");
  result.firstScreenMs = round(await page.evaluate(() => new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now()))))));
  await jump.click();
  await page.waitForFunction(() => document.activeElement?.id === "market-title");
  await page.waitForFunction((selector) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box && box.top >= 0 && box.bottom <= innerHeight;
  }, "main .featured a.primary").catch(() => assert.fail("the catalogue control did not bring the stock offer fully into view"));
  const href = await offer.getAttribute("href");
  assert.match(href, stock);
  result.challenge = href.slice(4);
  if (result.kind === "read") {
    await measure(page, result, "catalogue", [["Go to the testnet catalogue", jump], ["Review the sealed report", offer]]);
    // Read the catalogue link without activating it. A trusted click makes the
    // product prepare a funded channel even when the visitor never presses Pay.
    await navigate(page, new URL(href, app).href);
  } else {
    await offer.click();
  }
  await page.getByRole("heading", { name: "Review and pay", exact: true }).waitFor();
  const checks = page.getByRole("region", { name: "Checks", exact: true }).locator(".checks li");
  result.checks = await checks.evaluateAll((rows) => ({
    count: rows.length, failures: rows.filter((row) => !row.classList.contains("ok"))
      .map((row) => row.querySelector(".label").textContent),
  }));
  const marks = await page.evaluate(() => ({
    started: window.__pdTimings?.offerLoadStarted, done: window.__pdTimings?.offerChecksDone,
  }));
  assert.ok(Number.isFinite(marks.started) && Number.isFinite(marks.done) && marks.done >= marks.started,
    "missing buyer check timing marks");
  result.offerChecksMs = round(marks.done - marks.started);
  assert.ok(result.checks.count >= 14 && !result.checks.failures.length, JSON.stringify(result.checks));
  if (result.kind === "read") {
    await measure(page, result, "offer", [["Pay", page.getByRole("button", { name: payName })]]);
  }
}

async function readJourney(page, base, result) {
  await openOffer(page, base, result);
  await navigate(page, new URL("/app#/desk/chrono-1705", base).href);
  await page.getByRole("heading", { name: "Researcher's desk", exact: true }).waitFor();
  await page.locator("#in-format").fill("%Y-%m-%dT%H:%M:%S");
  await page.locator("#in-text").fill("2025-06-03T13:48:36");
  const tryIt = page.getByRole("button", { name: "Try it", exact: true });
  await tryIt.click();
  await page.getByText("Rule holds", { exact: true }).waitFor();
  result.deskReplay = "rule holds";
  const submit = page.getByRole("button", { name: "Prove and send sealed offer", exact: true });
  assert.ok(await submit.isDisabled(), "ordinary date input must not be sent for proving");
  await measure(page, result, "desk", [
    ["Try it", tryIt],
    ["Prove and send sealed offer", submit],
  ]);
  const activity = await page.evaluate(() => ({
    purchases: window.proofdesk.purchases.all(localStorage).length,
    payPressed: window.__pdTimings?.payPressed != null,
    sendingPayment: window.__pdTimings?.sendingPayment != null,
  }));
  result.paymentActivity = activity;
  assert.deepEqual(activity, { purchases: 0, payPressed: false, sendingPayment: false });
  assert.equal(result.handoffRequests, 0, "read-only visit requested a channel");
}

async function verifyOpened(page) {
  await page.getByRole("heading", { name: "Report opened", exact: true }).waitFor({ timeout: 240000 });
  const receipt = page.getByRole("region", { name: "Fiber receipt", exact: true });
  const field = (name) => receipt.getByText(name, { exact: true }).locator("+ dd").textContent();
  assert.equal(await field("Payment"), "Settled according to this browser's Fiber node");
  assert.equal(await field("Payment key matches"), "Yes");
  await page.getByText("Failure reproduced", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Replay on the fixed revision", exact: true }).click();
  await page.getByText("Rule holds", { exact: true }).waitFor();
  // The replay is local and can finish before the server marks the offer paid.
  await page.waitForFunction(() => window.__pdTimings?.serverSettlementDone != null);
}

async function pressPay(page, result) {
  await setUpChannel(page);
  const action = await payEnabled(page);
  result.readinessRetried = await page.evaluate(() => Object.values(window.__pdTimings?.channelReadiness?.dryRuns ?? {})
    .some(({ first, success }) => Boolean(first?.error) && success != null && success.at > first.at));
  result.consoleBeforePay = result.consoleErrors.length;
  await action.click();
}

async function interrupted(page, open, close, result, base) {
  await pressPay(page, result);
  // The app records paymentSent only after Fiber accepts the send or the
  // payment appears in a status lookup. The earlier sending mark is pre-RPC.
  await page.waitForFunction(() => window.__pdTimings?.paymentSent != null);
  const retryUrl = page.url();
  assert.match(new URL(retryUrl).hash, /^#\/o\/(chrono-1705|molecule-117)\/[a-z\d-]+$/);
  // Read the node first, so the terminal-state snapshot below stays the last look before close.
  const offerId = new URL(retryUrl).hash.split("/").at(-1);
  const sentHash = await page.evaluate((id) => window.proofdesk.purchases.get(localStorage, id)?.payment_hash, offerId);
  const log = result.interruptionLog = { beforeClose: await sampleInterruption(page, sentHash, Date.now(), offerId), samples: [] };
  const { paymentHash, buyerChannel, ...interruption } = await page.evaluate(() => {
    const id = location.hash.split("/").at(-1);
    const record = window.proofdesk.purchases.get(localStorage, id);
    const timing = window.__pdTimings;
    return {
      state: record?.state, paymentHash: record?.payment_hash, buyerChannel: record?.buyer_channel?.id ?? null,
      sends: performance.getEntriesByName("proofdesk-sendingPayment").length,
      funded: localStorage.getItem("proofdesk.keys") !== null,
      sendingMs: timing.sendingPayment, sentMs: timing.paymentSent ?? null,
      successMs: timing.paymentSuccess ?? null,
    };
  });
  result.interruption = interruption;
  // Closing the context preserves the live profile's IndexedDB without copying
  // it while the node may still be writing. Open the profile only after close.
  await close();
  assert.ok(interruption.successMs === null && ["intent", "sent"].includes(interruption.state),
    "payment reached a terminal state before the context could close");
  assert.ok(interruption.funded && interruption.sends === 1 && paymentHash, "missing funded payment intent");

  const handoffsBeforeRetry = result.handoffRequests;
  result.paymentHash = paymentHash;
  result.consoleBeforeReopen = result.consoleErrors.length;
  const resumed = await open();
  await resumed.addInitScript(() => {
    window.__gatePaymentMessages = [];
    const seen = new Set();
    new MutationObserver(() => {
      // When the start-over first appears: page time, channel-ready time and the answers it rests on.
      const exit = [...document.querySelectorAll("main .pay button")].find((b) => !b.hidden && b.textContent === "Start over with a fresh offer");
      if (exit && !window.__gateExitShown) {
        const verdict = window.proofdesk?.state?.exitVerdict?.get(location.hash.split("/").at(-1));
        window.__gateExitShown = { at: performance.now(), readyAt: window.__pdTimings?.channelReady ?? null,
          verdict: verdict ? { verdict: verdict.verdict, hub: verdict.hub, payee: verdict.payee } : null };
      }
      for (const element of document.querySelectorAll("main .pay [role=status], main > .verdict")) {
        const words = element.textContent.trim();
        if (words && !seen.has(words)) {
          seen.add(words);
          window.__gatePaymentMessages.push(words);
        }
      }
    }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  });
  // Reopen the original report URL to retry recovery, never a different invoice.
  // The product resumes status queries automatically from the saved intent.
  // Fresh hub and payee answers a start-over press asks for, grouped by press.
  const freshAnswers = [];
  const presses = [];
  let pressedWall = null;
  resumed.on("response", (response) => {
    const url = new URL(response.url());
    const kind = { "hub-status": "hub", "invoice-status": "payee" }[/^\/api\/offers\/([^/]+)\/(hub-status|invoice-status)$/.exec(url.pathname)?.[2]];
    if (!kind || !url.pathname.includes(`/${offerId}/`) || url.searchParams.get("fresh") !== "1" || pressedWall == null) return;
    const entry = { press: presses.length, kind, status: null };
    entry.answered = response.json().then((body) => { entry.status = body?.status ?? null; }, () => { entry.status = null; });
    freshAnswers.push(entry);
  });
  const reopenedAt = Date.now();
  await navigate(resumed, retryUrl);
  // Marks when the app's own start-over handler started and finished its checks.
  await resumed.evaluate(() => {
    window.__gatePress = { started: 0, done: 0 };
    document.addEventListener("click", (event) => {
      const text = event.target instanceof Element ? event.target.closest("button")?.textContent : null;
      if (text !== "Start over with a fresh offer") return;
      const id = location.hash.split("/").at(-1);
      window.__gatePress = { started: performance.now(), done: 0 };
      const timer = setInterval(() => {
        if (window.proofdesk?.state?.abandoning.has(id)) return;
        clearInterval(timer);
        window.__gatePress.done = performance.now();
      }, 20);
    }, true);
  });
  const opened = resumed.getByRole("heading", { name: "Report opened", exact: true });
  const terminal = resumed.locator("main .pay .verdict.fail");
  const pay = resumed.getByRole("button", { name: payName });
  const resend = resumed.getByRole("button", { name: "Send the payment again", exact: true });
  const retry = resumed.getByRole("button", { name: /^(Check payment status|Try opening again)$/ });
  const exit = resumed.getByRole("button", { name: "Start over with a fresh offer", exact: true });
  const outcome = opened.or(terminal).or(pay);
  let resendPressed = false;
  let handoffsAtPress = null;
  let lastSample = null;
  let seenReadyMs = null;
  const budgetLeft = () => recoveryLeft(lastSample, reopenedAt, Date.now(), seenReadyMs);
  const waitUntil = async (check, timeout = budgetLeft()) => {
    const until = Date.now() + Math.max(0, timeout);
    for (;;) {
      if (await check()) return true;
      const left = until - Date.now();
      if (left <= 0) return false;
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, left)));
    }
  };
  const summarise = (press) => {
    const own = freshAnswers.filter((a) => a.press === press);
    const hubs = own.filter((a) => a.kind === "hub").map((a) => a.status);
    const payees = own.filter((a) => a.kind === "payee").map((a) => a.status);
    return {
      hub: hubs.length >= 2 && hubs.every((h) => h === "idle") ? "idle" : hubs.find((h) => h !== "idle") ?? null,
      payee: payees.find((p) => p !== "unpaid") ?? payees[0] ?? null,
      hubs, payees,
    };
  };
  // The reopened page's readiness lines end at the gate's first sight of its channel ready, or
  // at the first press if that comes earlier.
  const readinessEnds = (retried) => {
    if (result.consoleReopenReady != null) return;
    result.consoleReopenReady = result.consoleErrors.length;
    result.reopenReadinessRetried = retried === true;
  };
  try {
    // Sample every 5 s until an outcome or the budget. A payment still in flight is waited
    // for; the guarded resend is pressed at most once; the start-over, which the app shows only
    // after 120 s of readiness, is pressed once, or a second time after a press whose answer
    // was unknown or not ready (never after busy or paid); a retry button is pressed once.
    for (;;) {
      const sample = await sampleInterruption(resumed, paymentHash, reopenedAt, offerId);
      log.samples.push(sample);
      lastSample = sample;
      if (sample.channelReadyMs != null) {
        seenReadyMs = Math.max(seenReadyMs ?? 0, sample.at - sample.pageMs + sample.channelReadyMs);
        readinessEnds(sample.readinessRetried);
      }
      if (await outcome.first().isVisible()) break;
      const left = budgetLeft();
      if (left <= 0) break;
      if (!resendPressed && !presses.length && await resend.isVisible()) {
        readinessEnds(sample.readinessRetried);
        resendPressed = true;
        log.resendPressedAt = Date.now() - reopenedAt;
        await resend.click();
        continue;
      }
      const lastOutcome = presses.at(-1)?.outcome;
      const mayPress = presses.length === 0 || (presses.length < 2 && (lastOutcome === "unknown" || lastOutcome === "not ready"));
      if (!resendPressed && mayPress && await exit.isVisible()) {
        readinessEnds(sample.readinessRetried);
        handoffsAtPress ??= result.handoffRequests;
        const press = { press: presses.length + 1, at: Date.now() - reopenedAt, outcome: null };
        presses.push(press);
        const beforeHash = new URL(resumed.url()).hash;
        pressedWall = Date.now();
        log.exitPressedAt ??= pressedWall - reopenedAt;
        await resumed.evaluate(() => { window.__gatePress = { started: 0, done: 0 }; });
        await exit.click();
        await resumed.waitForFunction(() => window.__gatePress?.started > 0 && window.__gatePress.done > 0,
          undefined, { polling: 25, timeout: Math.max(1, Math.min(30000, budgetLeft())) }).catch(() => {});
        await Promise.all(freshAnswers.filter((a) => a.press === press.press).map((a) => a.answered));
        const after = await resumed.evaluate(({ id, before }) => {
          const rec = window.proofdesk?.purchases?.get(localStorage, id);
          return { hash: location.hash, state: rec?.state ?? null, before };
        }, { id: offerId, before: beforeHash });
        const { hubs, payees } = summarise(press.press);
        if (after.hash !== beforeHash || after.state === "abandoned") press.outcome = "ready";
        else if (hubs.includes("busy")) press.outcome = "busy";
        else if (payees.includes("paid")) press.outcome = "paid";
        else if (hubs.includes("unknown") || payees.includes("unknown") || hubs.includes(null) || payees.includes(null)) press.outcome = "unknown";
        else press.outcome = "not ready";
        press.answers = summarise(press.press);
        log.presses = presses;
        continue;
      }
      if (result.retriedWith == null && await retry.isVisible()) {
        result.retriedWith = await retry.textContent();
        await retry.click();
      }
      const wake = [outcome, ...(resendPressed || presses.length ? [] : [resend, exit])].reduce((a, b) => a.or(b));
      await wake.first().waitFor({ timeout: Math.min(sampleEvery, left) }).catch(() => {});
    }
    if (await opened.isVisible()) await verifyOpened(resumed);
  } finally {
    result.recovery = await resumed.evaluate(({ expectedHash, id }) => {
      const rec = window.proofdesk?.purchases.get(localStorage, id);
      return {
        messages: window.__gatePaymentMessages,
        state: rec?.state ?? null, samePayment: rec?.payment_hash === expectedHash,
        recordResends: rec?.resends ?? 0,
        exitShown: window.__gateExitShown ?? null,
        sends: performance.getEntriesByName("proofdesk-sendingPayment").length,
        resends: performance.getEntriesByName("proofdesk-resendingPayment").length,
      };
    }, { expectedHash: paymentHash, id: offerId });
    result.recovery.messages = result.recovery.messages.map(clean);
    // Claims before the start-over press must be zero; any after it are counted separately.
    result.recovery.handoffRequests = (handoffsAtPress ?? result.handoffRequests) - handoffsBeforeRetry;
    result.recovery.resendPressed = resendPressed;
    result.recovery.exitPressed = presses.length > 0;
    result.recovery.presses = presses;
    await Promise.all(freshAnswers.map((a) => a.answered));
    const lastPress = presses.at(-1);
    log.pressAnswers = result.recovery.pressAnswers = lastPress
      ? (({ hub, payee }) => ({ hub, payee }))(summarise(lastPress.press)) : null;
  }
  let freshOffer = false;
  let serverUnpaid = null;
  let fresh = null;
  if (presses.length) {
    const challenge = new URL(retryUrl).hash.split("/")[2];
    freshOffer = await waitUntil(async () => {
      try {
        return new URL(resumed.url()).hash === `#/c/${challenge}` &&
          await resumed.getByRole("heading", { name: "Review and pay", exact: true }).isVisible() &&
          await pay.isVisible() && !(await resumed.locator("main .doc-head").textContent()).includes(offerId);
      } catch {
        return false;
      }
    });
    if (freshOffer) {
      // Buy the fresh offer: it is paid over the same channel that still holds the stuck TLC, a
      // path only this live run can show works.
      fresh = { bought: false, error: null };
      try {
        await (await payEnabled(resumed, 120000)).click();
        await verifyOpened(resumed);
        Object.assign(fresh, await resumed.evaluate(async ({ old, chan }) => {
          const { state, purchases } = window.proofdesk;
          const id = location.hash.split("/").at(-1);
          const rec = purchases.get(localStorage, id);
          const oldRec = purchases.get(localStorage, old);
          const channels = await state.node.hubChannels().catch(() => null);
          const c = Array.isArray(channels) ? channels.find((x) => x?.channel_id === chan) : null;
          return { sends: performance.getEntriesByName("proofdesk-sendingPayment").length, freshState: rec?.state ?? null,
            otherHash: id !== old && rec != null && rec.payment_hash !== oldRec?.payment_hash,
            oldState: oldRec?.state ?? null, oldHash: oldRec?.payment_hash ?? null, freshHash: rec?.payment_hash ?? null,
            sameChannel: chan != null && rec?.buyer_channel?.id === chan, channelReady: c?.state?.state_name === "ChannelReady" };
        }, { old: offerId, chan: buyerChannel }));
        fresh.bought = true;
      } catch (error) {
        fresh.error = clean(error.message.split("\n")[0]);
      }
      result.freshPurchase = fresh;
      if (fresh.bought) {
        // The old invoice stays unpaid while the fresh offer's report is open. Poll it at the
        // payee on a fixed 5 s schedule for 45 s and record what the node, channel and hub show
        // at the end.
        const poll = { checks: [], spanMs: 0 };
        const pollStart = Date.now();
        for (let target = 0; target <= oldInvoicePollMs; target += oldInvoiceEveryMs) {
          const wait = pollStart + target - Date.now();
          if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
          const at = Date.now() - pollStart;
          let status;
          try {
            const body = await json(base, `/api/offers/${encodeURIComponent(offerId)}/invoice-status?fresh=1`);
            status = body?.status ?? "unknown";
          } catch (error) {
            status = `error: ${clean(error.message)}`;
          }
          poll.checks.push({ at, status });
        }
        poll.spanMs = Date.now() - pollStart;
        fresh.oldInvoicePoll = poll;
        const endSample = await sampleInterruption(resumed, paymentHash, reopenedAt, offerId);
        const endHub = buyerChannel
          ? await json(base, `/api/offers/${encodeURIComponent(offerId)}/hub-status?channel=${encodeURIComponent(buyerChannel)}&fresh=1`)
            .then((body) => body?.status ?? "unknown", (error) => `unread: ${clean(error.message)}`)
          : "no channel";
        log.oldInvoice = { checks: poll.checks, spanMs: poll.spanMs,
          payment: endSample.payment?.status ?? endSample.payment?.error ?? "unread",
          offeredTlc: Array.isArray(endSample.channels) ? endSample.channels.map((c) => c.offered).join(",") || "none"
            : typeof endSample.channels === "string" ? endSample.channels : "unread",
          hub: endHub };
      }
    }
    serverUnpaid = (await json(base, `/api/offers/${encodeURIComponent(offerId)}/invoice-status?fresh=1`)).status === "unpaid";
  } else if (!(await opened.isVisible()) && buyerChannel) {
    // Whether the hub saw anything of a payment still stuck at the end, for the report.
    result.hubAtEnd = await json(base, `/api/offers/${encodeURIComponent(offerId)}/hub-status?channel=${encodeURIComponent(buyerChannel)}&fresh=1`)
      .then((body) => body.status, (error) => `unread: ${clean(error.message)}`);
  }
  // Claims after the start-over press, and the fresh purchase when there was one, are counted here.
  result.recovery.handoffsAfterExit = handoffsAtPress == null ? 0 : result.handoffRequests - handoffsAtPress;
  const buyable = result.recovery.state === null && await waitUntil(async () => {
    try {
      return await pay.isVisible() && await pay.isEnabled() && await pay.getAttribute("aria-disabled") !== "true";
    } catch {
      return false;
    }
  });
  const notFound = buyable && await resumed.evaluate(async (hash) => {
    const { state } = window.proofdesk;
    const node = await state.nodeStarted;
    const { isNotFound } = await import("/js/node.js");
    try {
      await node.getPayment("0x" + hash);
      return false;
    } catch (error) {
      return isNotFound(error);
    }
  }, paymentHash);
  return judgeRecovery({ ...result.recovery, opened: await opened.isVisible(), failVerdict: await terminal.isVisible(),
    buyable, notFound, freshOffer, serverUnpaid, fresh, last: log.samples.at(-1) });
}

function contextOptions(result) {
  const isPhone = result.viewport === "phone";
  return { viewport: isPhone ? phone : desktop, ...(isPhone ? mobile : {}), serviceWorkers: "block" };
}

async function runSession(browser, base, result, ckbRpc, fixture, profile) {
  let context;
  const open = async () => {
    const options = contextOptions(result);
    context = profile
      ? await chromium.launchPersistentContext(profile, { ...options, executablePath: findChrome(), headless: true })
      : await browser.newContext(options);
    return setupPage(context, base, result, ckbRpc, fixture);
  };
  const close = async () => {
    if (!context) return;
    await context.close();
    context = null;
  };
  try {
    if (result.kind !== "read") {
      result.before = await inventory(base);
      const neededOffers = result.kind === "interrupted" ? 2 : 1;
      assert.ok(result.before.poolAvailable > 0 && result.before.offersOpen >= neededOffers,
        result.kind === "interrupted" && result.before.offersOpen < neededOffers
          ? "purchase inventory exhausted: an interrupted run needs two open stock offers"
          : "purchase inventory exhausted");
    }
    const page = await open();
    if (result.kind === "read") await readJourney(page, base, result);
    else {
      await openOffer(page, base, result);
      if (result.kind === "interrupted") result.verdict = await interrupted(page, open, close, result, base);
      else {
        await pressPay(page, result);
        await verifyOpened(page);
      }
    }
  } catch (error) {
    result.errors.push(clean(error.message));
  } finally {
    try {
      await close();
    } catch (error) {
      result.errors.push(clean(error.message));
    }
    if (result.before) {
      try {
        result.after = await inventory(base);
        // The interrupted attempt and its fresh offer share one channel, so the row makes one
        // pool claim, before any start-over press or after it.
        const claims = result.before.poolAvailable - result.after.poolAvailable;
        assert.equal(claims, 1, `expected exactly one pool claim (saw ${claims})`);
        const paid = result.after.offersPaid - result.before.offersPaid;
        const open = result.before.offersOpen - result.after.offersOpen;
        if (result.kind === "interrupted") {
          assert.ok(paid >= 0 && paid <= 1 && open === paid, "unexpected stock inventory delta during interruption");
        }
        const expected = result.verdict ? paidBy[result.verdict] : 1;
        if ((result.verdict || !failed(result)) && expected != null) {
          assert.equal(paid, expected, "stock paid-count delta");
          assert.equal(open, expected, "stock open-count delta");
        }
      } catch (error) {
        result.errors.push(clean(error.message));
      }
    }
    setAsideReadinessLogs(result);
    setAsideNotFoundLogs(result);
    result.consoleErrors = result.consoleErrors.map(clean);
    if (result.readinessLogs) result.readinessLogs = result.readinessLogs.map(clean);
    if (result.reopenReadinessLogs) result.reopenReadinessLogs = result.reopenReadinessLogs.map(clean);
    if (result.notFoundLogs) result.notFoundLogs = result.notFoundLogs.map(clean);
    delete result.paymentHash;
    if (result.consoleErrors.length) result.errors.push("browser console errors");
    if (result.failedRequests.some(({ cancelled }) => !cancelled)) result.errors.push("failed requests");
    if (result.blockedRequests.length) result.errors.push("read-only guard blocked requests");
    if (result.overflow.length) result.errors.push("horizontal overflow");
    if (result.tapTargets.some(({ passes }) => !passes)) result.errors.push("tap targets below 44 × 44 CSS px");
    if (result.kind === "interrupted" && failed(result)) result.verdict = "failed";
  }
}

function row(kind, session, isPhone, throttled) {
  return { kind, session, viewport: isPhone ? "phone" : "desktop", throttled,
    firstScreenMs: null, offerChecksMs: null, consoleErrors: [], failedRequests: [], blockedRequests: [],
    handoffRequests: 0, overflow: [], tapTargets: [], errors: [] };
}

function timings(rows) {
  return ["desktop", "phone"].map((viewport) => {
    const times = rows.filter((row) => row.viewport === viewport && row.firstScreenMs !== null)
      .map(({ firstScreenMs }) => firstScreenMs).sort((a, b) => a - b);
    const n = times.length;
    return { viewport, measured: n,
      medianMs: n ? round((times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2) : null,
      worstMs: n ? times.at(-1) : null };
  });
}

function reportText(report) {
  const { read, purchases, interruption, summary, before, after } = report;
  const lines = [
    "Proofdesk release gate", "",
    `Read sessions passed: ${summary.sessionsPassed}/${report.readTarget}`,
    report.purchaseTarget ? `Purchases passed: ${summary.purchasesPassed}/${report.purchaseTarget}` : "Purchases skipped",
    report.interruptionTarget ? `Interrupted payment: ${summary.interruptionsPassed}/1 (${interruption?.verdict ?? "blocked"})` : "Interrupted payment skipped",
    `Pool available: ${before?.poolAvailable ?? "unknown"} → ${after?.poolAvailable ?? "unknown"}`,
    `Stock offers open: ${before?.offersOpen ?? "unknown"} → ${after?.offersOpen ?? "unknown"}`,
    `Stock offers paid: ${before?.offersPaid ?? "unknown"} → ${after?.offersPaid ?? "unknown"}`, "",
    "Viewport | Measured | Median first screen (ms) | Worst first screen (ms)",
    ...summary.timings.map((row) => `${row.viewport} | ${row.measured} | ${row.medianMs ?? "—"} | ${row.worstMs ?? "—"}`), "",
    "Session | Viewport | First screen (ms) | Offer checks (ms) | Console errors | Failed requests | Overflow | Small targets | Result",
  ];
  for (const result of [...read, ...purchases, ...(interruption ? [interruption] : [])]) {
    const label = `${result.kind} ${result.session}`;
    const small = result.tapTargets.filter(({ passes }) => !passes);
    lines.push([label, result.viewport + (result.throttled ? " throttled" : ""),
      result.firstScreenMs ?? "—", result.offerChecksMs ?? "—", result.consoleErrors.length,
      result.failedRequests.filter(({ cancelled }) => !cancelled).length, result.overflow.length, small.length,
      failed(result) ? "FAIL" : "PASS"].join(" | "));
    for (const error of [...result.errors, ...result.consoleErrors]) lines.push(`  ${label}: ${error}`);
    if (result.interruptionLog) lines.push(`  ${label}: ${interruptionLine(result.interruptionLog)}`);
    if (result.readinessLogs?.length) {
      lines.push(`  ${label}: ${result.readinessLogs.length} Fiber log line(s) from readiness dry runs retried before Pay, not counted`);
    }
    if (result.reopenReadinessLogs?.length) {
      lines.push(`  ${label}: ${result.reopenReadinessLogs.length} Fiber log line(s) from the reopened page's readiness dry runs retried before its channel was ready, not counted`);
    }
    if (result.notFoundLogs?.length) {
      lines.push(`  ${label}: ${result.notFoundLogs.length} Fiber log line(s) for missing payment lookups after reopen, not counted`);
    }
    for (const { method, path, error, cancelled } of result.failedRequests) {
      if (!cancelled) lines.push(`  ${label}: ${method} ${path} — ${error}`);
    }
    for (const blocked of result.blockedRequests) lines.push(`  ${label}: blocked ${blocked}`);
    for (const item of result.overflow) lines.push(`  ${label}: ${item.view} scrolls to ${item.scrollWidth}px at ${item.width}px`);
    for (const item of small) lines.push(`  ${label}: ${item.view} / ${item.label} is ${item.width} × ${item.height}px`);
  }
  for (const error of report.errors) lines.push(`FAIL ${error}`);
  return lines.join("\n") + "\n";
}

async function localFixture(servers, scratch) {
  const repo = new URL("../../../", import.meta.url);
  const sample = new URL("samples/chrono-1705/", repo);
  const challenge = JSON.parse(fs.readFileSync(new URL("challenges/chrono-1705.json", repo)));
  const receipt = fs.readFileSync(new URL("receipt.bin", sample));
  const wasm = await import(new URL("verify-wasm/pkg/proofdesk_verify_wasm.js", repo).href);
  wasm.initSync({ module: fs.readFileSync(new URL("verify-wasm/pkg/proofdesk_verify_wasm_bg.wasm", repo)) });
  const journal = JSON.parse(wasm.verify_receipt(receipt, challenge.image_id));
  const invoice = { currency: "Fibt", amount: String(challenge.price_shannons),
    data: { payment_hash: journal.H, timestamp: Date.now(), attrs: [
      { payee_public_key: journal.payee }, { hash_algorithm: "sha256" }, { expiry_time: 3600 },
    ] } };
  const rpc = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { method, id, params } = JSON.parse(body);
    const result = method === "node_info" ? { pubkey: journal.payee }
      : method === "parse_invoice" ? { invoice }
      : method === "send_payment" && params[0]?.dry_run === true ? { fee: "0x0" } : null;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(result ? { jsonrpc: "2.0", id, result }
      : { jsonrpc: "2.0", id, error: { code: -32601, message: "Unavailable in the gate fixture" } }));
  });
  servers.push(rpc);
  await new Promise((resolve, reject) => rpc.once("error", reject).listen(0, "127.0.0.1", resolve));
  const rpcUrl = `http://127.0.0.1:${rpc.address().port}`;
  const keyFile = new URL(import.meta.url);
  const cfg = loadConfig({
    PROOFDESK_HUB_RPC: rpcUrl,
    PROOFDESK_RESEARCHER_RPC: rpcUrl,
    PROOFDESK_RESEARCHER_PUBKEY: journal.payee,
    PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/1/ws",
    PROOFDESK_CKB_RPC: rpcUrl,
    PROOFDESK_MAINTAINER_KEY_FILE: keyFile,
    PROOFDESK_POOL_DIR: path.join(scratch, "pool"),
    PROOFDESK_OFFERS_DIR: path.join(scratch, "offers"),
  });
  fs.cpSync(sample, path.join(cfg.offersDir, "chrono-1705-local"), { recursive: true });
  const key = createECDH("secp256k1");
  key.generateKeys();
  const readFile = fs.readFileSync;
  const stub = mock.method(fs, "readFileSync", (file, ...args) =>
    file === keyFile ? key.getPrivateKey().toString("hex").padStart(64, "0") : readFile(file, ...args));
  let app;
  try {
    app = await createApp(cfg);
  } finally {
    stub.mock.restore();
  }
  // The signed sample is bound to the published public key. The read-only
  // browser fixture only needs that public half, and never opens a report.
  app.catalog.maintainerPubkey = journal.M;
  servers.push(app.server);
  await new Promise((resolve, reject) => app.server.once("error", reject).listen(0, "127.0.0.1", resolve));
  return { base: new URL(`http://127.0.0.1:${app.server.address().port}/`), pubkey: journal.M, invoice };
}

export function gateTargets(env, local) {
  const spend = env.GATE_SPEND === "1";
  const interrupt = env.GATE_INTERRUPT ?? "0";
  assert.match(interrupt, /^[01]$/, "GATE_INTERRUPT must be 0 or 1");
  assert.ok(interrupt === "0" || spend, "interruption requires GATE_SPEND=1");
  const requested = env.GATE_PURCHASES ?? "3";
  assert.match(requested, /^[0-6]$/, "GATE_PURCHASES must be an integer from 0 to 6");
  assert.ok(!(local && spend), "the local gate cannot spend");
  return { readTarget: local === "--local-quick" ? 4 : 20,
    purchaseTarget: spend && interrupt === "0" ? Number(requested) : 0, interruptionTarget: Number(interrupt) };
}

export async function runSpendStage(report, config, run) {
  const attempts = report.purchaseTarget + report.interruptionTarget;
  if (!attempts) return;
  assert.ok(report.read.length === report.readTarget && !report.read.some(failed),
    "incomplete or failed read stage, spending blocked");
  assert.equal(config.researcherOnline, true, "researcher is offline");
  // Each attempt uses one ready channel. An interrupted attempt also needs a second open stock
  // offer to buy after the first is set aside.
  const neededOffers = attempts + (report.interruptionTarget ? 1 : 0);
  assert.ok(report.afterRead.poolAvailable >= attempts && report.afterRead.offersOpen >= neededOffers,
    "insufficient stock offers or channels for the selected stage");
  if (report.interruptionTarget) {
    report.interruption = row("interrupted", 1, true, true);
    await run(report.interruption);
    if (report.interruption.verdict === "unpaid and buyable") {
      report.interruption.errors.push("recovery left the offer buyable, but the purchase did not open a report");
    }
    if (report.interruption.verdict === "released without Fiber failure") {
      report.interruption.errors.push("recovery released the offer without Fiber reporting Failed");
    }
    if (report.interruption.verdict === "still in flight") {
      const idle = report.interruption.hubAtEnd === "idle" ? ", the hub saw nothing in flight and no start-over was pressed" : "";
      report.interruption.errors.push(`the payment was still in flight when the ${recoveryBudget / 1000} s recovery budget ran out${idle}`);
    }
    return;
  }
  for (let i = 1; i <= report.purchaseTarget; i++) {
    const result = row("purchase", i, i % 3 !== 1, i % 3 === 0);
    report.purchases.push(result);
    await run(result);
  }
}

export function summary(report) {
  return { sessionsPassed: report.read.filter((result) => !failed(result)).length,
    purchasesPassed: report.purchases.filter((result) => !failed(result)).length,
    interruptionsPassed: recovered.has(report.interruption?.verdict) ? 1 : 0,
    timings: timings(report.read) };
}

async function main() {
  const local = process.argv[2];
  assert.ok(process.argv.length <= 3 && [undefined, "--local", "--local-quick"].includes(local),
    "usage: npm run gate -- [--local|--local-quick]");
  const report = { mode: local ? local.slice(2) : "hosted", read: [], purchases: [], interruption: null,
    ...gateTargets(process.env, local), before: null, afterRead: null, after: null, errors: [] };
  const total = report.readTarget;
  const spend = report.purchaseTarget > 0 || report.interruptionTarget > 0;
  const servers = [];
  let browser;
  let base;
  let scratch;
  try {
    if (local || report.interruptionTarget) scratch = fs.mkdtempSync(path.join(tmpdir(), "proofdesk-gate-"));
    const fixture = local ? await localFixture(servers, scratch) : null;
    base = fixture?.base ?? new URL(process.env.HOSTED_URL ?? "https://proofdesk.gudman.xyz");
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
    assert.ok((base.protocol === "https:" || (!spend && loopback && base.protocol === "http:")) &&
      !base.username && !base.password && base.pathname === "/" && !base.search && !base.hash,
    "HOSTED_URL must be an HTTPS site root or a loopback HTTP site root for a read-only run");
    report.origin = base.origin;
    const config = await json(base, "/api/config");
    const ckbRpc = config.ckbRpc ? new URL(config.ckbRpc).href : undefined;
    report.before = await inventory(base);
    browser = await chromium.launch({ executablePath: findChrome(), headless: true });
    for (let i = 1; i <= total; i++) {
      const result = row("read", i, i > total / 2, i >= (total === 4 ? 4 : 15));
      report.read.push(result);
      await runSession(browser, base, result, ckbRpc, fixture);
      console.log(`${failed(result) ? "FAIL" : "PASS"} read ${i}/${total} ${result.viewport}${result.throttled ? " throttled" : ""}`);
    }
    report.afterRead = await inventory(base);
    assert.deepEqual(report.afterRead, report.before, "pool or stock offer counts changed during the read stage");
    await runSpendStage(report, config, (result) => runSession(browser, base, result, ckbRpc, undefined,
      result.kind === "interrupted" ? path.join(scratch, "profile") : undefined));
  } catch (error) {
    report.errors.push(clean(error.message));
  } finally {
    if (report.before) {
      try {
        report.after = await inventory(base);
      } catch (error) {
        report.errors.push(clean(error.message));
      }
    }
    await browser?.close();
    for (const server of servers.reverse()) {
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
    }
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
    report.summary = summary(report);
    const prefix = process.env.GATE_REPORT ?? "gate-report";
    const table = reportText(report);
    fs.writeFileSync(`${prefix}.json`, JSON.stringify(report, null, 2) + "\n");
    fs.writeFileSync(`${prefix}.txt`, table);
    console.log(table.trimEnd());
    if (report.errors.length || [...report.read, ...report.purchases, report.interruption].filter(Boolean).some(failed)) {
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`FAIL ${clean(error.message)}`);
    process.exitCode = 1;
  });
}
