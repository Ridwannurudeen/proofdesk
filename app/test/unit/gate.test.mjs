import test from "node:test";
import assert from "node:assert/strict";
import { gateTargets, inFlight, judgeRecovery, recoveryLeft, runSpendStage, setAsideNotFoundLogs, setAsideReadinessLogs, summary } from "../e2e/gate-journey.mjs";

const online = { researcherOnline: true };
const released = "stuck payment released after hub confirmation";

function gate(env) {
  const before = { poolAvailable: 3, offersOpen: 3 };
  return {
    ...gateTargets(env), before, afterRead: { ...before },
    read: Array.from({ length: 20 }, () => ({ errors: [] })),
    purchases: [], interruption: null,
  };
}

test("the gate defaults to read-only and refuses local spending or an invalid cap", async () => {
  const report = gate({});
  await runSpendStage(report, online, assert.fail);
  assert.equal(report.readTarget, 20);
  assert.equal(report.purchaseTarget + report.interruptionTarget, 0);
  assert.throws(() => gateTargets({ GATE_SPEND: "1" }, "--local"), /cannot spend/);
  assert.throws(() => gate({ GATE_SPEND: "1", GATE_PURCHASES: "7" }), /GATE_PURCHASES/);
  assert.throws(() => gate({ GATE_SPEND: "1", GATE_INTERRUPT: "true" }), /GATE_INTERRUPT/);
});

test("the release gate reserves all three purchases for ordinary completions", async () => {
  const report = gate({ GATE_SPEND: "1" });
  const visits = [];
  await runSpendStage(report, online, async ({ kind, viewport, throttled }) => {
    visits.push([kind, viewport, throttled]);
  });
  assert.deepEqual(visits, [
    ["purchase", "desktop", false],
    ["purchase", "phone", false],
    ["purchase", "phone", true],
  ]);
  assert.equal(summary(report).purchasesPassed, 3);
  assert.equal(report.interruption, null);
});

test("a recovered payment is an independent result, even if it settles", async () => {
  const report = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  await runSpendStage(report, online, async (result) => {
    assert.equal(result.kind, "interrupted");
    result.verdict = "settled and opened";
  });
  assert.equal(report.interruption.verdict, "settled and opened");
  assert.equal(report.purchaseTarget, 0);
  assert.equal(summary(report).purchasesPassed, 0);
  assert.equal(summary(report).interruptionsPassed, 1);
});

test("an unpaid recovery is reported as a failed session without adding a purchase", async () => {
  const report = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  await runSpendStage(report, online, async (result) => {
    result.verdict = "unpaid and buyable";
  });
  assert.match(report.interruption.errors.join(" "), /did not open a report/);
  assert.equal(summary(report).interruptionsPassed, 0);
  assert.equal(summary(report).purchasesPassed, 0);
});

test("a resent or Fiber-failed recovery passes; released without Fiber failure or still in flight fails", async () => {
  for (const [verdict, passed] of [["resent once and opened", 1], ["failed and released", 1], ["released without Fiber failure", 0], ["still in flight", 0]]) {
    const report = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
    await runSpendStage(report, online, async (result) => {
      result.verdict = verdict;
    });
    assert.equal(summary(report).interruptionsPassed, passed, verdict);
    assert.equal(report.interruption.errors.length, 1 - passed, verdict);
    if (verdict === "still in flight") assert.match(report.interruption.errors[0], /still in flight when the 300 s recovery budget ran out/);
    if (verdict === "released without Fiber failure") assert.match(report.interruption.errors[0], /without Fiber reporting Failed/);
  }
});

// What a reopened page showed, as interrupted() collects it.
const seen = (extra = {}) => ({ sends: 0, resends: 0, recordResends: 0, resendPressed: false, handoffRequests: 0, opened: false, samePayment: true,
  state: "sent", messages: ["Payment sent. Waiting for the payment to settle."], failVerdict: false, buyable: false, notFound: false, last: null, ...extra });
const sample = (status, offered) => ({ payment: { status, error: null }, channels: [{ state: "ChannelReady", enabled: true, local: "0x1", offered, received: "0x0" }] });
const oldInvoicePoll = (status = () => "unpaid") => ({ spanMs: 45000,
  checks: Array.from({ length: 10 }, (_, i) => ({ at: i * 5000, status: status(i) })) });
const freshBought = (extra = {}) => ({ bought: true, error: null, sends: 1, freshState: "settled", otherHash: true,
  oldState: "abandoned", channelReady: true, sameChannel: true, oldHash: "old-hash", freshHash: "fresh-hash",
  oldInvoicePoll: oldInvoicePoll(), ...extra });

test("the recovery budget runs from the reopened channel's ready time, not the reopen", () => {
  const reopenedAt = 1000000;
  assert.equal(recoveryLeft({ at: 5000, pageMs: 5000, channelReadyMs: null }, reopenedAt, reopenedAt + 5000), 295000);
  // Slow readiness at page 40 s does not consume the 120 s wait or the steps after it.
  const ready = { at: 150000, pageMs: 150000, channelReadyMs: 40000 };
  assert.equal(recoveryLeft(ready, reopenedAt, reopenedAt + 40000), 300000);
  assert.equal(recoveryLeft(ready, reopenedAt, reopenedAt + 150000), 190000);
  // The 120 s wait, the next 5 s sample, the press and 60 s to load the fresh offer still fit.
  assert.equal(recoveryLeft(ready, reopenedAt, reopenedAt + 40000 + 120000 + 5000 + 60000), 115000);
  assert.equal(recoveryLeft(ready, reopenedAt, reopenedAt + 40000 + 300000), 0);
  assert.equal(recoveryLeft(ready, reopenedAt, reopenedAt + 40000 + 310000), -10000);
  // A later sample whose page read failed keeps the latest channel-ready mark ever seen.
  assert.equal(recoveryLeft({ at: 160000, error: "page closed" }, reopenedAt, reopenedAt + 160000, 40000), 180000);
  assert.equal(recoveryLeft({ at: 160000, pageMs: 160000, channelReadyMs: null }, reopenedAt, reopenedAt + 160000, 40000), 180000);
  // A later ready mark moves the budget start forward, never back.
  assert.equal(recoveryLeft({ at: 150000, pageMs: 150000, channelReadyMs: 50000 }, reopenedAt, reopenedAt + 150000, 40000), 200000);
});

test("recovery passes when the report opens, after at most one pressed resend, or on a Fiber Failed verdict", () => {
  assert.equal(judgeRecovery(seen({ opened: true, state: "settled" })), "settled and opened");
  assert.equal(judgeRecovery(seen({ opened: true, state: "settled", resendPressed: true, resends: 1, recordResends: 1,
    messages: ["Your node has no record of this payment. Your node's channel shows no money moved and nothing in flight."] })), "resent once and opened");
  assert.equal(judgeRecovery(seen({ failVerdict: true, state: "failed", last: sample("Failed", "0x0") })), "failed and released");
  assert.equal(judgeRecovery(seen({ failVerdict: true, state: "failed", last: sample(null, "0x0") })), "released without Fiber failure");
  assert.equal(judgeRecovery(seen({ failVerdict: true, state: "failed", last: null })), "released without Fiber failure");
  assert.equal(judgeRecovery(seen({ buyable: true, state: null, notFound: true })), "unpaid and buyable");
});

test("recovery never accepts a second payment, an unpressed or repeated resend, or a new channel", () => {
  assert.throws(() => judgeRecovery(seen({ opened: true, state: "settled", sends: 1 })), /another payment/);
  assert.throws(() => judgeRecovery(seen({ opened: true, state: "settled", resends: 1 })), /more than once or without a press/);
  assert.throws(() => judgeRecovery(seen({ opened: true, state: "settled", resendPressed: true, resends: 2 })), /more than once or without a press/);
  assert.throws(() => judgeRecovery(seen({ opened: true, state: "settled", resendPressed: true, resends: 1, recordResends: 2 })), /purchase record/);
  assert.throws(() => judgeRecovery(seen({ opened: true, state: "settled", handoffRequests: 1 })), /another channel/);
  assert.throws(() => judgeRecovery(seen({ opened: true, state: "settled", samePayment: false })), /did not match/);
  assert.throws(() => judgeRecovery(seen({ opened: true, state: "settled", messages: ["no money moved"] })), /described as no money moved/);
  assert.throws(() => judgeRecovery(seen({ messages: [] })), /no explanation/);
});

test("only Created or Inflight with an offered TLC counts as still in flight; anything else unresolved fails", () => {
  assert.equal(judgeRecovery(seen({ last: sample("Inflight", "0x5f5e164") })), "still in flight");
  assert.equal(judgeRecovery(seen({ last: sample("Created", "0x5f5e164") })), "still in flight");
  for (const last of [sample("Inflight", "0x0"), sample("Created", "0x0"), sample(null, "0x5f5e164"), sample("Success", "0x5f5e164"), { error: "page closed" }, null]) {
    assert.equal(inFlight(last), false, JSON.stringify(last));
    assert.throws(() => judgeRecovery(seen({ last })), /did not recover/);
  }
  // Buyable only counts as unpaid when the node explicitly has no payment.
  assert.throws(() => judgeRecovery(seen({ buyable: true, state: null, notFound: false })), /did not recover/);
  // A failure verdict needs the record to say failed.
  assert.throws(() => judgeRecovery(seen({ failVerdict: true, state: "sent" })), /did not recover/);
});

test("failed reads block both spending stages before the first channel claim", async () => {
  for (const GATE_INTERRUPT of ["0", "1"]) {
    const report = gate({ GATE_SPEND: "1", GATE_INTERRUPT });
    report.read.at(-1).errors.push("tap target below 44 px");
    await assert.rejects(runSpendStage(report, online, assert.fail), /failed read/);
    assert.deepEqual(report.purchases, []);
    assert.equal(report.interruption, null);
  }
});

test("an interrupted run needs spend approval and still checks stock", async () => {
  assert.throws(() => gate({ GATE_INTERRUPT: "1" }), /GATE_SPEND/);
  const report = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  report.afterRead.poolAvailable = 0;
  await assert.rejects(runSpendStage(report, online, assert.fail), /insufficient stock/);
  const oneOffer = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  oneOffer.afterRead.offersOpen = 1;
  let ran = false;
  await assert.rejects(runSpendStage(oneOffer, online, async () => { ran = true; }), /insufficient stock/);
  assert.equal(ran, false, "the run callback was called with only one open stock offer");
  const twoOffers = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  twoOffers.afterRead.offersOpen = 2;
  await runSpendStage(twoOffers, online, async (result) => {
    result.verdict = released;
  });
  assert.equal(twoOffers.interruption.verdict, released);
  assert.equal(summary(twoOffers).interruptionsPassed, 1);
});

// Console lines of one failed readiness dry run, as the live gate recorded them.
const routeLogs = [
  "%cERROR%c crates/fiber-lib/src/fiber/payment.rs:1661%c build_payment_routes failed to build route: Insufficient balance: max outbound liquidity 0 is insufficient, required amount: 100000000 color: white",
  "%cERROR%c crates/fiber-lib/src/fiber/payment.rs:1176%c Failed to send payment: SendPaymentError(\"Failed to build route, Insufficient balance: max outbound liquidity 0 is insufficient, required amount: 100000000\") color: white",
  "%cERROR%c crates/fiber-lib/src/fiber/payment.rs:1460%c Can't find payment session color: white",
  "%cERROR%c crates/fiber-lib/src/rpc/payment.rs:232%c rpc request failed error=\"Send payment error: Failed to build route, Insufficient balance: max outbound liquidity 0 is insufficient, required amount: 100000000\" color: white",
  "ErrorObject { code: ServerError(-32000), message: \"Send payment error: Failed to build route, Insufficient balance: max outbound liquidity 0 is insufficient, required amount: 100000000\", data: None }",
];

test("Fiber route logs from a retried readiness dry run before Pay are set aside, nothing else is", () => {
  const notFound = "Failed to load resource: the server responded with a status of 404 () (/missing.js)";
  const result = { readinessRetried: true, consoleErrors: [...routeLogs, notFound, ...routeLogs], consoleBeforePay: routeLogs.length + 1 };
  setAsideReadinessLogs(result);
  assert.deepEqual(result.readinessLogs, routeLogs);
  // The 404 and every route failure after the Pay click still fail the session.
  assert.deepEqual(result.consoleErrors, [notFound, ...routeLogs]);
});

test("Fiber route logs still fail the session without a recorded retry or when Pay was never pressed", () => {
  for (const extra of [{ readinessRetried: false, consoleBeforePay: routeLogs.length }, { readinessRetried: true, consoleBeforePay: null }]) {
    const result = { consoleErrors: [...routeLogs], ...extra };
    setAsideReadinessLogs(result);
    assert.deepEqual(result.consoleErrors, routeLogs);
    assert.equal(result.readinessLogs, undefined);
  }
  const other = { readinessRetried: true, consoleBeforePay: 2, consoleErrors: ["Uncaught TypeError: x is undefined", "%cERROR%c crates/fiber-lib/src/fiber/channel.rs:10%c channel failed"] };
  setAsideReadinessLogs(other);
  assert.equal(other.consoleErrors.length, 2);
});

const fakeHashA = "de".repeat(32);
const fakeHashB = "fa".repeat(32);
const notFoundLines = (h) => [
  `%cERROR%c crates/fiber-lib/src/rpc/payment.rs:232%c rpc request failed error="InvalidParameter: Payment session not found: Hash256(${h})" color: white`,
  `ErrorObject { code: ServerError(-32000), message: "InvalidParameter: Payment session not found: Hash256(${h})", data: None }`,
];

test("interrupted not-found logs after reopen matching the row's hash (0x or bare, any case) are set aside and counted", () => {
  const own = [...notFoundLines("0x" + fakeHashA), ...notFoundLines(fakeHashA.toUpperCase())];
  const result = {
    kind: "interrupted",
    paymentHash: fakeHashA,
    consoleBeforeReopen: 1,
    consoleErrors: ["early error", ...own],
  };
  setAsideNotFoundLogs(result);
  assert.deepEqual(result.notFoundLogs, own);
  assert.deepEqual(result.consoleErrors, ["early error"]);
});

test("not-found set-aside rejects non-interrupted rows, pre-reopen lines, other hashes, missing hashes, non-Fiber errors and non-strict text", () => {
  const own = notFoundLines("0x" + fakeHashA);
  for (const [label, row] of [
    ["non-interrupted read", { kind: "read", paymentHash: fakeHashA, consoleBeforeReopen: 0, consoleErrors: [...own] }],
    ["non-interrupted purchase", { kind: "purchase", paymentHash: fakeHashA, consoleBeforeReopen: 0, consoleErrors: [...own] }],
    ["before reopen", { kind: "interrupted", paymentHash: fakeHashA, consoleBeforeReopen: 2, consoleErrors: [...own] }],
    ["reopen unset", { kind: "interrupted", paymentHash: fakeHashA, consoleBeforeReopen: null, consoleErrors: [...own] }],
    ["other hash", { kind: "interrupted", paymentHash: fakeHashA, consoleBeforeReopen: 0, consoleErrors: notFoundLines("0x" + fakeHashB) }],
    ["no hash", { kind: "interrupted", paymentHash: fakeHashA, consoleBeforeReopen: 0, consoleErrors: notFoundLines("missing") }],
    ["non-strict text", { kind: "interrupted", paymentHash: fakeHashA, consoleBeforeReopen: 0, consoleErrors: [`%cERROR%c crates/fiber-lib/src/fiber/payment.rs:1460%c Can't find payment session 0x${fakeHashA}`] }],
    ["non-Fiber error", { kind: "interrupted", paymentHash: fakeHashA, consoleBeforeReopen: 0, consoleErrors: [`Uncaught Error: Payment session not found: 0x${fakeHashA}`] }],
    ["different module", { kind: "interrupted", paymentHash: fakeHashA, consoleBeforeReopen: 0, consoleErrors: [`%cERROR%c crates/fiber-lib/src/fiber/channel.rs:10%c Payment session not found: 0x${fakeHashA}`] }],
  ]) {
    const errorsBefore = [...row.consoleErrors];
    setAsideNotFoundLogs(row);
    assert.deepEqual(row.consoleErrors, errorsBefore, label);
    assert.equal(row.notFoundLogs?.length ?? 0, 0, label);
  }
});

// A stuck payment set aside on the start-over press, as interrupted() collects it.
const stuckExit = (extra = {}) => seen({
  exitShown: { at: 170000, readyAt: 46473, verdict: { verdict: "ready", hub: "idle", payee: "unpaid" } },
  exitPressed: true, presses: [{ press: 1, outcome: "ready" }],
  state: "abandoned", pressAnswers: { hub: "idle", payee: "unpaid" }, serverUnpaid: true, freshOffer: true,
  handoffsAfterExit: 0, last: sample("Inflight", "0x5fd8220"),
  fresh: freshBought(), ...extra });

test("a stuck payment set aside after hub and payee confirmation passes once the fresh offer is bought over the same channel", async () => {
  assert.equal(judgeRecovery(stuckExit()), released);
  assert.throws(() => judgeRecovery(stuckExit({ handoffsAfterExit: 1 })), /channel was claimed/);
  const report = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  await runSpendStage(report, online, async (result) => {
    result.verdict = released;
  });
  assert.deepEqual(report.interruption.errors, []);
  assert.equal(summary(report).interruptionsPassed, 1);
});

test("a start-over press may be retried once after unknown or not ready, never after busy or paid", () => {
  const retried = (first) => ({ presses: [{ press: 1, outcome: first }, { press: 2, outcome: "ready" }] });
  assert.equal(judgeRecovery(stuckExit(retried("unknown"))), released);
  assert.equal(judgeRecovery(stuckExit(retried("not ready"))), released);
  for (const [first, error] of [
    ["busy", /pressed again after an answer was busy/],
    ["paid", /pressed again after an answer was paid/],
    ["ready", /pressed again after an answer that was not retryable/],
  ]) {
    assert.throws(() => judgeRecovery(stuckExit(retried(first))), error, first);
  }
  assert.throws(() => judgeRecovery(stuckExit({
    presses: [{ press: 1, outcome: "unknown" }, { press: 2, outcome: "not ready" }, { press: 3, outcome: "ready" }],
  })), /more than two/);
  assert.throws(() => judgeRecovery(stuckExit({
    presses: [{ press: 1, outcome: "unknown" }],
  })), /did not log two fresh idle hub/);
  assert.throws(() => judgeRecovery(stuckExit({ exitPressed: false })), /without a press/);
});

test("the start-over verdict fails without both confirmations, before 120 s, without abandon, on a second send or a claim before the press", () => {
  for (const [label, extra, error] of [
    ["hub busy when shown", { exitShown: { at: 170000, readyAt: 46473, verdict: { verdict: "unconfirmed", hub: "busy", payee: null } } }, /without both/],
    ["hub unknown when shown", { exitShown: { at: 170000, readyAt: 46473, verdict: { verdict: "unconfirmed", hub: "unknown", payee: null } } }, /without both/],
    ["payee paid when shown", { exitShown: { at: 170000, readyAt: 46473, verdict: { verdict: "unconfirmed", hub: "idle", payee: "paid" } } }, /without both/],
    ["payee unknown when shown", { exitShown: { at: 170000, readyAt: 46473, verdict: { verdict: "unconfirmed", hub: "idle", payee: "unknown" } } }, /without both/],
    ["no answers when shown", { exitShown: { at: 170000, readyAt: 46473, verdict: null } }, /without both/],
    ["shown before 120 s", { exitShown: { at: 166000, readyAt: 46473, verdict: { verdict: "ready", hub: "idle", payee: "unpaid" } } }, /before the channel was ready for 120 s/],
    ["shown before the channel was ready", { exitShown: { at: 170000, readyAt: null, verdict: { verdict: "ready", hub: "idle", payee: "unpaid" } } }, /before the channel was ready for 120 s/],
    ["pressed but not recorded as shown", { exitShown: null }, /without being recorded/],
    ["record not abandoned", { state: "sent" }, /did not mark the purchase abandoned/],
    ["record failed", { state: "failed" }, /did not mark the purchase abandoned/],
    ["press hub busy", { pressAnswers: { hub: "busy", payee: "unpaid" } }, /fresh idle hub and unpaid payee/],
    ["press payee paid", { pressAnswers: { hub: "idle", payee: "paid" } }, /fresh idle hub and unpaid payee/],
    ["press answers missing", { pressAnswers: null }, /fresh idle hub and unpaid payee/],
    ["server reports paid", { serverUnpaid: false }, /old offer unpaid/],
    ["no fresh offer", { freshOffer: false }, /fresh offer/],
    ["resent", { resendPressed: true, resends: 1, recordResends: 1 }, /sent again/],
    ["resend recorded", { recordResends: 1 }, /sent again/],
    ["second send", { sends: 1 }, /another payment/],
    ["claim before the press", { handoffRequests: 1 }, /another channel/],
    ["fresh purchase failed", { fresh: { bought: false, error: "Report opened not visible" } }, /fresh offer could not be bought over the same channel: Report opened not visible/],
    ["fresh purchase not attempted", { fresh: null }, /fresh offer could not be bought/],
    ["fresh purchase sent twice", { fresh: { ...stuckExit().fresh, sends: 2 } }, /exactly one settled payment/],
    ["fresh purchase not settled", { fresh: { ...stuckExit().fresh, freshState: "paid" } }, /exactly one settled payment/],
    ["fresh purchase reused the old hash", { fresh: { ...stuckExit().fresh, otherHash: false } }, /exactly one settled payment/],
    ["fresh purchase sent the old hash", { fresh: freshBought({ oldHash: "fresh-hash" }) }, /abandoned purchase changed or was sent again/],
    ["fresh purchase over another channel", { fresh: freshBought({ sameChannel: false }) }, /old buyer channel/],
    ["old record changed after the fresh purchase", { fresh: freshBought({ oldState: "settled" }) }, /abandoned purchase changed or was sent again/],
    ["channel not ready after the fresh purchase", { fresh: freshBought({ channelReady: false }) }, /not ChannelReady/],
    ["old invoice never polled", { fresh: freshBought({ oldInvoicePoll: null }) }, /not polled after the fresh purchase/],
    ["old invoice paid during the poll", { fresh: freshBought({ oldInvoicePoll: oldInvoicePoll((i) => (i === 4 ? "paid" : "unpaid")) }) }, /old invoice was reported paid/],
    ["old invoice poll error", { fresh: freshBought({ oldInvoicePoll: oldInvoicePoll((i) => (i === 2 ? "error: timed out" : "unpaid")) }) }, /could not confirm it stayed unpaid/],
    ["old invoice poll unknown", { fresh: freshBought({ oldInvoicePoll: oldInvoicePoll((i) => (i === 5 ? "unknown" : "unpaid")) }) }, /could not confirm it stayed unpaid/],
    ["old invoice watched too briefly", { fresh: freshBought({ oldInvoicePoll: { spanMs: 40000, checks: oldInvoicePoll().checks.slice(0, 9) } }) }, /watched unpaid for 45 s/],
    ["old invoice polled fewer than 6 times", { fresh: freshBought({ oldInvoicePoll: { spanMs: 45000,
      checks: oldInvoicePoll().checks.filter((_, i) => i % 2 === 0) } }) }, /fewer than 6 times/],
    ["old invoice poll's last check too early", { fresh: freshBought({ oldInvoicePoll: { spanMs: 45000,
      checks: oldInvoicePoll().checks.slice(0, 6) } }) }, /within 10 s of the end/],
    ["claim after the press", { handoffsAfterExit: 1 }, /channel was claimed/],
  ]) {
    assert.throws(() => judgeRecovery(stuckExit(extra)), error, label);
  }
  assert.throws(() => judgeRecovery(seen({ state: "abandoned" })), /abandoned without the start-over press/);
  // A start-over that was shown without confirmations fails even if the report later opened.
  assert.throws(() => judgeRecovery(seen({ opened: true, state: "settled",
    exitShown: { at: 170000, readyAt: 46473, verdict: { verdict: "unconfirmed", hub: "busy", payee: null } } })), /without both/);
  // Shown with both confirmations and never pressed, then settled: still the settled verdict.
  assert.equal(judgeRecovery(seen({ opened: true, state: "settled", exitShown: stuckExit().exitShown })), "settled and opened");
});

test("stuck in flight at the budget with no start-over fails, and says so when the hub saw nothing", async () => {
  assert.equal(judgeRecovery(seen({ last: sample("Inflight", "0x5fd8220") })), "still in flight");
  const report = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  await runSpendStage(report, online, async (result) => {
    result.verdict = "still in flight";
    result.hubAtEnd = "idle";
  });
  assert.equal(summary(report).interruptionsPassed, 0);
  assert.match(report.interruption.errors[0], /still in flight when the 300 s recovery budget ran out, the hub saw nothing in flight and no start-over was pressed/);
});

const reopenRow = (extra = {}) => ({ kind: "interrupted", readinessRetried: true, consoleBeforePay: routeLogs.length,
  consoleErrors: [...routeLogs, ...routeLogs], consoleBeforeReopen: routeLogs.length, consoleReopenReady: 2 * routeLogs.length,
  reopenReadinessRetried: true, ...extra });

test("the reopened page's own retried readiness dry-run lines are set aside and counted, as run 49898017654 logged them", () => {
  const result = reopenRow();
  setAsideReadinessLogs(result);
  assert.deepEqual(result.readinessLogs, routeLogs);
  assert.deepEqual(result.reopenReadinessLogs, routeLogs);
  assert.deepEqual(result.consoleErrors, []);
  assert.equal(result.consoleBeforeReopen, 0, "the reopen index follows the removed pre-Pay lines");
  // The not-found rule still finds the row's own lines after reopen at the shifted index.
  const own = notFoundLines("0x" + fakeHashA);
  const both = reopenRow({ paymentHash: fakeHashA, consoleErrors: [...routeLogs, "early error", ...routeLogs, ...own], consoleBeforePay: routeLogs.length + 1,
    consoleBeforeReopen: routeLogs.length + 1, consoleReopenReady: 2 * routeLogs.length + 1 });
  setAsideReadinessLogs(both);
  setAsideNotFoundLogs(both);
  assert.deepEqual(both.consoleErrors, ["early error"]);
  assert.deepEqual(both.notFoundLogs, own);
});

test("reopened readiness set-aside keeps post-Pay failures, other shapes, lines after readiness or a press, and rows without a retried reopen readiness", () => {
  const postPay = "ErrorObject { code: ServerError(-32000), message: \"Send payment error: Failed to build route, Insufficient balance: max outbound liquidity 0 is insufficient, required amount: 100000000\", data: None }";
  // A real failure after the Pay click and before the close is never a readiness line.
  const paid = reopenRow({ consoleErrors: [...routeLogs, postPay, ...routeLogs], consoleBeforeReopen: routeLogs.length + 1, consoleReopenReady: 2 * routeLogs.length + 1 });
  setAsideReadinessLogs(paid);
  assert.deepEqual(paid.consoleErrors, [postPay]);
  // Another shape inside the reopen window still fails the session.
  const other = "%cERROR%c crates/fiber-lib/src/fiber/channel.rs:10%c channel failed color: white";
  const shape = reopenRow({ consoleErrors: [...routeLogs, other, ...routeLogs], consoleReopenReady: 2 * routeLogs.length + 1 });
  setAsideReadinessLogs(shape);
  assert.deepEqual(shape.consoleErrors, [other]);
  // Route lines after the readiness cut-off (for example after a start-over press) still count.
  const late = reopenRow({ consoleErrors: [...routeLogs, ...routeLogs, postPay], consoleReopenReady: 2 * routeLogs.length });
  setAsideReadinessLogs(late);
  assert.deepEqual(late.consoleErrors, [postPay]);
  for (const [label, extra] of [
    ["no retried readiness on the reopened page", { reopenReadinessRetried: false }],
    ["readiness never seen", { consoleReopenReady: null }],
    ["not an interrupted row", { kind: "purchase" }],
    ["reopen unset", { consoleBeforeReopen: null }],
    ["window reversed", { consoleReopenReady: routeLogs.length - 1 }],
  ]) {
    const row = reopenRow(extra);
    setAsideReadinessLogs(row);
    assert.deepEqual(row.consoleErrors, routeLogs, label);
    assert.equal(row.reopenReadinessLogs, undefined, label);
  }
});
