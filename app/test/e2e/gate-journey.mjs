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
// failed and then succeeded. In a closed-channel row, the same rule covers two more pages, each
// judged only by its own readiness record: the old profile's page reloaded onto another stock
// offer (its lines from the reload to the end of that check, a page that never presses Pay), and
// the new browser context (its own lines before its Pay, kept in result.secondPage until here and
// then appended after the row's own lines, from result.consoleSecondFrom). Everything else still
// fails the session. Runs before setAsideNotFoundLogs(), whose reopen index it keeps in step.
export function setAsideReadinessLogs(result) {
  const pre = Boolean(result.readinessRetried) && result.consoleBeforePay != null;
  const from = result.consoleBeforeReopen;
  const to = result.consoleReopenReady;
  const reopen = result.kind === "interrupted" && result.reopenReadinessRetried === true &&
    Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to >= from;
  const other = result.otherOfferConsole;
  const otherPage = result.kind === "interrupted" && other?.readinessRetried === true &&
    Number.isInteger(other.from) && Number.isInteger(other.to) && other.from >= 0 && other.to >= other.from;
  const second = result.secondPage;
  delete result.secondPage;
  if (second) {
    setAsideReadinessLogs(second);
    if (second.readinessLogs?.length) result.secondReadinessLogs = second.readinessLogs;
  }
  if (pre || reopen || otherPage) {
    const kept = [];
    const before = [];
    const reopened = [];
    const others = [];
    let shift = 0;
    result.consoleErrors.forEach((line, i) => {
      const inPre = pre && i < result.consoleBeforePay;
      const inReopen = reopen && i >= from && i < to;
      const inOther = otherPage && i >= other.from && i < other.to;
      if (!fiberRouteLog.test(line) || !(inPre || inReopen || inOther)) return kept.push(line);
      (inPre ? before : inReopen ? reopened : others).push(line);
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
    if (otherPage) result.otherOfferReadinessLogs = others;
    if (Number.isInteger(from)) result.consoleBeforeReopen = from - shift;
    result.consoleErrors = kept;
  }
  delete result.otherOfferConsole;
  if (second) {
    result.consoleSecondFrom = result.consoleErrors.length;
    result.consoleErrors.push(...second.consoleErrors);
  }
}

// How long the closed-channel browser's page, reloaded onto another offer, is watched for Fiber
// route-build lines. Its channel is dead, so the page runs no readiness dry runs at all.
export const OTHER_OFFER_QUIET_MS = 15000;

const fiberNotFoundLog = /^(?:%cERROR%c crates\/fiber-lib\/src\/(?:fiber|rpc)\/payment\.rs:\d+%c |ErrorObject \{ )/;
// Matches the strict not-found text that app/web/js/node.js `isNotFound` recognises.
const isStrictNotFound = (line) => /payment session not found/i.test(line);

// Set aside Fiber "Payment session not found" console errors logged after reopen in an
// interrupted row when they name that row's own 64-hex payment hash. Lines from a closed-channel
// row's new browser context (from result.consoleSecondFrom) are never set aside here.
export function setAsideNotFoundLogs(result) {
  const end = Number.isInteger(result.consoleSecondFrom) ? result.consoleSecondFrom : result.consoleErrors.length;
  delete result.consoleSecondFrom;
  if (result.kind !== "interrupted") return;
  if (!Number.isInteger(result.consoleBeforeReopen) || result.consoleBeforeReopen < 0) return;
  if (typeof result.paymentHash !== "string" || !/^(?:0x)?[0-9a-f]{64}$/i.test(result.paymentHash)) return;
  const bareHash = result.paymentHash.replace(/^0x/i, "");
  const hasOwnHash = new RegExp(`(?:^|[^0-9a-f])(?:0x)?${bareHash}(?![0-9a-f])`, "i");
  const matches = (line) => fiberNotFoundLog.test(line) && isStrictNotFound(line) && hasOwnHash.test(line);
  const before = result.consoleErrors.slice(0, result.consoleBeforeReopen);
  const after = result.consoleErrors.slice(result.consoleBeforeReopen, Math.max(end, result.consoleBeforeReopen));
  const fresh = result.consoleErrors.slice(Math.max(end, result.consoleBeforeReopen));
  result.notFoundLogs = after.filter(matches);
  result.consoleErrors = [...before, ...after.filter((line) => !matches(line)), ...fresh];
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
// payment stuck in the browser was set aside on a press after the payee confirmed it unpaid and
// the hub either showed nothing in flight on the channel (a fresh offer was then bought over the
// same channel) or showed it closed holding only that payment, pending (the server withdrew the
// old offer, since the hub's on-chain commitment holds the payment locked to its hash, and a
// different offer of the same challenge was then bought in a new browser context).
const released = "stuck payment released after hub confirmation";
const closedReleased = "stuck payment set aside after the hub closed the channel";
const recovered = new Set(["settled and opened", "resent once and opened", "failed and released", released, closedReleased]);
const paidBy = { "settled and opened": 1, "resent once and opened": 1, "failed and released": 0, "released without Fiber failure": 0, "unpaid and buyable": 0, [released]: 1, [closedReleased]: 1 };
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
    assert.ok(["idle", "closed"].includes(r.exitShown.verdict?.hub) && r.exitShown.verdict?.payee === "unpaid",
      "the start-over appeared without both the hub and the payee confirming");
    assert.ok(Number.isFinite(r.exitShown.at) && Number.isFinite(r.exitShown.readyAt) && r.exitShown.at - r.exitShown.readyAt >= exitRuleMs,
      "the start-over appeared before the channel was ready for 120 s");
    // The page itself logged the answers: the last ones before the control appeared are at
    // least two of the shown kind in a row.
    const answers = Array.isArray(r.exitShown.hubAnswers) ? r.exitShown.hubAnswers.filter(({ at }) => at <= r.exitShown.at) : [];
    let run = 0;
    for (let i = answers.length - 1; i >= 0 && answers[i].status === r.exitShown.verdict.hub; i--) run++;
    assert.ok(run >= 2, `the start-over appeared without two ${r.exitShown.verdict.hub} hub answers logged in a row before it`);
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
    const closedKind = r.exitShown.verdict.hub === "closed" || r.pressAnswers?.hub === "closed" ||
      r.reason === "channel_closed" || r.reason === "channel_closed_empty";
    if (closedKind) {
      assert.equal(r.exitShown.verdict.hub, "closed", "the closed-channel set-aside was not shown on a closed hub answer");
      assert.equal(r.presses.at(-1)?.outcome, "ready", "the closed-channel press did not log two fresh closed hub answers and an unpaid payee answer");
      assert.ok(r.pressAnswers?.hub === "closed" && r.pressAnswers?.payee === "unpaid",
        "the closed-channel press did not log two fresh closed hub answers and an unpaid payee answer");
      assert.equal(r.state, "abandoned", "the closed-channel press did not mark the purchase abandoned");
      assert.equal(r.reason, "channel_closed", r.reason === "channel_closed_empty"
        ? "the hub's list showed no pending payment on the closed channel, so the offer was not withdrawn; this row expects the observed case"
        : "the abandoned channel-closed record did not keep reason channel_closed");
      assert.equal(r.deadFlag, "1", "the closed-channel press did not set the dead-channel flag");
      assert.equal(r.deadVisible, true, "the dead-channel message was not visible after the closed-channel press");
      assert.match(r.deadMessage ?? "", /hub closed your payment channel/i, "the dead-channel message was not shown after the closed-channel press");
      assert.match(r.deadMessage, /The payee has not received your payment\. This offer has been withdrawn so nobody can pay it again by mistake\./,
        "the set-aside message did not say the payee has not received the payment and the offer was withdrawn");
      assert.doesNotMatch(r.deadMessage, /still available|nothing was paid|did not go through|returns on chain/i, "the set-aside message overclaims");
      assert.ok(r.challenge && r.copyLink === `/app#/c/${r.challenge}`, "the set-aside message does not link the challenge page");
      assert.equal(r.offerLinked, false, "the set-aside message still links the withdrawn offer");
      assert.equal(r.payOffered, false, "Pay was offered on the closed-channel offer");
      const other = r.otherOffer;
      assert.ok(other && !other.error, `another offer in the closed-channel browser could not be checked${other?.error ? `: ${other.error}` : ""}`);
      if (!other.skipped) {
        assert.equal(other.payDisabled, true, "Pay was not disabled on another offer in the closed-channel browser");
        assert.match(other.message ?? "", /payment channel was closed by the Proofdesk hub/i,
          "the dead-channel message was not shown on another offer in the closed-channel browser");
        assert.doesNotMatch(other.message, /your payment did not|did not go through|nothing was paid/i,
          "another offer's dead-channel message speaks of a payment it never had");
        assert.ok(Number.isInteger(other.routeLines) && other.quietMs >= OTHER_OFFER_QUIET_MS,
          "the closed-channel browser's page reloaded onto another offer was not watched for Fiber route-build lines");
        assert.equal(other.routeLines, 0, `the closed-channel browser's page reloaded onto another offer logged ${other.routeLines} Fiber ` +
          `route-build line(s) within ${other.quietMs / 1000} s of the reload: it is still probing its dead channel`);
      }
      assert.ok(!r.freshOffer, "the closed-channel press navigated to a fresh offer instead of staying on the offer");
      assert.equal(r.serverUnpaid, true, "the server does not report the old offer unpaid");
      assert.equal(r.handoffsAfterExit, 0, "a channel was claimed by the closed-channel page after the press");
      // The server withdrew the old offer: its own GET refuses it, and the challenge's stock lost
      // exactly one open offer with none paid.
      const before = r.stockBefore;
      const w = r.withdrawn;
      assert.ok(before && Number.isInteger(before.open) && Number.isInteger(before.paid), "the challenge's stock was not read before the row");
      assert.ok(w && !w.error, `the withdrawn offer could not be checked${w?.error ? `: ${w.error}` : ""}`);
      assert.equal(w.offerStatus, 410, "the old offer was not withdrawn: its GET did not answer 410");
      assert.ok(w.stock?.open === before.open - 1 && w.stock?.paid === before.paid,
        "the withdrawal did not drop the challenge's open offers by exactly one with none paid");
      const second = r.second;
      assert.ok(second?.bought, `a different offer could not be bought in a fresh browser${second?.error ? `: ${second.error}` : ""}`);
      assert.ok(second.sends === 1 && second.records === 1 && second.state === "settled" && second.reportOpened === true,
        "the fresh browser did not make exactly one settled payment and open its report");
      assert.ok(second.challengeId === r.challenge && typeof second.offerId === "string" && second.offerId !== r.offerId && second.sameOffer === false,
        "the fresh browser was not served a different offer of the same challenge");
      assert.ok(/^[\da-f]{64}$/.test(second.paymentHash ?? "") && second.paymentHash !== r.oldHash,
        "the fresh browser paid the withdrawn offer's payment hash");
      assert.equal(second.claims, 1, "the fresh browser did not claim exactly one pool channel");
      assertOldInvoiceUnpaid(second);
      assert.equal(second.oldInvoiceAfter, "unpaid", "the old invoice was not unpaid after the second purchase");
      assert.equal(second.oldOfferStatusAfter, 410, "the old offer was served again after the second purchase");
      assert.ok(second.stockAfter?.open === before.open - 2 && second.stockAfter?.paid === before.paid + 1,
        "after the second purchase the challenge's stock did not show one withdrawn and one paid offer");
      // Read again after the new purchase: the old record stays set aside and was never sent
      // again from the old page.
      const after = r.after;
      assert.ok(after && !after.error, `the closed-channel page could not be read after the new purchase${after?.error ? `: ${after.error}` : ""}`);
      assert.ok(after.state === "abandoned" && after.reason === "channel_closed" && after.paymentHash === r.oldHash &&
        after.deadFlag === "1", "the old record or the dead-channel flag changed after the new purchase");
      assert.ok(after.sends === 0 && after.resent === 0 && after.resends === 0,
        "the old page sent a payment after the new purchase");
      return closedReleased;
    }
    assert.equal(r.deadFlag ?? null, null, "the idle start-over set the dead-channel flag");
    assert.equal(r.reason ?? null, null, "the idle start-over record has a reason");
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
        // A page whose readiness stopped on the hub's "closed" answer logged only failed dry runs.
        readinessRetried: state?.hubClosed === true || Object.values(window.__pdTimings?.channelReadiness?.dryRuns ?? {})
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
    presses + oldInvoice + offerHoldLine(log.offerHold);
}

// The old-offer observation for the recovery log (never part of a verdict).
export function offerHoldLine(hold) {
  if (!hold) return "";
  return hold.goneAtMs != null
    ? `; old offer GET 410 (${hold.kind}) ${round(hold.goneAtMs / 1000)} s after the tab closed (observation)`
    : `; old offer GET not 410 within 60 s of the tab closing, last ${hold.last} after ${hold.checks} checks (observation, unproven hold)`;
}

async function json(base, pathname) {
  const res = await fetch(new URL(pathname, base), { redirect: "error", signal: AbortSignal.timeout(15000) });
  assert.ok(res.ok, `${pathname} returned HTTP ${res.status}`);
  return res.json();
}

// The HTTP status of one GET, for an answer that is not 2xx (a withdrawn offer answers 410).
async function httpStatus(base, pathname) {
  const res = await fetch(new URL(pathname, base), { redirect: "error", signal: AbortSignal.timeout(15000) });
  await res.body?.cancel();
  return res.status;
}

// A logged observation, never a verdict: after the paying tab is closed, how soon the old offer's
// own GET answers 410, and whether it said "held" (a payment to it in flight on the hub) or
// "withdrawn". The hold rests on the hub listing that payment as pending, which no live run has
// shown yet, so this only records what happened. Polls every `everyMs` for at most `budgetMs`;
// never throws.
export async function watchOldOffer(base, offerId, { read = offerAnswer, budgetMs = 60000, everyMs = 2000, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const start = now();
  let checks = 0;
  while (true) {
    let answer;
    try {
      answer = await read(base, `/api/offers/${encodeURIComponent(offerId)}`);
    } catch (error) {
      answer = { status: `error ${clean(error.message.split("\n")[0])}`, error: "" };
    }
    const at = now() - start;
    checks++;
    if (answer.status === 410) {
      const kind = /in flight/.test(answer.error) ? "held" : /withdrawn/.test(answer.error) ? "withdrawn" : "other";
      return { goneAtMs: at, kind, checks, last: 410 };
    }
    if (at + everyMs > budgetMs) return { goneAtMs: null, kind: null, checks, last: answer.status };
    await sleep(everyMs);
  }
}

// One GET's status and error text.
async function offerAnswer(base, pathname) {
  const res = await fetch(new URL(pathname, base), { redirect: "error", signal: AbortSignal.timeout(15000) });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, error: typeof body?.error === "string" ? body.error : "" };
}

// The stock challenge the catalogue features (the first with an open offer, as the app picks it).
function featuredStock(inv) {
  return stockIds.map((id) => inv?.offers?.find((row) => row.id === id)).find((row) => row?.open > 0) ?? null;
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

async function pollOldInvoice(base, offerId, buyerChannel, page, paymentHash, reopenedAt) {
  // Poll the old invoice at the payee on a fixed 5 s schedule for 45 s and record what the
  // node, channel and hub show at the end.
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
  const endSample = await sampleInterruption(page, paymentHash, reopenedAt, offerId);
  const endHub = buyerChannel
    ? await json(base, `/api/offers/${encodeURIComponent(offerId)}/hub-status?channel=${encodeURIComponent(buyerChannel)}&fresh=1`)
      .then((body) => body?.status ?? "unknown", (error) => `unread: ${clean(error.message)}`)
    : "no channel";
  return { poll, log: { checks: poll.checks, spanMs: poll.spanMs,
    payment: endSample.payment?.status ?? endSample.payment?.error ?? "unread",
    offeredTlc: Array.isArray(endSample.channels) ? endSample.channels.map((c) => c.offered).join(",") || "none"
      : typeof endSample.channels === "string" ? endSample.channels : "unread",
    hub: endHub } };
}

async function pressPay(page, result) {
  await setUpChannel(page);
  const action = await payEnabled(page);
  result.readinessRetried = await page.evaluate(() => Object.values(window.__pdTimings?.channelReadiness?.dryRuns ?? {})
    .some(({ first, success }) => Boolean(first?.error) && success != null && success.at > first.at));
  result.consoleBeforePay = result.consoleErrors.length;
  await action.click();
}

// Fresh hub answers a start-over or set-aside press logged, grouped by press. A press only
// counts with at least two answers and all of the same quiet kind (idle or closed); any
// other or mixed answer is never a quiet kind. Exported for unit tests.
export function summarisePress(freshAnswers, press) {
  const own = freshAnswers.filter((a) => a.press === press);
  const hubs = own.filter((a) => a.kind === "hub").map((a) => a.status);
  const payees = own.filter((a) => a.kind === "payee").map((a) => a.status);
  const same = (kind) => hubs.length >= 2 && hubs.every((h) => h === kind);
  const hub = same("idle") ? "idle" : same("closed") ? "closed"
    : hubs.find((h) => h !== "idle" && h !== "closed") ?? (hubs.length >= 2 ? "mixed" : null);
  return { hub, payee: payees.find((p) => p !== "unpaid") ?? payees[0] ?? null, hubs, payees };
}

// The closed-channel row after its press. The old offer must be withdrawn (its GET answers 410
// and the challenge's stock shows one fewer open offer), then the old invoice is polled unpaid
// for 45 s. The same browser profile is reloaded onto another stock offer, which must keep Pay
// disabled with the dead-channel message (skipped with a note when that challenge has no open
// offer). A new browser context with fresh storage then opens the challenge page and buys the
// offer it is served, which must be a different one; the old invoice, the old offer and the stock
// are read again after it. Finally the old page's record and its send counts are read again.
// Browser and network steps are injected (io) so a unit test can run the whole block without
// either.
export async function closedChannelRow(s, io) {
  const { resumed, base, result, offerId, paymentHash, buyerChannel, reopenedAt, log, handoffsAtPress } = s;
  const challenge = result.challenge;
  const offerPath = `/api/offers/${encodeURIComponent(offerId)}`;
  const stockOf = async () => (await io.inventory(base)).offers.find(({ id }) => id === challenge) ?? null;
  const serverUnpaid = (await io.json(base, `${offerPath}/invoice-status?fresh=1`)).status === "unpaid";
  try {
    result.recovery.withdrawn = { offerStatus: await io.status(base, offerPath), stock: await stockOf() };
  } catch (error) {
    result.recovery.withdrawn = { error: clean(error.message.split("\n")[0]) };
  }
  const polled = await io.pollOldInvoice(base, offerId, buyerChannel, resumed, paymentHash, reopenedAt);
  log.oldInvoice = polled.log;
  const second = { bought: false, error: null, offerId: null, challengeId: null, records: null, paymentHash: null, state: null,
    sends: null, claims: 0, reportOpened: false, sameOffer: false, oldInvoicePoll: polled.poll,
    oldInvoiceAfter: null, oldOfferStatusAfter: null, stockAfter: null };
  const other = stockIds.find((id) => id !== result.challenge);
  try {
    const open = (await io.inventory(base)).offers.find(({ id }) => id === other)?.open ?? 0;
    if (open < 1) {
      result.recovery.otherOffer = { skipped: `${other} has no open offer, so Pay on another offer was not checked` };
    } else {
      // A full reload, so the dead-channel flag must survive a fresh page and that page's
      // readiness record is its own.
      const from = result.consoleErrors.length;
      await io.navigate(resumed, new URL(`/app#/c/${other}`, base).href);
      await resumed.reload({ waitUntil: "domcontentloaded" });
      await resumed.getByRole("heading", { name: "Review and pay", exact: true }).waitFor();
      const otherPay = resumed.getByRole("button", { name: payName });
      await otherPay.waitFor();
      result.recovery.otherOffer = { payDisabled: await otherPay.isDisabled(),
        message: await resumed.locator("#payment-progress").textContent() };
      result.otherOfferConsole = { from, to: result.consoleErrors.length,
        readinessRetried: await resumed.evaluate(() => Object.values(window.__pdTimings?.channelReadiness?.dryRuns ?? {})
          .some(({ first, success }) => Boolean(first?.error) && success != null && success.at > first.at)) };
      // Every Fiber route-build line the page logs from its reload to the end of the watch counts.
      await io.wait(resumed, OTHER_OFFER_QUIET_MS);
      result.recovery.otherOffer.quietMs = OTHER_OFFER_QUIET_MS;
      result.recovery.otherOffer.routeLines = result.consoleErrors.slice(from).filter((line) => fiberRouteLog.test(line)).length;
    }
  } catch (error) {
    result.recovery.otherOffer = { error: clean(error.message.split("\n")[0]) };
  }
  const handoffsBeforeSecond = result.handoffRequests;
  result.recovery.handoffsAfterExit = handoffsAtPress == null ? 0 : handoffsBeforeSecond - handoffsAtPress;
  // The new context's own log: its console lines are judged on their own (readiness lines before
  // its Pay set aside under the same rule as any purchase) and are never matched against the old
  // page's not-found rule.
  const view = result.secondPage = { kind: "purchase", throttled: result.throttled, handoffRequests: 0, consoleErrors: [],
    errors: result.errors, failedRequests: result.failedRequests, blockedRequests: result.blockedRequests };
  let fresh = null;
  try {
    fresh = await io.openFresh(view);
    // The challenge page, as the set-aside message tells the buyer; fresh storage excludes nothing,
    // so only the server keeps the withdrawn offer from being served.
    await io.navigate(fresh.page, new URL(`/app#/c/${challenge}`, base).href);
    await fresh.page.getByRole("heading", { name: "Review and pay", exact: true }).waitFor();
    await io.pressPay(fresh.page, view);
    await io.verifyOpened(fresh.page);
    // The offer this context actually bought: its one purchase record.
    Object.assign(second, await fresh.page.evaluate(() => {
      const recs = window.proofdesk.purchases.all(localStorage);
      const rec = recs.length === 1 ? recs[0] : null;
      return { records: recs.length, offerId: rec?.offer_id ?? null, challengeId: rec?.challenge_id ?? null,
        paymentHash: rec?.payment_hash ?? null, state: rec?.state ?? null,
        sends: performance.getEntriesByName("proofdesk-sendingPayment").length };
    }));
    second.bought = true;
    second.reportOpened = true;
    second.sameOffer = second.offerId === offerId;
  } catch (error) {
    second.error = clean(error.message.split("\n")[0]);
  } finally {
    second.claims = view.handoffRequests;
    result.handoffRequests += view.handoffRequests;
    await fresh?.close().catch(() => {});
  }
  // After the second purchase: the old invoice is still unpaid, the old offer still withdrawn, and
  // the stock shows it.
  try {
    second.oldInvoiceAfter = (await io.json(base, `${offerPath}/invoice-status?fresh=1`)).status ?? "unknown";
    second.oldOfferStatusAfter = await io.status(base, offerPath);
    second.stockAfter = await stockOf();
  } catch (error) {
    second.error ??= `after the second purchase: ${clean(error.message.split("\n")[0])}`;
  }
  result.second = second;
  // The old page after the new purchase: the record is still set aside and its hash was never
  // sent again from this page (counts since its last load).
  try {
    result.recovery.after = await resumed.evaluate((id) => {
      const rec = window.proofdesk.purchases.get(localStorage, id);
      return { state: rec?.state ?? null, reason: rec?.reason ?? null, paymentHash: rec?.payment_hash ?? null,
        resends: rec?.resends ?? 0, deadFlag: localStorage.getItem("proofdesk.channel-closed"),
        sends: performance.getEntriesByName("proofdesk-sendingPayment").length,
        resent: performance.getEntriesByName("proofdesk-resendingPayment").length };
    }, offerId);
  } catch (error) {
    result.recovery.after = { error: clean(error.message.split("\n")[0]) };
  }
  return { serverUnpaid, second };
}

async function interrupted(page, open, close, result, base, openFresh) {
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
  const offerHold = watchOldOffer(base, offerId);
  assert.ok(interruption.successMs === null && ["intent", "sent"].includes(interruption.state),
    "payment reached a terminal state before the context could close");
  assert.ok(interruption.funded && interruption.sends === 1 && paymentHash, "missing funded payment intent");

  const handoffsBeforeRetry = result.handoffRequests;
  result.paymentHash = paymentHash;
  result.consoleBeforeReopen = result.consoleErrors.length;
  const resumed = await open();
  await resumed.addInitScript(() => {
    window.__gatePaymentMessages = [];
    // Every hub check answer the page receives, on the page clock, recorded before the app reads it.
    window.__gateHubAnswers = [];
    const pageFetch = window.fetch;
    window.fetch = async function (...args) {
      const url = String(args[0] instanceof Request ? args[0].url : args[0]);
      const hub = /\/api\/offers\/[^/]+\/hub-status\?/.test(url);
      let res;
      try {
        res = await pageFetch.apply(this, args);
      } catch (error) {
        if (hub) window.__gateHubAnswers.push({ at: performance.now(), status: null });
        throw error;
      }
      if (hub) {
        const status = res.ok ? await res.clone().json().then((body) => body?.status ?? null, () => null) : null;
        window.__gateHubAnswers.push({ at: performance.now(), status });
      }
      return res;
    };
    const seen = new Set();
    new MutationObserver(() => {
      // When the start-over first appears: page time, channel-ready time, the answers it rests on
      // and every hub answer received before it.
      const exit = [...document.querySelectorAll("main .pay button")].find((b) => !b.hidden &&
        (b.textContent === "Start over with a fresh offer" || b.textContent === "Set this payment aside"));
      if (exit && !window.__gateExitShown) {
        const verdict = window.proofdesk?.state?.exitVerdict?.get(location.hash.split("/").at(-1));
        window.__gateExitShown = { at: performance.now(), readyAt: window.__pdTimings?.channelReady ?? null,
          verdict: verdict ? { verdict: verdict.verdict, hub: verdict.hub, payee: verdict.payee } : null,
          hubAnswers: window.__gateHubAnswers.slice() };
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
      if (text !== "Start over with a fresh offer" && text !== "Set this payment aside") return;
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
  const exit = resumed.getByRole("button", { name: /^(Start over with a fresh offer|Set this payment aside)$/ });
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
  const summarise = (press) => summarisePress(freshAnswers, press);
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
          return { hash: location.hash, state: rec?.state ?? null, before, reason: rec?.reason ?? null,
            deadFlag: localStorage.getItem("proofdesk.channel-closed") };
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
      const dead = document.querySelector("main .pay .verdict.fail");
      const payButton = [...document.querySelectorAll("main .pay button")].find((b) => /^Pay /.test(b.textContent));
      return {
        messages: window.__gatePaymentMessages,
        state: rec?.state ?? null, samePayment: rec?.payment_hash === expectedHash,
        recordResends: rec?.resends ?? 0, reason: rec?.reason ?? null,
        exitShown: window.__gateExitShown ?? null,
        sends: performance.getEntriesByName("proofdesk-sendingPayment").length,
        resends: performance.getEntriesByName("proofdesk-resendingPayment").length,
        deadFlag: localStorage.getItem("proofdesk.channel-closed"),
        deadMessage: dead?.textContent ?? null,
        copyLink: (() => {
          const text = document.querySelector("main .pay .wrap-value")?.textContent ?? "";
          return text.startsWith(location.origin) ? text.slice(location.origin.length) : text || null;
        })(),
        offerLinked: [...document.querySelectorAll("main .pay a, main .pay .wrap-value")]
          .some((e) => (e.getAttribute("href") ?? e.textContent).includes(id) || /#\/o\//.test(e.getAttribute("href") ?? e.textContent)),
        deadVisible: Boolean(dead && dead.getBoundingClientRect().width > 0 && dead.getBoundingClientRect().height > 0),
        payOffered: Boolean(payButton && !payButton.disabled),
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
  log.offerHold = await offerHold;
  let freshOffer = false;
  let serverUnpaid = null;
  let fresh = null;
  let second = null;
  const closedRow = presses.length > 0 && result.recovery.state === "abandoned" &&
    (result.recovery.reason === "channel_closed" || result.recovery.reason === "channel_closed_empty");
  if (presses.length && !closedRow) {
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
        // The old invoice stays unpaid while the fresh offer's report is open.
        const polled = await pollOldInvoice(base, offerId, buyerChannel, resumed, paymentHash, reopenedAt);
        fresh.oldInvoicePoll = polled.poll;
        log.oldInvoice = polled.log;
      }
    }
    serverUnpaid = (await json(base, `/api/offers/${encodeURIComponent(offerId)}/invoice-status?fresh=1`)).status === "unpaid";
  } else if (closedRow) {
    ({ serverUnpaid, second } = await closedChannelRow(
      { resumed, base, result, offerId, paymentHash, buyerChannel, reopenedAt, log, handoffsAtPress },
      { json, status: httpStatus, pollOldInvoice, inventory, navigate, pressPay, verifyOpened, openFresh, wait: (page, ms) => page.waitForTimeout(ms) }));
  } else if (!(await opened.isVisible()) && buyerChannel) {
    // Whether the hub saw anything of a payment still stuck at the end, for the report.
    result.hubAtEnd = await json(base, `/api/offers/${encodeURIComponent(offerId)}/hub-status?channel=${encodeURIComponent(buyerChannel)}&fresh=1`)
      .then((body) => body.status, (error) => `unread: ${clean(error.message)}`);
  }
  // Claims after the start-over press, and the fresh purchase when there was one, are counted here.
  if (result.recovery.handoffsAfterExit == null) {
    result.recovery.handoffsAfterExit = handoffsAtPress == null ? 0 : result.handoffRequests - handoffsAtPress;
  }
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
    buyable, notFound, freshOffer, serverUnpaid, fresh, second, offerId, oldHash: paymentHash, last: log.samples.at(-1),
    challenge: result.challenge, stockBefore: result.before?.offers.find(({ id }) => id === result.challenge) ?? null });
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
  // A second browser context with fresh storage, for the closed-channel row's new purchase. Its
  // page reports into its own log (view).
  const openFresh = async (view) => {
    const fresh = await browser.newContext(contextOptions(result));
    try {
      return { page: await setupPage(fresh, base, view, ckbRpc, fixture), close: () => fresh.close() };
    } catch (error) {
      await fresh.close().catch(() => {});
      throw error;
    }
  };
  try {
    if (result.kind !== "read") {
      result.before = await inventory(base);
      if (result.kind === "interrupted") {
        assert.ok(result.before.poolAvailable >= 2 && featuredStock(result.before)?.open >= 2,
          "purchase inventory exhausted: an interrupted run needs two ready channels and two open offers on the challenge it interrupts");
      } else {
        assert.ok(result.before.poolAvailable > 0 && result.before.offersOpen >= 1, "purchase inventory exhausted");
      }
    }
    const page = await open();
    if (result.kind === "read") await readJourney(page, base, result);
    else {
      await openOffer(page, base, result);
      if (result.kind === "interrupted") assert.equal(result.challenge, featuredStock(result.before).id, "the catalogue featured another challenge than the pre-check read");
      if (result.kind === "interrupted") result.verdict = await interrupted(page, open, close, result, base, openFresh);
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
        // The idle start-over pays the fresh offer over the old buyer channel, so the row
        // claims one pool channel. The closed-channel path buys a different offer in a fresh
        // browser context, which claims a second pool channel; its old offer is withdrawn, so
        // one more offer stops being open than was paid.
        const claims = result.before.poolAvailable - result.after.poolAvailable;
        const expectedClaims = result.kind === "interrupted" && result.verdict === closedReleased ? 2 : 1;
        assert.equal(claims, expectedClaims, expectedClaims === 2
          ? `expected exactly two pool claims, one per browser, for the closed-channel row (saw ${claims})`
          : `expected exactly one pool claim (saw ${claims})`);
        const paid = result.after.offersPaid - result.before.offersPaid;
        const open = result.before.offersOpen - result.after.offersOpen;
        const withdrawn = result.verdict === closedReleased ? 1 : 0;
        if (result.kind === "interrupted") {
          assert.ok(paid >= 0 && paid <= 1 && open === paid + withdrawn, "unexpected stock inventory delta during interruption");
        }
        const expected = result.verdict ? paidBy[result.verdict] : 1;
        if ((result.verdict || !failed(result)) && expected != null) {
          assert.equal(paid, expected, "stock paid-count delta");
          assert.equal(open, expected + withdrawn, "stock open-count delta");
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
    if (result.otherOfferReadinessLogs) result.otherOfferReadinessLogs = result.otherOfferReadinessLogs.map(clean);
    if (result.secondReadinessLogs) result.secondReadinessLogs = result.secondReadinessLogs.map(clean);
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
    if (result.otherOfferReadinessLogs?.length) {
      lines.push(`  ${label}: ${result.otherOfferReadinessLogs.length} Fiber log line(s) from the closed-channel page's readiness dry runs retried while it showed another offer, not counted`);
    }
    if (result.secondReadinessLogs?.length) {
      lines.push(`  ${label}: ${result.secondReadinessLogs.length} Fiber log line(s) from the new browser's readiness dry runs retried before its Pay, not counted`);
    }
    if (result.recovery?.otherOffer?.skipped) lines.push(`  ${label}: note: ${result.recovery.otherOffer.skipped}`);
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
  // Each attempt uses one ready channel and one open stock offer. The interrupted row also
  // needs a second channel in the fresh browser context and, when the hub closes the channel,
  // a second open offer on the same challenge, since the first one is withdrawn.
  const needed = attempts + (report.interruptionTarget ? 1 : 0);
  assert.ok(report.afterRead.poolAvailable >= needed && report.afterRead.offersOpen >= needed &&
    (!report.interruptionTarget || featuredStock(report.afterRead)?.open >= 2),
    report.interruptionTarget
      ? "insufficient stock offers or channels for the interrupted row: it needs two ready channels and two open offers on the challenge it interrupts"
      : "insufficient stock offers or channels for the selected stage");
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
