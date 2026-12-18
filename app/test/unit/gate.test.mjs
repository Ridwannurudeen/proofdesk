import test from "node:test";
import assert from "node:assert/strict";
import { OTHER_OFFER_QUIET_MS, closedChannelRow, gateTargets, inFlight, judgeRecovery, offerHoldLine, recoveryLeft, runSpendStage, setAsideNotFoundLogs, setAsideReadinessLogs, summarisePress, summary, watchOldOffer } from "../e2e/gate-journey.mjs";

const online = { researcherOnline: true };
const released = "stuck payment released after hub confirmation";
const closedVerdict = "stuck payment set aside after the hub closed the channel";

function gate(env) {
  const before = { poolAvailable: 3, offersOpen: 3, offers: [{ id: "chrono-1705", open: 2, paid: 0 }, { id: "molecule-117", open: 1, paid: 0 }] };
  return {
    ...gateTargets(env), before, afterRead: { ...before, offers: before.offers.map((row) => ({ ...row })) },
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
  const oneChannel = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  oneChannel.afterRead.poolAvailable = 1;
  await assert.rejects(runSpendStage(oneChannel, online, async () => { ran = true; }),
    /two ready channels and two open offers on the challenge it interrupts/);
  assert.equal(ran, false, "the run callback was called with only one ready channel");
  // The featured challenge (the first stock challenge with an open offer) needs two open offers:
  // the first is withdrawn when the hub closes the channel.
  const oneOnFeatured = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  oneOnFeatured.afterRead.offers = [{ id: "chrono-1705", open: 1, paid: 0 }, { id: "molecule-117", open: 2, paid: 0 }];
  await assert.rejects(runSpendStage(oneOnFeatured, online, async () => { ran = true; }),
    /two open offers on the challenge it interrupts/);
  assert.equal(ran, false, "the run callback was called with one open offer on the featured challenge");
  const secondFeatured = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  secondFeatured.afterRead.offers = [{ id: "chrono-1705", open: 0, paid: 4 }, { id: "molecule-117", open: 2, paid: 0 }];
  await runSpendStage(secondFeatured, online, async (result) => {
    result.verdict = closedVerdict;
  });
  assert.equal(summary(secondFeatured).interruptionsPassed, 1, "molecule-117 is featured when chrono-1705 has none open");
  const twoOffers = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  twoOffers.afterRead.offersOpen = 2;
  await runSpendStage(twoOffers, online, async (result) => {
    result.verdict = released;
  });
  assert.equal(twoOffers.interruption.verdict, released);
  assert.equal(summary(twoOffers).interruptionsPassed, 1);
  const twoChannels = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  twoChannels.afterRead.poolAvailable = 2;
  await runSpendStage(twoChannels, online, async (result) => {
    result.verdict = closedVerdict;
  });
  assert.equal(summary(twoChannels).interruptionsPassed, 1);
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
// Hub answers the page logged before the control appeared: an unknown, then two of one kind.
const hubAnswers = (kind) => [{ at: 150000, status: "unknown" }, { at: 160000, status: kind }, { at: 165000, status: kind }];
const stuckExit = (extra = {}) => seen({
  exitShown: { at: 170000, readyAt: 46473, verdict: { verdict: "ready", hub: "idle", payee: "unpaid" }, hubAnswers: hubAnswers("idle") },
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

// A stuck payment set aside on the closed-channel press, as interrupted() collects it: the old
// offer withdrawn, then a different offer of the same challenge bought in a new context.
const OLD_HASH = "e5".repeat(32);
const NEW_HASH = "e6".repeat(32);
const closedWords = "The Proofdesk hub closed your payment channel after the connection dropped. The payee has not received your payment. This offer has been withdrawn so nobody can pay it again by mistake. To buy a report, open the challenge link below in another browser profile, or close every private window and then open it in a new private window. That gets a new payment channel and a fresh offer. Any test CKB left on the closed channel is settled on chain by the network.";
const otherWords = "This browser's payment channel was closed by the Proofdesk hub, so this browser cannot pay for offers. To buy a report, open this page in another browser profile, or close every private window and then open it in a new private window. That gets a new payment channel and a fresh offer.";
const closedExit = (extra = {}) => seen({
  exitShown: { at: 170000, readyAt: 46473, verdict: { verdict: "ready", hub: "closed", payee: "unpaid" }, hubAnswers: hubAnswers("closed") },
  exitPressed: true, presses: [{ press: 1, outcome: "ready" }],
  state: "abandoned", reason: "channel_closed", pressAnswers: { hub: "closed", payee: "unpaid" }, serverUnpaid: true,
  freshOffer: false, handoffsAfterExit: 0, offerId: "offer-1", oldHash: OLD_HASH, challenge: "chrono-1705",
  deadFlag: "1", deadVisible: true, payOffered: false, deadMessage: closedWords, copyLink: "/app#/c/chrono-1705", offerLinked: false,
  otherOffer: { payDisabled: true, message: otherWords, quietMs: 15000, routeLines: 0 },
  stockBefore: { id: "chrono-1705", open: 3, paid: 1 },
  withdrawn: { offerStatus: 410, stock: { id: "chrono-1705", open: 2, paid: 1 } },
  after: { state: "abandoned", reason: "channel_closed", paymentHash: OLD_HASH, resends: 0, deadFlag: "1", sends: 0, resent: 0 },
  second: { bought: true, error: null, offerId: "offer-2", challengeId: "chrono-1705", records: 1, sends: 1, state: "settled", reportOpened: true,
    sameOffer: false, paymentHash: NEW_HASH, claims: 1, oldInvoicePoll: oldInvoicePoll(),
    oldInvoiceAfter: "unpaid", oldOfferStatusAfter: 410, stockAfter: { id: "chrono-1705", open: 1, paid: 2 } },
  last: sample("Inflight", "0x5fd8220"), ...extra });

test("a stuck payment set aside after the hub closed the channel passes when the closed-channel browser and fresh-browser purchase hold", async () => {
  assert.equal(judgeRecovery(closedExit()), closedVerdict);
  assert.equal(judgeRecovery(closedExit({ presses: [{ press: 1, outcome: "unknown" }, { press: 2, outcome: "ready" }] })), closedVerdict);
  const report = gate({ GATE_SPEND: "1", GATE_INTERRUPT: "1" });
  await runSpendStage(report, online, async (result) => {
    result.verdict = closedVerdict;
  });
  assert.deepEqual(report.interruption.errors, []);
  assert.equal(summary(report).interruptionsPassed, 1);
  assert.equal(summary(report).purchasesPassed, 0);
});

test("the closed-channel verdict rejects mixed hub kinds, a missing dead flag, and a press without fresh closed answers", () => {
  for (const [label, extra, error] of [
    ["shown closed, pressed idle", { pressAnswers: { hub: "idle", payee: "unpaid" } }, /closed-channel press did not log two fresh closed hub answers/],
    ["shown idle, pressed closed", { exitShown: { at: 170000, readyAt: 46473, verdict: { verdict: "ready", hub: "idle", payee: "unpaid" }, hubAnswers: hubAnswers("idle") } }, /not shown on a closed hub answer/],
    ["shown closed, press answers missing", { pressAnswers: null }, /fresh closed hub answers/],
    ["shown closed, press hub unknown", { pressAnswers: { hub: "unknown", payee: "unpaid" } }, /fresh closed hub answers/],
    ["shown closed, press payee paid", { pressAnswers: { hub: "closed", payee: "paid" } }, /fresh closed hub answers/],
    ["dead flag not set", { deadFlag: null }, /dead-channel flag/],
    ["dead message not visible", { deadVisible: false }, /dead-channel message was not visible/],
    ["dead message missing", { deadMessage: null }, /dead-channel message was not shown/],
    ["other offer lost the dead message", { otherOffer: { ...closedExit().otherOffer, message: "Pay 2 CKB & open" } }, /dead-channel message was not shown on another offer/],
    ["other offer still probes its dead channel", { otherOffer: { ...closedExit().otherOffer, routeLines: 5 } }, /reloaded onto another offer logged 5 Fiber route-build line\(s\) within 15 s of the reload: it is still probing its dead channel/],
    ["other offer not watched", { otherOffer: { payDisabled: true, message: closedExit().otherOffer.message } }, /reloaded onto another offer was not watched for Fiber route-build lines/],
    ["other offer watched too briefly", { otherOffer: { ...closedExit().otherOffer, quietMs: 5000 } }, /was not watched for Fiber route-build lines/],
    ["other offer Pay not disabled", { otherOffer: { ...closedExit().otherOffer, payDisabled: false } }, /Pay was not disabled on another offer/],
    ["other offer check failed", { otherOffer: { error: "Timeout 120000ms exceeded" } }, /another offer in the closed-channel browser could not be checked: Timeout/],
    ["other offer never checked", { otherOffer: null }, /another offer in the closed-channel browser could not be checked/],
    ["Pay offered on the closed offer", { payOffered: true }, /Pay was offered on the closed-channel offer/],
    ["old page unreadable after the new purchase", { after: { error: "Target page closed" } }, /could not be read after the new purchase: Target page closed/],
    ["old page never read after the new purchase", { after: undefined }, /could not be read after the new purchase/],
    ["old record no longer abandoned", { after: { ...closedExit().after, state: "sent" } }, /old record or the dead-channel flag changed/],
    ["old record lost its reason", { after: { ...closedExit().after, reason: null } }, /old record or the dead-channel flag changed/],
    ["old record has another hash", { after: { ...closedExit().after, paymentHash: NEW_HASH } }, /old record or the dead-channel flag changed/],
    ["dead flag cleared", { after: { ...closedExit().after, deadFlag: null } }, /old record or the dead-channel flag changed/],
    ["old page sent after the new purchase", { after: { ...closedExit().after, sends: 1 } }, /old page sent a payment after the new purchase/],
    ["old page resent after the new purchase", { after: { ...closedExit().after, resent: 1 } }, /old page sent a payment after the new purchase/],
    ["old record counts a resend", { after: { ...closedExit().after, resends: 1 } }, /old page sent a payment after the new purchase/],
    ["navigated to fresh offer", { freshOffer: true }, /navigated to a fresh offer/],
    ["reason missing", { reason: null }, /reason channel_closed/],
    ["closed channel listed no pending payment", { reason: "channel_closed_empty" }, /no pending payment on the closed channel, so the offer was not withdrawn/],
    ["set-aside words without the withdrawal", { deadMessage: closedWords.replace(" This offer has been withdrawn so nobody can pay it again by mistake.", "") }, /offer was withdrawn/],
    ["set-aside words say the payment did not go through", { deadMessage: closedWords.replace("The payee has not received your payment.", "Your payment did not go through.") }, /payee has not received the payment/],
    ["set-aside words overclaim", { deadMessage: `${closedWords} The offer is still available.` }, /overclaims/],
    ["set-aside words promise money back", { deadMessage: `${closedWords} Nothing was paid.` }, /overclaims/],
    ["link to the withdrawn offer", { copyLink: "/app#/o/chrono-1705/offer-1" }, /does not link the challenge page/],
    ["link to another challenge", { copyLink: "/app#/c/molecule-117" }, /does not link the challenge page/],
    ["no link", { copyLink: null }, /does not link the challenge page/],
    ["withdrawn offer still linked", { offerLinked: true }, /still links the withdrawn offer/],
    ["other offer speaks of a payment", { otherOffer: { ...closedExit().otherOffer, message: `${otherWords} Your payment did not go through.` } }, /speaks of a payment it never had/],
    ["old offer not withdrawn", { withdrawn: { ...closedExit().withdrawn, offerStatus: 200 } }, /old offer was not withdrawn/],
    ["withdrawal not read", { withdrawn: { error: "fetch failed" } }, /withdrawn offer could not be checked: fetch failed/],
    ["withdrawal never checked", { withdrawn: undefined }, /withdrawn offer could not be checked/],
    ["stock unchanged by the withdrawal", { withdrawn: { ...closedExit().withdrawn, stock: { id: "chrono-1705", open: 3, paid: 1 } } }, /drop the challenge's open offers by exactly one/],
    ["stock dropped by two at the withdrawal", { withdrawn: { ...closedExit().withdrawn, stock: { id: "chrono-1705", open: 1, paid: 1 } } }, /drop the challenge's open offers by exactly one/],
    ["withdrawal counted as paid", { withdrawn: { ...closedExit().withdrawn, stock: { id: "chrono-1705", open: 2, paid: 2 } } }, /drop the challenge's open offers by exactly one/],
    ["stock before the row unread", { stockBefore: null }, /stock was not read before the row/],
    ["record not abandoned", { state: "sent" }, /did not mark the purchase abandoned/],
    ["server says paid", { serverUnpaid: false }, /old offer unpaid/],
    ["channel claimed after press", { handoffsAfterExit: 1 }, /claimed by the closed-channel page/],
    ["press not ready", { presses: [{ press: 1, outcome: "unknown" }] }, /did not log two fresh closed hub answers/],
    ["shown before 120 s", { exitShown: { at: 166000, readyAt: 46473, verdict: { verdict: "ready", hub: "closed", payee: "unpaid" } } }, /before the channel was ready for 120 s/],
  ]) {
    assert.throws(() => judgeRecovery(closedExit(extra)), error, label);
  }
  assert.throws(() => judgeRecovery(stuckExit({ deadFlag: "1" })), /idle start-over set the dead-channel flag/);
  assert.throws(() => judgeRecovery(stuckExit({ reason: "set_aside" })), /idle start-over record has a reason/);
});

test("a press only counts two fresh hub answers of the same quiet kind, never mixed, single or other answers", () => {
  const hubAndPayee = (hubs, payee) => summarisePress([
    ...hubs.map((status) => ({ press: 1, kind: "hub", status })),
    { press: 1, kind: "payee", status: payee },
  ], 1);
  const hub = (...hubs) => hubAndPayee(hubs, "unpaid").hub;
  assert.equal(hub("idle", "idle"), "idle");
  assert.equal(hub("closed", "closed"), "closed");
  assert.equal(hub("closed", "idle"), "mixed");
  assert.equal(hub("idle", "closed"), "mixed");
  assert.equal(hub("closed", "closed", "idle"), "mixed");
  assert.equal(hub("idle"), null);
  assert.equal(hub("closed"), null);
  assert.equal(hub("closed", "busy"), "busy");
  assert.equal(hub("idle", "unknown"), "unknown");
  assert.equal(hub("closed", "closed", "busy"), "busy");
  assert.equal(hubAndPayee(["closed", "closed"], "unpaid").payee, "unpaid");
  assert.equal(hubAndPayee(["closed", "closed"], "paid").payee, "paid");
  assert.equal(hubAndPayee(["closed", "closed"], "unknown").payee, "unknown");
  // Answers logged for another press or another offer do not count.
  const other = summarisePress([
    { press: 2, kind: "hub", status: "closed" }, { press: 2, kind: "hub", status: "closed" },
    { press: 2, kind: "payee", status: "unpaid" }, { press: 1, kind: "hub", status: "closed" },
  ], 1);
  assert.equal(other.hub, null);
  assert.equal(other.payee, null);
});

test("the closed-channel verdict rejects a fresh-browser purchase of the withdrawn offer or its hash, a wrong claim count or report, or an old invoice or offer that comes back", () => {
  const second = (extra) => ({ ...closedExit().second, ...extra });
  for (const [label, extra, error] of [
    ["fresh browser purchase failed", { second: { ...closedExit().second, bought: false, error: "Report opened not visible" } }, /could not be bought in a fresh browser: Report opened not visible/],
    ["fresh browser not attempted", { second: null }, /could not be bought in a fresh browser/],
    ["same offer bought again", { second: second({ offerId: "offer-1", sameOffer: true, paymentHash: OLD_HASH }) }, /not served a different offer of the same challenge/],
    ["same offer id with another hash", { second: second({ offerId: "offer-1" }) }, /not served a different offer of the same challenge/],
    ["sameOffer flag set", { second: second({ sameOffer: true }) }, /not served a different offer of the same challenge/],
    ["another challenge", { second: second({ challengeId: "molecule-117" }) }, /not served a different offer of the same challenge/],
    ["no offer id", { second: second({ offerId: null }) }, /not served a different offer of the same challenge/],
    ["withdrawn hash paid", { second: second({ paymentHash: OLD_HASH }) }, /paid the withdrawn offer's payment hash/],
    ["no payment hash", { second: second({ paymentHash: null }) }, /paid the withdrawn offer's payment hash/],
    ["two purchase records", { second: second({ records: 2 }) }, /exactly one settled payment/],
    ["sent twice", { second: second({ sends: 2 }) }, /exactly one settled payment/],
    ["not settled", { second: second({ state: "paid" }) }, /exactly one settled payment/],
    ["report not opened", { second: second({ reportOpened: false }) }, /exactly one settled payment/],
    ["old invoice paid after the second purchase", { second: second({ oldInvoiceAfter: "paid" }) }, /old invoice was not unpaid after the second purchase/],
    ["old invoice unread after the second purchase", { second: second({ oldInvoiceAfter: null }) }, /old invoice was not unpaid after the second purchase/],
    ["old offer served again", { second: second({ oldOfferStatusAfter: 200 }) }, /old offer was served again after the second purchase/],
    ["stock after: not paid", { second: second({ stockAfter: { id: "chrono-1705", open: 1, paid: 1 } }) }, /one withdrawn and one paid offer/],
    ["stock after: open not dropped twice", { second: second({ stockAfter: { id: "chrono-1705", open: 2, paid: 2 } }) }, /one withdrawn and one paid offer/],
    ["stock after unread", { second: second({ stockAfter: null }) }, /one withdrawn and one paid offer/],
    ["no claim", { second: second({ claims: 0 }) }, /exactly one pool channel/],
    ["two claims", { second: second({ claims: 2 }) }, /exactly one pool channel/],
    ["old invoice turned paid", { second: second({ oldInvoicePoll: oldInvoicePoll((i) => (i === 3 ? "paid" : "unpaid")) }) }, /old invoice was reported paid/],
    ["old invoice poll unknown", { second: second({ oldInvoicePoll: oldInvoicePoll((i) => (i === 2 ? "unknown" : "unpaid")) }) }, /could not confirm it stayed unpaid/],
    ["old invoice poll missing", { second: second({ oldInvoicePoll: null }) }, /not polled after the fresh purchase/],
    ["old invoice watched too briefly", { second: second({ oldInvoicePoll: { spanMs: 40000, checks: oldInvoicePoll().checks.slice(0, 9) } }) }, /watched unpaid for 45 s/],
    ["old invoice polled fewer than 6 times", { second: second({ oldInvoicePoll: { spanMs: 45000,
      checks: oldInvoicePoll().checks.filter((_, i) => i % 2 === 0) } }) }, /fewer than 6 times/],
    ["old invoice poll's last check too early", { second: second({ oldInvoicePoll: { spanMs: 45000,
      checks: oldInvoicePoll().checks.slice(0, 6) } }) }, /within 10 s of the end/],
  ]) {
    assert.throws(() => judgeRecovery(closedExit(extra)), error, label);
  }
});

test("the start-over counts only the page's own hub answers logged in a row before it appeared", () => {
  for (const [kind, judged, verdict] of [["idle", stuckExit, released], ["closed", closedExit, closedVerdict]]) {
    const shown = (hubAnswers) => ({ exitShown: { ...judged().exitShown, hubAnswers } });
    assert.equal(judgeRecovery(judged(shown([{ at: 160000, status: kind }, { at: 170000, status: kind }]))), verdict, `${kind}: two in a row up to the moment it appeared`);
    for (const [label, answers] of [
      ["none logged", []],
      ["field missing", undefined],
      ["one answer", [{ at: 165000, status: kind }]],
      ["the last answer is busy", [{ at: 150000, status: kind }, { at: 160000, status: kind }, { at: 165000, status: "busy" }]],
      ["the last answer failed", [{ at: 150000, status: kind }, { at: 160000, status: kind }, { at: 165000, status: null }]],
      ["broken by another kind", [{ at: 150000, status: kind }, { at: 160000, status: kind === "idle" ? "closed" : "idle" }, { at: 165000, status: kind }]],
      ["the second answer came after it appeared", [{ at: 160000, status: kind }, { at: 171000, status: kind }]],
    ]) {
      assert.throws(() => judgeRecovery(judged(shown(answers))), new RegExp(`without two ${kind} hub answers logged in a row`), `${kind}: ${label}`);
    }
  }
});

test("the closed-channel verdict passes when another stock challenge has no open offer, with that check skipped", () => {
  assert.equal(judgeRecovery(closedExit({ otherOffer: { skipped: "molecule-117 has no open offer, so Pay on another offer was not checked" } })), closedVerdict);
});

// The old profile's page reloaded onto another offer, and the new browser context, each set aside
// only under its own readiness record.
test("closed-channel readiness set-aside covers the reloaded page's window and the new context before its Pay, each only on its own retried record", () => {
  const postPay = "ErrorObject { code: ServerError(-32000), message: \"Send payment error: Failed to build route, Insufficient balance: max outbound liquidity 0 is insufficient, required amount: 100000000\", data: None }";
  const shape = "%cERROR%c crates/fiber-lib/src/fiber/channel.rs:10%c channel failed color: white";
  const n = routeLogs.length;
  // [pre-Pay][reopen readiness]["between"][other-offer window][after it]
  const row = (other, extra = {}) => ({ kind: "interrupted", readinessRetried: true, consoleBeforePay: n,
    consoleErrors: [...routeLogs, ...routeLogs, "between", ...routeLogs, shape, postPay],
    consoleBeforeReopen: n, consoleReopenReady: 2 * n, reopenReadinessRetried: true,
    otherOfferConsole: { from: 2 * n + 1, to: 3 * n + 1, readinessRetried: true, ...other }, ...extra });
  const own = row({});
  setAsideReadinessLogs(own);
  assert.deepEqual(own.otherOfferReadinessLogs, routeLogs);
  assert.deepEqual(own.consoleErrors, ["between", shape, postPay], "another shape and lines after the window still count");
  assert.equal(own.otherOfferConsole, undefined);
  for (const [label, other, extra] of [
    ["the reloaded page's own record shows no retry, though the reopened page's did", { readinessRetried: false }],
    ["no readiness record read", { readinessRetried: undefined }],
    ["window reversed", { to: 2 * n }],
    ["not an interrupted row", {}, { kind: "purchase" }],
  ]) {
    const r = row(other, extra);
    setAsideReadinessLogs(r);
    assert.equal(r.otherOfferReadinessLogs, undefined, label);
    assert.deepEqual(r.consoleErrors.slice(-(n + 2)), [...routeLogs, shape, postPay], label);
  }

  // The new context: its route lines before its own Pay are set aside on its own retried record and
  // appended after the row's lines; a line after its Pay, another shape, and its not-found lines for
  // the same hash all still count.
  const own2 = notFoundLines("0x" + fakeHashA);
  const second = (extra) => ({ kind: "purchase", readinessRetried: true, consoleBeforePay: n + 1,
    consoleErrors: [...routeLogs, shape, postPay, ...own2], ...extra });
  const withSecond = (page) => ({ kind: "interrupted", paymentHash: fakeHashA, consoleErrors: ["reopened", ...own2],
    consoleBeforeReopen: 1, secondPage: page });
  const r = withSecond(second());
  setAsideReadinessLogs(r);
  setAsideNotFoundLogs(r);
  assert.deepEqual(r.secondReadinessLogs, routeLogs);
  assert.deepEqual(r.notFoundLogs, own2, "only the reopened page's own not-found lines are set aside");
  assert.deepEqual(r.consoleErrors, ["reopened", shape, postPay, ...own2]);
  assert.equal(r.secondPage, undefined);
  assert.equal(r.consoleSecondFrom, undefined);
  const unretried = withSecond(second({ readinessRetried: false }));
  setAsideReadinessLogs(unretried);
  setAsideNotFoundLogs(unretried);
  assert.equal(unretried.secondReadinessLogs, undefined, "the old row's retry never licenses the new context");
  assert.deepEqual(unretried.consoleErrors, ["reopened", ...routeLogs, shape, postPay, ...own2]);
  const neverPaid = withSecond(second({ consoleBeforePay: undefined }));
  setAsideReadinessLogs(neverPaid);
  assert.equal(neverPaid.secondReadinessLogs, undefined, "no Pay, no set-aside");
});

// Stubs for the browser pages and the network, so closedChannelRow runs end to end here.
function stubPage(evaluations, text = closedExit().otherOffer.message) {
  const calls = [];
  return {
    calls,
    getByRole: (role, { name }) => ({ waitFor: async () => calls.push(["waitFor", role, String(name)]), isDisabled: async () => true }),
    locator: () => ({ textContent: async () => text }),
    reload: async () => calls.push(["reload"]),
    evaluate: async () => evaluations.shift(),
  };
}

async function runClosedRow({ open = 1, bought = { records: 1, offerId: "offer-2", challengeId: "chrono-1705", paymentHash: NEW_HASH, state: "settled", sends: 1 }, openFresh, offerStatus = 410, otherLogs = [], earlierLogs = [] } = {}) {
  const resumed = stubPage([false, { ...closedExit().after }]);
  const freshPage = stubPage([bought]);
  const result = { kind: "interrupted", challenge: "chrono-1705", throttled: true, handoffRequests: 0, consoleErrors: ["reopened", ...earlierLogs],
    errors: [], failedRequests: [], blockedRequests: [], recovery: {} };
  const log = {};
  const asked = [];
  const statuses = [];
  let closed = 0;
  let purchased = false;
  const io = {
    json: async (base, pathname) => { asked.push(pathname); return { status: "unpaid" }; },
    status: async (base, pathname) => { statuses.push(pathname); return offerStatus; },
    pollOldInvoice: async () => ({ poll: oldInvoicePoll(), log: { checks: oldInvoicePoll().checks } }),
    inventory: async () => ({ offers: [{ id: "chrono-1705", ...(purchased ? { open: 1, paid: 2 } : { open: 2, paid: 1 }) }, { id: "molecule-117", open, paid: 0 }] }),
    navigate: async (page, url) => page.calls.push(["navigate", url]),
    // The reloaded page logs `otherLogs` while the gate watches it.
    wait: async (page, ms) => { page.calls.push(["wait", ms]); result.consoleErrors.push(...otherLogs); },
    pressPay: async (page, view) => {
      view.readinessRetried = true;
      view.consoleBeforePay = view.consoleErrors.length;
      view.handoffRequests++;
      purchased = true;
    },
    verifyOpened: async (page) => page.calls.push(["verifyOpened"]),
    openFresh: openFresh ?? (async (view) => {
      view.consoleErrors.push(...routeLogs);
      return { page: freshPage, close: async () => { closed++; } };
    }),
  };
  const out = await closedChannelRow({ resumed, base: new URL("https://example.test/"), result, offerId: "offer-1", paymentHash: OLD_HASH,
    buyerChannel: "0x" + "e5".repeat(32), reopenedAt: 0, log, handoffsAtPress: 0 }, io);
  return { out, result, resumed, freshPage, log, asked, statuses, closed: () => closed };
}

test("closedChannelRow runs end to end on stubs: checks the withdrawal, reloads onto another offer, buys from the challenge page in a new context and reads everything again", async () => {
  const { out, result, resumed, freshPage, log, asked, statuses, closed } = await runClosedRow();
  assert.equal(out.serverUnpaid, true);
  assert.deepEqual(asked, ["/api/offers/offer-1/invoice-status?fresh=1", "/api/offers/offer-1/invoice-status?fresh=1"], "the old invoice is read before and after the second purchase");
  assert.deepEqual(statuses, ["/api/offers/offer-1", "/api/offers/offer-1"], "the old offer is checked withdrawn before and after the second purchase");
  assert.deepEqual(result.recovery.withdrawn, { offerStatus: 410, stock: { id: "chrono-1705", open: 2, paid: 1 } });
  assert.deepEqual(log.oldInvoice.checks, oldInvoicePoll().checks);
  assert.deepEqual(resumed.calls.slice(0, 2), [["navigate", "https://example.test/app#/c/molecule-117"], ["reload"]]);
  assert.deepEqual(result.recovery.otherOffer, { payDisabled: true, message: closedExit().otherOffer.message, quietMs: 15000, routeLines: 0 });
  assert.equal(OTHER_OFFER_QUIET_MS, 15000);
  assert.deepEqual(resumed.calls[resumed.calls.findIndex(([step]) => step === "reload") + 3], ["wait", 15000], "the reloaded page was not watched for 15 s after the Pay check");
  assert.deepEqual(result.otherOfferConsole, { from: 1, to: 1, readinessRetried: false });
  assert.deepEqual(freshPage.calls[0], ["navigate", "https://example.test/app#/c/chrono-1705"], "the new context opens the challenge page, not the old offer");
  assert.ok(freshPage.calls.some(([step]) => step === "verifyOpened"));
  assert.equal(closed(), 1, "the new context was closed");
  assert.deepEqual({ ...out.second, oldInvoicePoll: null }, { bought: true, error: null, offerId: "offer-2", challengeId: "chrono-1705", records: 1,
    paymentHash: NEW_HASH, state: "settled", sends: 1, claims: 1, reportOpened: true, sameOffer: false, oldInvoicePoll: null,
    oldInvoiceAfter: "unpaid", oldOfferStatusAfter: 410, stockAfter: { id: "chrono-1705", open: 1, paid: 2 } });
  assert.equal(result.second, out.second);
  assert.equal(result.handoffRequests, 1);
  assert.equal(result.recovery.handoffsAfterExit, 0);
  assert.deepEqual(result.recovery.after, closedExit().after);
  // The new context's lines stay apart until the set-aside, then count under its own record.
  assert.deepEqual(result.secondPage.consoleErrors, routeLogs);
  setAsideReadinessLogs(result);
  assert.deepEqual(result.secondReadinessLogs, routeLogs);
  assert.deepEqual(result.consoleErrors, ["reopened"]);
  // And the row as collected passes.
  assert.equal(judgeRecovery(closedExit({ second: out.second, otherOffer: result.recovery.otherOffer, after: result.recovery.after,
    withdrawn: result.recovery.withdrawn })), closedVerdict);
});

test("closedChannelRow skips the other offer when its challenge has none open, and judges the offer the new context actually bought", async () => {
  const skipped = await runClosedRow({ open: 0 });
  assert.match(skipped.result.recovery.otherOffer.skipped, /molecule-117 has no open offer/);
  assert.ok(!skipped.resumed.calls.some(([step]) => step === "reload" || step === "navigate"), "the skipped check still navigated");
  assert.equal(skipped.result.otherOfferConsole, undefined);
  assert.equal(judgeRecovery(closedExit({ second: skipped.out.second, otherOffer: skipped.result.recovery.otherOffer })), closedVerdict);

  const same = await runClosedRow({ bought: { records: 1, offerId: "offer-1", challengeId: "chrono-1705", paymentHash: OLD_HASH, state: "settled", sends: 1 } });
  assert.equal(same.out.second.sameOffer, true);
  assert.equal(same.out.second.offerId, "offer-1");
  assert.throws(() => judgeRecovery(closedExit({ second: same.out.second })), /not served a different offer of the same challenge/);

  const served = await runClosedRow({ offerStatus: 200 });
  assert.throws(() => judgeRecovery(closedExit({ second: served.out.second, withdrawn: served.result.recovery.withdrawn })), /old offer was not withdrawn/);

  const failed = await runClosedRow({ openFresh: async () => { throw new Error("browserType.newContext: failed\nmore"); } });
  assert.deepEqual([failed.out.second.bought, failed.out.second.error, failed.out.second.claims], [false, "browserType.newContext: failed", 0]);
  assert.deepEqual(failed.result.recovery.after, closedExit().after, "the old page is still read after a failed new purchase");
  assert.throws(() => judgeRecovery(closedExit({ second: failed.out.second })), /could not be bought in a fresh browser: browserType.newContext: failed/);
});

test("the old-offer hold is watched for 60 s after the tab closes and only logged, never judged", async () => {
  const clock = () => {
    let t = 0;
    return { now: () => t, sleep: async (ms) => { t += ms; } };
  };
  const ok = { status: 200, error: "" };
  const inFlight = { status: 410, error: "a payment to this offer is in flight through the Proofdesk hub, so it is not on sale right now." };
  const withdrawn = { status: 410, error: "this offer has been withdrawn: a payment to it is held on a payment channel the Proofdesk hub closed" };
  const answers = (list) => {
    const asked = [];
    return { asked, read: async (base, pathname) => {
      asked.push(pathname);
      const next = list.length > 1 ? list.shift() : list[0];
      if (next instanceof Error) throw next;
      return next;
    } };
  };
  const held = answers([ok, ok, inFlight]);
  assert.deepEqual(await watchOldOffer("http://x", "chrono-1705-a", { ...held, ...clock() }), { goneAtMs: 4000, kind: "held", checks: 3, last: 410 });
  assert.deepEqual(held.asked, Array(3).fill("/api/offers/chrono-1705-a"));
  assert.equal((await watchOldOffer("http://x", "chrono-1705-a", { ...answers([withdrawn]), ...clock() })).kind, "withdrawn", "a withdrawal is told apart from a hold");
  const never = answers([ok]);
  const quiet = await watchOldOffer("http://x", "chrono-1705-a", { ...never, ...clock() });
  assert.deepEqual(quiet, { goneAtMs: null, kind: null, checks: 31, last: 200 }, "polled every 2 s for 60 s, then gave up without failing");
  const broken = answers([new Error("socket hang up"), inFlight]);
  assert.deepEqual(await watchOldOffer("http://x", "chrono-1705-a", { ...broken, ...clock() }), { goneAtMs: 2000, kind: "held", checks: 2, last: 410 }, "an error is recorded, never thrown");
  assert.equal(offerHoldLine({ goneAtMs: 4000, kind: "held", checks: 3, last: 410 }), "; old offer GET 410 (held) 4 s after the tab closed (observation)");
  assert.match(offerHoldLine(quiet), /not 410 within 60 s .* last 200 after 31 checks \(observation, unproven hold\)/);
  assert.equal(offerHoldLine(undefined), "");
});


test("the closed-channel browser's page reloaded onto another offer must log no Fiber route-build line for 15 s; other lines and earlier ones are not counted here", async () => {
  const probing = await runClosedRow({ otherLogs: [...routeLogs, "an unrelated console line"] });
  assert.equal(probing.result.recovery.otherOffer.routeLines, routeLogs.length);
  assert.throws(() => judgeRecovery(closedExit({ second: probing.out.second, otherOffer: probing.result.recovery.otherOffer,
    after: probing.result.recovery.after, withdrawn: probing.result.recovery.withdrawn })), /logged 5 Fiber route-build line\(s\) within 15 s of the reload/);
  const quiet = await runClosedRow({ otherLogs: ["an unrelated console line"] });
  assert.equal(quiet.result.recovery.otherOffer.routeLines, 0, "a line of another shape counts as a route-build line");
  assert.ok(quiet.result.consoleErrors.includes("an unrelated console line"), "the other line still reaches the console rule");
  const earlier = await runClosedRow({ earlierLogs: routeLogs });
  assert.equal(earlier.result.recovery.otherOffer.routeLines, 0, "lines logged before the reload were counted");
  const skipped = await runClosedRow({ open: 0 });
  assert.ok(!skipped.resumed.calls.some(([step]) => step === "wait"), "a skipped check still waited");
});
