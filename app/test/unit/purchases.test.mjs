import test from "node:test";
import assert from "node:assert/strict";
import * as purchases from "../../web/js/purchases.js";

class MemoryStorage {
  m = new Map();
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}

const offer = { offer_id: "o1", challenge_id: "c1", payment_hash: "ab".repeat(32), invoice: "fibt1...", route: "browser" };

test("an offer gets one purchase record, never a second", () => {
  const s = new MemoryStorage();
  purchases.begin(s, offer);
  assert.throws(() => purchases.begin(s, offer), /never sent/);
  for (const st of ["sent", "failed"]) purchases.update(s, "o1", { state: st });
  assert.throws(() => purchases.begin(s, offer), /never sent/);
  assert.deepEqual(purchases.closedOfferIds(s), ["o1"]);
});

test("states only move forward and settled is final", () => {
  const s = new MemoryStorage();
  purchases.begin(s, offer);
  purchases.update(s, "o1", { state: "sent" });
  assert.equal(purchases.update(s, "o1", { state: "intent" }).state, "sent");
  purchases.update(s, "o1", { state: "settled", preimage: "11".repeat(32) });
  assert.equal(purchases.update(s, "o1", { state: "failed" }).state, "settled");
  assert.equal(purchases.get(s, "o1").preimage, "11".repeat(32));
});

test("an earlier invalid opening value is still a paid purchase", () => {
  const s = new MemoryStorage();
  const rec = purchases.begin(s, offer);
  s.setItem("proofdesk.purchase.o1", JSON.stringify({ ...rec, state: "failed", error: "the returned key does not hash to H" }));
  assert.equal(purchases.get(s, "o1").state, "paid");
  assert.equal(purchases.blocking(s, "c1").offer_id, "o1");
  assert.deepEqual(purchases.open(s).map((r) => r.offer_id), ["o1"]);
  assert.equal(purchases.update(s, "o1", { state: "failed" }).state, "paid");
  assert.throws(() => purchases.begin(s, { ...offer, offer_id: "o2", payment_hash: "cd".repeat(32) }), /open or settled purchase/);
  assert.equal(purchases.update(s, "o1", { state: "settled" }).state, "settled");
});

test("open() lists what a reload must resume", () => {
  const s = new MemoryStorage();
  purchases.begin(s, offer);
  purchases.begin(s, { ...offer, offer_id: "o2", challenge_id: "c2", payment_hash: "cd".repeat(32) });
  purchases.update(s, "o2", { state: "sent" });
  purchases.begin(s, { ...offer, offer_id: "o3", challenge_id: "c3", payment_hash: "ef".repeat(32) });
  purchases.update(s, "o3", { state: "lost" });
  assert.deepEqual(purchases.open(s).map((r) => r.offer_id).sort(), ["o1", "o2"]);
});

test("begin() stores feeCap when given and omits it when absent", () => {
  const s = new MemoryStorage();
  const withCap = purchases.begin(s, { ...offer, feeCap: "500000" });
  assert.equal(withCap.feeCap, "500000");
  assert.equal(purchases.get(s, "o1").feeCap, "500000");
  const withoutCap = purchases.begin(s, { ...offer, offer_id: "o2", challenge_id: "c2", payment_hash: "cd".repeat(32) });
  assert.equal(withoutCap.feeCap, undefined);
});

test("abandon() only moves a sent record, which then never changes, resumes or blocks", () => {
  const s = new MemoryStorage();
  purchases.begin(s, offer);
  assert.equal(purchases.abandon(s, "o1"), null, "an intent is never abandoned");
  assert.equal(purchases.abandon(s, "missing"), null);
  purchases.update(s, "o1", { state: "sent" });
  const rec = purchases.abandon(s, "o1");
  assert.equal(rec.state, "abandoned");
  assert.ok(Date.parse(rec.abandoned_at) > 0);
  assert.equal(purchases.abandon(s, "o1"), null, "a second abandon writes nothing");
  for (const patch of [{ state: "paid" }, { state: "settled", preimage: "11".repeat(32) }, { state: "failed" }, { state: "sent" }, { slow: true }, { resends: 1 }]) {
    assert.equal(purchases.update(s, "o1", patch).state, "abandoned", JSON.stringify(patch));
  }
  assert.deepEqual(purchases.get(s, "o1"), rec);
  assert.deepEqual(purchases.open(s), []);
  assert.equal(purchases.blocking(s, "c1"), null);
  assert.deepEqual(purchases.closedOfferIds(s), ["o1"]);
  assert.throws(() => purchases.begin(s, offer), /never sent/);
  assert.throws(() => purchases.begin(s, { ...offer, offer_id: "o2" }), /payment hash already/);
  assert.equal(purchases.begin(s, { ...offer, offer_id: "o2", payment_hash: "cd".repeat(32) }).state, "intent", "a fresh offer of the same challenge can be bought");
  for (const st of ["settled", "failed", "paid"]) {
    const t = new MemoryStorage();
    purchases.begin(t, offer);
    purchases.update(t, "o1", { state: st });
    assert.equal(purchases.abandon(t, "o1"), null, st);
  }
  const t = new MemoryStorage();
  purchases.begin(t, offer);
  purchases.update(t, "o1", { state: "sent" });
  const closed = purchases.abandon(t, "o1", "channel_closed");
  assert.equal(closed.state, "abandoned");
  assert.equal(closed.reason, "channel_closed");
  assert.equal(purchases.get(t, "o1").reason, "channel_closed");
  assert.deepEqual(purchases.open(t), []);
  const idle = new MemoryStorage();
  purchases.begin(idle, offer);
  purchases.update(idle, "o1", { state: "sent" });
  assert.equal("reason" in purchases.abandon(idle, "o1", null), false, "an idle abandon keeps no reason");
});
