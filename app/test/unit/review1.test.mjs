// Tests for the fixes from review 1 (docs/SPEC.md "Changes after review 1"). Each test was
// written to fail against the code as it stood before the fix.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { ccc } from "@ckb-ccc/core";
import * as checks from "../../web/js/checks.js";
import * as purchases from "../../web/js/purchases.js";
import * as util from "../../web/js/util.js";
import { wsOriginOf, loadConfig } from "../../server/config.mjs";
import { Pool } from "../../server/pool.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-r1-"));

// ---------- finding 1: operator signing ----------

const operatorLock = ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + "aa".repeat(20) });
const hubLock = ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + "bb".repeat(20) });
const fundingLock = ccc.Script.from({ codeHash: "0x6c67887fe201ee0c7853f1682c0b77c0e6214044c156c7558269390a8afa6d7c", hashType: "type", args: "0x" + "cc".repeat(20) });
const someType = ccc.Script.from({ codeHash: "0x" + "dd".repeat(32), hashType: "type", args: "0x01" });
const CKB = 100000000n;

// A resolved funding tx: inputs carry cellOutput and outputData as completeExtraInfos sets them.
function fundingTx({ opIn = 400n, opType = null, opData = "0x", fund = 300n, fundType = null, fundCount = 1, change = 99n, changeType = null, changeData = "0x" } = {}) {
  const tx = ccc.Transaction.from({
    inputs: [
      { previousOutput: { txHash: "0x" + "01".repeat(32), index: 0 }, cellOutput: { lock: operatorLock, capacity: opIn * CKB, type: opType }, outputData: opData },
      { previousOutput: { txHash: "0x" + "02".repeat(32), index: 0 }, cellOutput: { lock: hubLock, capacity: 200n * CKB }, outputData: "0x" },
    ],
    outputs: [
      ...Array.from({ length: fundCount }, () => ({ lock: fundingLock, capacity: (fund + 100n) * CKB, type: fundType })),
      { lock: operatorLock, capacity: change * CKB, type: changeType },
      { lock: hubLock, capacity: 100n * CKB }, // fee: 600 in - 599 out = 1 CKB (the fee cap)
    ],
    outputsData: [...Array.from({ length: fundCount }, () => "0x"), changeData, "0x"],
  });
  return tx;
}

test("finding 1: operator signing checks inputs, change, the funding output, caps and rate", async () => {
  const { checkFunding, SponsorLedger } = await import("../../server/operator.mjs");
  const ok = (o) => checkFunding(fundingTx(o), { operatorLock, fundingCodeHash: fundingLock.codeHash, maxSponsor: 350n * CKB });
  assert.equal(ok({}).sponsored, 301n * CKB);
  assert.throws(() => ok({ opType: someType }), /type script/);
  assert.throws(() => ok({ opData: "0x00" }), /data/);
  assert.throws(() => ok({ changeType: someType }), /type script/);
  assert.throws(() => ok({ changeData: "0x01" }), /data/);
  assert.throws(() => ok({ fundCount: 0 }), /exactly one/);
  assert.throws(() => ok({ fundCount: 2, change: 0n }), /exactly one/);
  assert.throws(() => ok({ fundType: someType }), /funding output/);
  assert.throws(() => ok({ fund: 400n, opIn: 500n }), /over the per-channel limit/);

  const dir = tmp();
  try {
    const ledger = new SponsorLedger({ file: path.join(dir, "ledger.json"), totalCap: 700n * CKB, perHour: 2 });
    ledger.authorize(300n * CKB, 0);
    ledger.authorize(300n * CKB, 1000);
    assert.throws(() => ledger.authorize(1n * CKB, 2000), /rate limit/);
    const again = new SponsorLedger({ file: path.join(dir, "ledger.json"), totalCap: 700n * CKB, perHour: 5 });
    assert.throws(() => again.authorize(200n * CKB, 4000000), /total sponsorship cap/, "the total persists across restarts");
    again.authorize(100n * CKB, 4000000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("finding 1: the public server config needs no operator key and has no admin routes", () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, "m.key"), crypto.randomBytes(32).toString("hex"));
    const cfg = loadConfig({ PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/8238/ws/p2p/Qm", PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"), PROOFDESK_POOL_DIR: path.join(dir, "pool") });
    assert.equal(cfg.operatorKeyFile, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- finding 2: buyer's own key, challenge id and network ----------

test("finding 2: journal M must equal the buyer's own key too; challenge id and network checked", () => {
  const j = { challenge_sha256: "33".repeat(32), M: "02" + "22".repeat(32) };
  const bad = (rows) => rows.filter((r) => !r.ok).map((r) => r.id);
  assert.deepEqual(bad(checks.checkJournal(j, "33".repeat(32), "02" + "22".repeat(32), "02" + "22".repeat(32))), []);
  assert.deepEqual(bad(checks.checkJournal(j, "33".repeat(32), "02" + "22".repeat(32), "03" + "99".repeat(32))), ["maintainer"]);
  assert.deepEqual(bad(checks.checkChallenge({ id: "a", network: "testnet" }, "a")), []);
  assert.deepEqual(bad(checks.checkChallenge({ id: "b", network: "testnet" }, "a")), ["challenge_id"]);
  assert.deepEqual(bad(checks.checkChallenge({ id: "a", network: "mainnet" }, "a")), ["challenge_network"]);
});

// ---------- finding 3: UDT, duplicated attributes, missing expiry ----------

function parsed(attrs, extra = {}) {
  return { invoice: { currency: "Fibt", amount: "0x5f5e100", data: { timestamp: "0x" + Date.now().toString(16), payment_hash: "0x" + "ab".repeat(32), attrs }, ...extra } };
}
const base = () => [{ hash_algorithm: "sha256" }, { payee_public_key: "02" + "cd".repeat(32) }, { expiry_time: "0xe10" }];
const J = { H: "ab".repeat(32), payee: "02" + "cd".repeat(32) };
const failing = (p) => checks.checkInvoice(checks.invoiceFields(p), J, 100000000).filter((r) => !r.ok).map((r) => r.id);

test("finding 3: UDT invoices, duplicated attributes and a missing expiry are rejected", () => {
  assert.deepEqual(failing(parsed(base())), []);
  assert.ok(failing(parsed([...base(), { udt_script: "0x" + "55".repeat(40) }])).includes("udt"));
  assert.ok(failing(parsed([...base(), { payee_public_key: "03" + "ee".repeat(32) }])).includes("duplicates"));
  assert.ok(failing(parsed([...base(), { hash_algorithm: "ckb_hash" }])).includes("duplicates"));
  assert.ok(failing(parsed(base().filter((a) => !("expiry_time" in a)))).includes("expiry"));
});

// ---------- finding 4: one purchase per payment hash and per challenge ----------

class MemoryStorage {
  m = new Map();
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}

test("finding 4: no second purchase for a payment hash, nor while the challenge has an open or settled one", () => {
  const s = new MemoryStorage();
  const o = { offer_id: "o1", challenge_id: "c1", payment_hash: "ab".repeat(32), invoice: "i", route: "browser" };
  purchases.begin(s, o);
  assert.throws(() => purchases.begin(s, { ...o, offer_id: "o2", challenge_id: "c2" }), /payment hash/);
  assert.throws(() => purchases.begin(s, { ...o, offer_id: "o3", payment_hash: "cd".repeat(32) }), /challenge/);
  assert.equal(purchases.blocking(s, "c1").offer_id, "o1");
  purchases.update(s, "o1", { state: "settled", preimage: "11".repeat(32) });
  assert.throws(() => purchases.begin(s, { ...o, offer_id: "o4", payment_hash: "ef".repeat(32) }), /challenge/);
  assert.equal(purchases.blocking(s, "c1").offer_id, "o1");
  // a failed purchase does not block a fresh offer
  const t = new MemoryStorage();
  purchases.begin(t, o);
  purchases.update(t, "o1", { state: "failed" });
  assert.equal(purchases.blocking(t, "c1"), null);
  purchases.begin(t, { ...o, offer_id: "o5", payment_hash: "cd".repeat(32) });
});

// ---------- finding 7 (app parts) ----------

test("finding 7: the pool renames an entry before reading it", () => {
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, "ready"));
    fs.mkdirSync(path.join(dir, "handed"));
    const pool = new Pool(dir);
    pool.add({}, { keys: "k", dbs: [] });
    const calls = [];
    const r0 = fs.readFileSync;
    const n0 = fs.renameSync;
    fs.readFileSync = (f, ...a) => (calls.push(`read ${path.basename(path.dirname(f))}`), r0(f, ...a));
    fs.renameSync = (a, b) => (calls.push("rename"), n0(a, b));
    try {
      assert.ok(pool.claim());
    } finally {
      fs.readFileSync = r0;
      fs.renameSync = n0;
    }
    assert.deepEqual(calls, ["rename", "read handed"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A stand-in for the hub's RPC (test only).
async function fakeHub() {
  const srv = http.createServer(async (req, res) => {
    let b = "";
    for await (const c of req) b += c;
    const { method } = JSON.parse(b);
    if (method === "node_info") return res.end(JSON.stringify({ result: { pubkey: "02" + "11".repeat(32), tlc_fee_proportional_millionths: "0x3e8" } }));
    res.end(JSON.stringify({ error: { message: `secret internal detail ${method}` } }));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return srv;
}

async function publicApp(env = {}) {
  const dir = tmp();
  const hub = await fakeHub();
  const m = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dir, "m.key"), m.toString("hex"));
  const e = crypto.createECDH("secp256k1");
  e.setPrivateKey(m);
  fs.mkdirSync(path.join(dir, "challenges"));
  fs.mkdirSync(path.join(dir, "offers", "of1"), { recursive: true });
  const ch = (id, pk) => fs.writeFileSync(path.join(dir, "challenges", `${id}.json`), JSON.stringify({ id, network: "testnet", maintainer_pubkey: pk, price_shannons: 1 }));
  ch("good", e.getPublicKey("hex", "compressed"));
  ch("otherkey", "03" + "77".repeat(32));
  fs.writeFileSync(path.join(dir, "offers", "of1", "meta.json"), JSON.stringify({ challenge_id: "good", payee: "02" }));
  fs.writeFileSync(path.join(dir, "offers", "of1", "receipt.bin"), "r");
  fs.writeFileSync(path.join(dir, "offers", "of1", "invoice.txt"), "inv");
  const { createApp } = await import("../../server/index.mjs");
  const cfg = loadConfig({
    PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/8238/ws/p2p/Qm",
    PROOFDESK_HUB_RPC: `http://127.0.0.1:${hub.address().port}`,
    PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"),
    PROOFDESK_OPERATOR_KEY_FILE: path.join(dir, "m.key"),
    PROOFDESK_POOL_DIR: path.join(dir, "pool"),
    PROOFDESK_CHALLENGES_DIR: path.join(dir, "challenges"),
    PROOFDESK_OFFERS_DIR: path.join(dir, "offers"),
    PROOFDESK_ADMIN_TOKEN: "t".repeat(32),
    ...env,
  });
  const { server } = await createApp(cfg);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    async close() {
      server.closeAllConnections();
      server.close();
      hub.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("finding 1/7: public server has no admin routes, hides 5xx details, guards the hand-off", async () => {
  const app = await publicApp();
  try {
    const auth = { authorization: `Bearer ${"t".repeat(32)}` };
    assert.equal((await fetch(`${app.origin}/api/admin/config`, { headers: auth })).status, 404, "admin config reachable on the public server");
    assert.equal((await fetch(`${app.origin}/api/admin/sign`, { method: "POST", headers: auth, body: "{}" })).status, 404);
    // 5xx: the hub's error text must not reach the visitor
    const r = await fetch(`${app.origin}/api/offers/of1/settled`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preimage: "00".repeat(32) }) });
    assert.equal(r.status, 500);
    assert.doesNotMatch(JSON.stringify(await r.json()), /secret internal detail/);
    // hand-off: refused cross-site or without JSON, allowed same-origin (503: pool empty)
    const post = (headers) => fetch(`${app.origin}/api/handoff`, { method: "POST", headers, body: "{}" }).then((x) => x.status);
    assert.equal(await post({}), 403, "no Origin header");
    assert.equal(await post({ origin: "https://evil.example", "content-type": "application/json" }), 403, "cross-site");
    assert.equal(await post({ origin: app.origin, "content-type": "text/plain" }), 403, "not JSON (a no-cors form post)");
    assert.equal(await post({ origin: app.origin, "content-type": "application/json" }), 503);
    // challenges sealed to another maintainer key are not served
    const list = await (await fetch(`${app.origin}/api/challenges`)).json();
    assert.deepEqual(list.map((c) => c.id), ["good"]);
    assert.equal((await fetch(`${app.origin}/api/challenges/otherkey/file`)).status, 404);
  } finally {
    await app.close();
  }
});

test("finding 7: behind a trusted proxy each client gets its own hand-off bucket", async () => {
  const app = await publicApp({ PROOFDESK_TRUST_PROXY: "1", PROOFDESK_HANDOFFS_PER_IP_HOUR: "1" });
  try {
    const post = (ip) => fetch(`${app.origin}/api/handoff`, { method: "POST", headers: { origin: app.origin, "content-type": "application/json", "x-forwarded-for": ip, "x-forwarded-proto": "http" }, body: "{}" }).then((x) => x.status);
    assert.equal(await post("198.51.100.1"), 503);
    assert.equal(await post("198.51.100.1"), 429);
    assert.equal(await post("198.51.100.2"), 503, "a different client shares the bucket");
  } finally {
    await app.close();
  }
});

// ---------- finding 8: rendering helpers ----------

test("finding 8: printable shows NUL-separated text", () => {
  const enc = new TextEncoder();
  const x = new Uint8Array(32);
  x.set(enc.encode("%Y-%m-%d"), 0);
  x.set(enc.encode("2025-01-01"), 9);
  assert.equal(util.printable(x), "%Y-%m-%d␀2025-01-01");
  assert.equal(util.printable(new Uint8Array([1, 2, 3])), null);
  assert.equal(util.printable(new Uint8Array(8)), null);
});

// ---------- finding 9: max fee and CSP host ----------

test("finding 9: max fee covers the hub's rate, never below the 0.5% default", () => {
  assert.equal(util.maxFeeShannons(100000000n, 1000), 500000n);
  assert.equal(util.maxFeeShannons(100000000n, 8000), 1600000n);
  assert.equal(util.maxFeeShannons(1n, 1000), 1n);
});

test("finding 9: hub WebSocket host cannot inject into the CSP", () => {
  assert.throws(() => wsOriginOf("/dns4/a;script-src *;/tcp/1/ws/p2p/Qm"));
  assert.throws(() => wsOriginOf("/dns4/a b/tcp/1/ws/p2p/Qm"));
  assert.equal(wsOriginOf("/ip6/::1/tcp/8238/ws/p2p/Qm"), "ws://[::1]:8238");
});
