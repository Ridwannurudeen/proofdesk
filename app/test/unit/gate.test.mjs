import test from "node:test";
import assert from "node:assert/strict";
import { gateTargets, inFlight, judgeRecovery, runSpendStage, setAsideNotFoundLogs, setAsideReadinessLogs, summary } from "../e2e/gate-journey.mjs";

const online = { researcherOnline: true };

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
