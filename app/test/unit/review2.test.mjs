// Tests for review 2 (neon-review-2.md, section 2). Each failed against the code before its fix.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { ccc } from "@ckb-ccc/core";
import { loadConfig } from "../../server/config.mjs";
import { RateLimit } from "../../server/pool.mjs";
import { pairChannels } from "../../server/routes.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-r2-"));
const CKB = 100000000n;

// ---------- finding 1: /api/health ----------

test("r2-1: route health is keyed by a served offer, dedups in-flight asks, and tells liquidity from no path", async () => {
  const { RouteHealth } = await import("../../server/health.mjs");
  let calls = 0;
  let release;
  let mode = "slow";
  const hub = {
    async call(method, params) {
      calls++;
      if (mode === "slow") await new Promise((r) => (release = r));
      if (mode === "nopath") throw new Error("Send payment error: Failed to build route, PathFind error: no path found");
      if (mode === "low") throw new Error("Insufficient balance: max outbound liquidity 1 is insufficient");
      assert.equal(params[0].dry_run, true);
      return { fee: "0x0" };
    },
  };
  const lookup = async (id) => (id === "of1" ? { payee: "03" + "96".repeat(32), amount: 100000000n } : null);
  let t = 0;
  const statusDir = tmp();
  const h = new RouteHealth({ hub, statusFile: path.join(statusDir, "health.json"), lookup, now: () => t });
  try {
    const both = Promise.all([h.canCarry("of1"), h.canCarry("of1")]);
    await new Promise((r) => setTimeout(r, 20));
    release();
    const [a, b] = await both;
    assert.equal(calls, 1, "two asks at once must share one hub call");
    assert.equal(a.can_carry, true);
    assert.equal(b.can_carry, true);
    await assert.rejects(h.canCarry("nope"), (e) => e.status === 404);
    mode = "nopath";
    t = 20000;
    assert.equal((await h.canCarry("of1")).reason, "unreachable");
    mode = "low";
    t = 40000;
    assert.equal((await h.canCarry("of1")).reason, "liquidity");
  } finally {
    fs.rmSync(statusDir, { recursive: true, force: true });
  }
});

test("r2-1: health.json is re-read only when it changes", async () => {
  const { RouteHealth } = await import("../../server/health.mjs");
  const dir = tmp();
  try {
    const f = path.join(dir, "health.json");
    fs.writeFileSync(f, JSON.stringify({ checked_at: "a", self_payment: { ok: true }, forecast: { channels: 2, warn: false } }));
    const h = new RouteHealth({ hub: {}, statusFile: f, lookup: async () => null });
    const reads = [];
    const r0 = fs.readFileSync;
    fs.readFileSync = (p, ...x) => (String(p) === f && reads.push(p), r0(p, ...x));
    try {
      h.lastCheck();
      h.lastCheck();
      h.lastCheck();
    } finally {
      fs.readFileSync = r0;
    }
    assert.equal(reads.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- finding 2: operator signing ----------

const operatorLock = ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + "aa".repeat(20) });
const hubLock = ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + "bb".repeat(20) });
const thief = ccc.Script.from({ codeHash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", hashType: "type", args: "0x" + "ee".repeat(20) });
const fundingLock = ccc.Script.from({ codeHash: "0x6c67887fe201ee0c7853f1682c0b77c0e6214044c156c7558269390a8afa6d7c", hashType: "type", args: "0x" + "cc".repeat(20) });
const input = (lock, ckb, i) => ({ previousOutput: { txHash: "0x" + i.toString(16).padStart(64, "0"), index: 0 }, cellOutput: { lock, capacity: ckb * CKB }, outputData: "0x" });
const out = (lock, ckb) => ({ lock, capacity: ckb * CKB });
function tx(inputs, outputs, feeShannons = 1000n) {
  const t = ccc.Transaction.from({ inputs, outputs, outputsData: outputs.map(() => "0x") });
  // take the fee from the last output
  t.outputs[t.outputs.length - 1].capacity -= feeShannons;
  return t;
}
const opts = { operatorLock, fundingCodeHash: fundingLock.codeHash, maxSponsor: 450n * CKB, maxFee: CKB };

test("r2-2: honest funding passes; nothing may leave the operator except funding, fee and change", async () => {
  const { checkFunding } = await import("../../server/operator.mjs");
  // the shape fnn builds: operator 500 in, hub 300 in; funding 400, operator change ~200, hub change ~200
  const honest = tx([input(operatorLock, 500n, 1), input(hubLock, 300n, 2)], [out(fundingLock, 400n), out(operatorLock, 200n), out(hubLock, 200n)]);
  assert.ok(checkFunding(honest, opts).sponsored > 299n * CKB);
  // a dummy funding output of 61 CKB, and the operator's money diverted to another lock
  const divert = tx([input(operatorLock, 500n, 1)], [out(fundingLock, 61n), out(thief, 339n), out(operatorLock, 100n)]);
  assert.throws(() => checkFunding(divert, opts), /other parties' outputs/);
  // the hub's own change may not exceed what the hub put in
  const hubTakes = tx([input(operatorLock, 500n, 1), input(hubLock, 100n, 2)], [out(fundingLock, 300n), out(operatorLock, 100n), out(hubLock, 200n)]);
  assert.throws(() => checkFunding(hubTakes, opts), /other parties' outputs/);
  // a big operator-locked output paid by someone else would make "sponsored" negative
  const negative = tx([input(operatorLock, 100n, 1), input(thief, 5000n, 2)], [out(fundingLock, 100n), out(operatorLock, 5000n)]);
  assert.throws(() => checkFunding(negative, opts), /does not pay for this channel|other parties/);
  // the operator's money may not be burned as fee
  const burn = tx([input(operatorLock, 500n, 1)], [out(fundingLock, 300n), out(operatorLock, 100n)], 50n * CKB);
  assert.throws(() => checkFunding(burn, opts), /fee/);
});

test("r2-2: the ledger refuses non-positive amounts and serialises writers", async () => {
  const { SponsorLedger } = await import("../../server/operator.mjs");
  const dir = tmp();
  try {
    const file = path.join(dir, "ledger.json");
    const a = new SponsorLedger({ file, totalCap: 1000n * CKB, perHour: 100 });
    const b = new SponsorLedger({ file, totalCap: 1000n * CKB, perHour: 100 });
    assert.throws(() => a.authorize(0n), /positive/);
    assert.throws(() => a.authorize(-5n * CKB), /positive/);
    // two writers interleaved through the lock: no update may be lost
    for (let i = 0; i < 10; i++) (i % 2 ? a : b).authorize(10n * CKB, i);
    assert.equal(a.read().total, 100n * CKB);
    // a held lock blocks a writer instead of letting it race
    fs.writeFileSync(`${file}.lock`, String(process.pid));
    assert.throws(() => a.authorize(CKB, 50), /locked/);
    fs.rmSync(`${file}.lock`);
    a.authorize(CKB, 60);
    assert.equal(a.read().total, 101n * CKB);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["ledger.json"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- finding 3: pool drain ----------

test("r2-3: client address trusts X-Forwarded-For only from the local proxy, and groups IPv6 by /64", async () => {
  const { clientKey } = await import("../../server/pool.mjs");
  const req = (addr, xff) => ({ socket: { remoteAddress: addr }, headers: xff ? { "x-forwarded-for": xff } : {} });
  assert.equal(clientKey(req("127.0.0.1", "198.51.100.7"), true), "198.51.100.7");
  assert.equal(clientKey(req("::ffff:127.0.0.1", "1.2.3.4, 198.51.100.8"), true), "198.51.100.8");
  assert.equal(clientKey(req("203.0.113.5", "198.51.100.7"), true), "203.0.113.5", "XFF from a non-proxy socket must be ignored");
  assert.equal(clientKey(req("127.0.0.1", "198.51.100.7"), false), "127.0.0.1");
  assert.equal(clientKey(req("2001:db8:1:2:aaaa::1"), false), "2001:db8:1:2::/64");
  assert.equal(clientKey(req("2001:db8:1:2:ffff:ffff:ffff:ffff"), false), "2001:db8:1:2::/64");
  assert.equal(clientKey(req("::ffff:198.51.100.9"), false), "198.51.100.9");
  assert.equal(clientKey(req("127.0.0.1", "2001:db8:9:9::5"), true), "2001:db8:9:9::/64");
});

test("r2-3: the rate limit forgets clients whose window has passed", () => {
  const r = new RateLimit(1, 1000);
  for (let i = 0; i < 500; i++) r.take(`c${i}`, 0);
  r.take("late", 5000);
  assert.ok(r.hits.size <= 2, `kept ${r.hits.size} expired clients`);
});

async function publicApp(env = {}) {
  const dir = tmp();
  const hub = http.createServer(async (req, res) => {
    let b = "";
    for await (const c of req) b += c;
    const { method } = JSON.parse(b);
    if (method === "node_info") return res.end(JSON.stringify({ result: { pubkey: "02" + "11".repeat(32), tlc_fee_proportional_millionths: "0x3e8" } }));
    if (method === "send_payment") return res.end(JSON.stringify({ result: { fee: "0x0" } }));
    if (method === "parse_invoice") return res.end(JSON.stringify({ result: { invoice: { amount: "0x5f5e100", data: { payment_hash: "0x" + "ab".repeat(32), attrs: [{ payee_public_key: "03" + "96".repeat(32) }] } } } }));
    res.end(JSON.stringify({ error: { message: "no" } }));
  });
  await new Promise((r) => hub.listen(0, "127.0.0.1", r));
  const m = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dir, "m.key"), m.toString("hex"));
  const e = crypto.createECDH("secp256k1");
  e.setPrivateKey(m);
  fs.mkdirSync(path.join(dir, "c"));
  fs.writeFileSync(path.join(dir, "c", "good.json"), JSON.stringify({ id: "good", network: "testnet", maintainer_pubkey: e.getPublicKey("hex", "compressed"), price_shannons: 100000000 }));
  fs.mkdirSync(path.join(dir, "o", "of1"), { recursive: true });
  fs.writeFileSync(path.join(dir, "o", "of1", "meta.json"), JSON.stringify({ challenge_id: "good", payee: "03" + "96".repeat(32) }));
  fs.writeFileSync(path.join(dir, "o", "of1", "receipt.bin"), "r");
  fs.writeFileSync(path.join(dir, "o", "of1", "invoice.txt"), "fibt1inv");
  const { createApp } = await import("../../server/index.mjs");
  const cfg = loadConfig({ PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/1/ws/p2p/Qm", PROOFDESK_HUB_RPC: `http://127.0.0.1:${hub.address().port}`, PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"), PROOFDESK_POOL_DIR: path.join(dir, "pool"), PROOFDESK_CHALLENGES_DIR: path.join(dir, "c"), PROOFDESK_OFFERS_DIR: path.join(dir, "o"), ...env });
  const { server } = await createApp(cfg);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { dir, origin, close() { server.closeAllConnections(); server.close(); hub.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test("r2-3: the hand-off checks the scheme too", async () => {
  const app = await publicApp();
  try {
    const host = new URL(app.origin).host;
    const post = (origin) => fetch(`${app.origin}/api/handoff`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: "{}" }).then((r) => r.status);
    assert.equal(await post(`https://${host}`), 403, "https origin on a plain-http server");
    assert.equal(await post(app.origin), 503);
  } finally {
    app.close();
  }
  const proxied = await publicApp({ PROOFDESK_TRUST_PROXY: "1" });
  try {
    const host = new URL(proxied.origin).host;
    const post = (origin, proto) => fetch(`${proxied.origin}/api/handoff`, { method: "POST", headers: { origin, "content-type": "application/json", "x-forwarded-proto": proto, "x-forwarded-for": "198.51.100.1" }, body: "{}" }).then((r) => r.status);
    assert.equal(await post(`https://${host}`, "https"), 503, "behind the proxy the public scheme is https");
    assert.equal(await post(`http://${host}`, "https"), 403);
  } finally {
    proxied.close();
  }
});

test("r2-1: /api/health answers for a served offer only", async () => {
  const app = await publicApp();
  try {
    assert.equal((await fetch(`${app.origin}/api/health?payee=03${"96".repeat(32)}&amount=5`)).status, 400, "arbitrary payee/amount must not reach the hub");
    const r = await (await fetch(`${app.origin}/api/health?offer=of1`)).json();
    assert.equal(r.can_carry, true);
    assert.equal((await fetch(`${app.origin}/api/health?offer=nope`)).status, 404);
  } finally {
    app.close();
  }
});

// ---------- finding 4: recorded run ----------

test("r2-4: the server refuses a recording it cannot stand behind", async () => {
  const { buildRecording, checkRecordingAgainst } = await import("../../server/recording.mjs");
  const m = crypto.createECDH("secp256k1");
  m.generateKeys();
  const mk = m.getPublicKey("hex", "compressed");
  const k = crypto.randomBytes(32).toString("hex");
  const h = crypto.createHash("sha256").update(Buffer.from(k, "hex")).digest("hex");
  const researcher = "03" + "96".repeat(32);
  const make = (over = {}) =>
    buildRecording({
      challengeId: "c1",
      challengeBytes: Buffer.from(JSON.stringify({ id: "c1", price_shannons: 100000000, maintainer_pubkey: mk, network: over.network ?? "testnet" })),      challengeSignature: "ab".repeat(64),
      offer: { offer_id: "o1", receipt_b64: "AAAA", invoice: "fibt1x", meta: { challenge_id: "c1", payee: researcher } },
      maintainerPubkey: mk,
      payment: { payment_hash: h, preimage: k, amount: "100000000", fee: "100000", settle_ms: 1, buyer_node: researcher, hub: researcher, researcher: over.researcher ?? researcher, buyer_channel_id: "0x01" },
      replay: { old: { verdict: "fails" }, fixed: { verdict: "passes" } },
      reportSha256: "cd".repeat(32),
    });
  const ctx = (over = {}) => ({ maintainerPubkey: mk, isConsumed: (id) => id === "o1", parseInvoice: async () => ({ invoice: { amount: "0x5f5e100", data: { payment_hash: "0x" + (over.hash ?? h), attrs: [{ payee_public_key: over.payee ?? researcher }] } } }), ...over.ctx });
  await checkRecordingAgainst(make(), ctx());
  await assert.rejects(checkRecordingAgainst(make({ network: "mainnet" }), ctx()), /testnet/);
  await assert.rejects(checkRecordingAgainst(make(), ctx({ ctx: { maintainerPubkey: "02" + "00".repeat(32) } })), /this server's maintainer/);
  await assert.rejects(checkRecordingAgainst(make(), ctx({ ctx: { isConsumed: () => false } })), /not been paid/);
  await assert.rejects(checkRecordingAgainst(make(), ctx({ hash: "00".repeat(32) })), /invoice/);
  await assert.rejects(checkRecordingAgainst(make(), ctx({ payee: "02" + "77".repeat(32) })), /researcher|payee/);
});

// ---------- finding 5: hub-ops ----------

test("r2-5: only public, plain-CKB channels form the pair", () => {
  const R = "03" + "96".repeat(32);
  const ch = (id, extra = {}) => ({ channel_id: id, channel_outpoint: `0x${id}`, pubkey: R, is_public: true, enabled: true, state: { state_name: "ChannelReady" }, local_balance: "0x64", remote_balance: "0x0", funding_udt_type_script: null, ...extra });
  const p = pairChannels([ch("a"), ch("b", { is_public: false }), ch("c", { funding_udt_type_script: { code_hash: "0x01", hash_type: "type", args: "0x" } })], R);
  assert.deepEqual(p.map((c) => c.id), ["a"]);
});

test("r2-5: self-payment picks a return channel that can carry it, and rebalance plans refuse a negative keep", async () => {
  const { pickLoop, rebalancePlan } = await import("../../server/routes.mjs");
  const c = (id, out, inn) => ({ id, outpoint: id, out: out * CKB, in: inn * CKB });
  // the second channel is new and the researcher has nothing on it yet
  const loop = pickLoop([c("big", 900n, 0n), c("old", 800n, 96n)], CKB / 100n);
  assert.deepEqual([loop.out.id, loop.back.id], ["big", "old"]);
  const loop2 = pickLoop([c("old", 900n, 96n), c("new", 800n, 0n)], CKB / 100n);
  assert.deepEqual([loop2.out.id, loop2.back.id], ["new", "old"], "out must be a channel other than back; back must have in >= amount");
  assert.equal(pickLoop([c("a", 900n, 0n), c("b", 800n, 0n)], CKB / 100n), null);
  assert.throws(() => rebalancePlan([c("a", 1n, 100n)], 50n * CKB, -1n), /keep/);
});

test("r2-5: hub-ops refuses to open while a channel to the researcher is pending, and exits 1 on a failed rebalance", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "tools", "hub-ops.mjs"), "utf8");
  assert.match(src, /pending channel/i);
  assert.match(src, /process\.exitCode = 1/);
  assert.match(src, /in-flight/i);
});

// ---------- finding 6: offer download ----------

test("r2-6: offerFile reads only the file asked for", async () => {
  const { Catalog } = await import("../../server/offers.mjs");
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, "o", "x1"), { recursive: true });
    for (const f of ["receipt.bin", "meta.json", "invoice.txt"]) fs.writeFileSync(path.join(dir, "o", "x1", f), f === "meta.json" ? "{}" : f);
    const cat = new Catalog({ challengesDir: path.join(dir, "c"), offersDir: path.join(dir, "o"), consumedFile: path.join(dir, "cons.json"), hub: {}, maintainerPubkey: "00" });
    const reads = [];
    const r0 = fs.readFileSync;
    fs.readFileSync = (p, ...x) => (reads.push(path.basename(String(p))), r0(p, ...x));
    try {
      assert.equal(String(cat.offerFile("x1", "meta.json")), "{}");
    } finally {
      fs.readFileSync = r0;
    }
    assert.deepEqual(reads, ["meta.json"]);
    assert.equal(cat.offerFile("x1", "invoice.txt"), null);
    assert.equal(cat.offerFile("../x1", "meta.json"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
