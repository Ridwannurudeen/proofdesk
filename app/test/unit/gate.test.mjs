import test from "node:test";
import assert from "node:assert/strict";
import { gateTargets, runSpendStage, summary } from "../e2e/gate-journey.mjs";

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
