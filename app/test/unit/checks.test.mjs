import test from "node:test";
import assert from "node:assert/strict";
import { checkInvoice, checkJournal, checkReceipt, invoiceFields, allPass } from "../../web/js/checks.js";

const H = "ab".repeat(32);
const payee = "02" + "cd".repeat(32);
const journal = { H, E: "03" + "11".repeat(32), M: "02" + "22".repeat(32), challenge_sha256: "33".repeat(32), payee, tag: "44".repeat(32), C: "55".repeat(1024) };
const now = Date.UTC(2026, 11, 15);

function parsed({ hash = H, amount = "0x5f5e100", currency = "Fibt", algo = "sha256", pk = payee, ts = now - 60000, expiry = "0xe10" } = {}) {
  const attrs = [];
  if (algo != null) attrs.push({ hash_algorithm: algo });
  if (pk != null) attrs.push({ payee_public_key: pk });
  if (expiry != null) attrs.push({ expiry_time: expiry });
  return { invoice: { currency, amount, data: { timestamp: "0x" + ts.toString(16), payment_hash: "0x" + hash, attrs } } };
}

const failing = (rows) => rows.filter((r) => !r.ok).map((r) => r.id);

test("a genuine invoice passes every check", () => {
  const rows = checkInvoice(invoiceFields(parsed()), journal, 100000000, now);
  assert.deepEqual(failing(rows), []);
  assert.ok(allPass(rows));
});

test("each altered invoice field is caught", () => {
  assert.deepEqual(failing(checkInvoice(invoiceFields(parsed({ hash: "ee".repeat(32) })), journal, 100000000, now)), ["payment_hash"]);
  assert.deepEqual(failing(checkInvoice(invoiceFields(parsed({ amount: "0x5f5e101" })), journal, 100000000, now)), ["amount"]);
  assert.deepEqual(failing(checkInvoice(invoiceFields(parsed({ currency: "Fibb" })), journal, 100000000, now)), ["network"]);
  assert.deepEqual(failing(checkInvoice(invoiceFields(parsed({ algo: "ckb_hash" })), journal, 100000000, now)), ["hash_algorithm"]);
  assert.deepEqual(failing(checkInvoice(invoiceFields(parsed({ algo: null })), journal, 100000000, now)), ["hash_algorithm"]);
  assert.deepEqual(failing(checkInvoice(invoiceFields(parsed({ pk: "03" + "cd".repeat(32) })), journal, 100000000, now)), ["payee"]);
  assert.deepEqual(failing(checkInvoice(invoiceFields(parsed({ pk: null })), journal, 100000000, now)), ["payee"]);
  assert.deepEqual(failing(checkInvoice(invoiceFields(parsed({ ts: now - 7200000 })), journal, 100000000, now)), ["expiry"]);
});

test("price given as a string compares as shannons", () => {
  assert.ok(allPass(checkInvoice(invoiceFields(parsed()), journal, "100000000", now)));
});

test("journal must name the challenge file and the maintainer", () => {
  const K = "02" + "22".repeat(32);
  assert.deepEqual(failing(checkJournal(journal, "33".repeat(32), "0x02" + "22".repeat(32), K)), []);
  assert.deepEqual(failing(checkJournal(journal, "34".repeat(32), K, K)), ["challenge"]);
  assert.deepEqual(failing(checkJournal(journal, "33".repeat(32), "03" + "22".repeat(32), K)), ["maintainer"]);
  assert.deepEqual(failing(checkJournal(null, "33".repeat(32), K, K)), ["challenge", "maintainer"]);
});

test("an unverified receipt fails and blocks everything", () => {
  const rows = [...checkReceipt(null, "bad seal", "aa"), ...checkJournal(null, "x", "y"), ...checkInvoice(invoiceFields(parsed()), null, 1, now)];
  assert.equal(allPass(rows), false);
  assert.ok(failing(rows).includes("receipt"));
  assert.ok(failing(rows).includes("payment_hash"));
});
