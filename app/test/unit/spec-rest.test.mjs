// Second channel pair, self-payment health check, liquidity forecast and rebalance plan,
// route health on the public server, and the recorded run.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { forecast, pairChannels, rebalancePlan } from "../../server/routes.mjs";
import { RouteHealth } from "../../server/health.mjs";
import { buildRecording, validateRecording } from "../../server/recording.mjs";
import { loadKey, sign as signChallenge } from "../../../challenges/sign.mjs";
import { loadConfig } from "../../server/config.mjs";
import { routeReason } from "../../web/js/route.js";

const CKB = 100000000n;
const R = "03" + "96".repeat(32);
const ch = (id, out, inn, extra = {}) => ({ channel_id: id, channel_outpoint: `0x${id}`, pubkey: R, is_public: true, enabled: true, state: { state_name: "ChannelReady" }, local_balance: "0x" + out.toString(16), remote_balance: "0x" + inn.toString(16), ...extra });

test("pair: only ready, enabled channels with the researcher, most outbound first", () => {
  const p = pairChannels([ch("a", 5n * CKB, 0n), ch("b", 9n * CKB, 0n), ch("c", 99n * CKB, 0n, { pubkey: "02" + "11".repeat(32) }), ch("d", 50n * CKB, 0n, { state: { state_name: "AwaitingChannelReady" } }), ch("e", 50n * CKB, 0n, { enabled: false })], R);
  assert.deepEqual(p.map((c) => c.id), ["b", "a"]);
});

test("forecast sees the end coming and flags a missing second pair", () => {
  const two = pairChannels([ch("a", 805n * CKB, 95n * CKB), ch("b", 900n * CKB, 0n)], R);
  const f = forecast(two, CKB, 20);
  assert.equal(f.salesLeft, 1705n);
  assert.equal(f.warn, false);
  const one = forecast(pairChannels([ch("a", 805n * CKB, 0n)], R), CKB, 20);
  assert.ok(one.warn && /two/.test(one.problems[0]));
  const low = forecast(two.map((c) => ({ ...c, out: 5n * CKB })), CKB, 20);
  assert.equal(low.salesLeft, 10n);
  assert.ok(low.warn && low.ok && low.problems.some((x) => /10 sale/.test(x)));
  const empty = forecast(two.map((c) => ({ ...c, out: CKB / 2n })), CKB, 20);
  assert.equal(empty.ok, false);
  assert.ok(empty.problems.some((x) => /no channel can carry/.test(x)));
});

test("rebalance plan: only channels under target, never more than the researcher can spend", () => {
  const p = pairChannels([ch("a", 800n * CKB, 100n * CKB), ch("b", 10n * CKB, 890n * CKB), ch("c", 20n * CKB, 30n * CKB)], R);
  const plan = rebalancePlan(p, 500n * CKB, 50n * CKB);
  assert.deepEqual(plan.map((c) => [c.id, c.send / CKB]), [["b", 490n]]);
  assert.deepEqual(rebalancePlan(p, 1000n * CKB, 50n * CKB).map((c) => [c.id, c.send / CKB]), [["a", 50n], ["b", 840n]]);
});

test("route health: dry run on the hub, liquidity and reachability told apart, cached", async () => {
  let calls = 0;
  let mode = "ok";
  const hub = {
    async call(method, params) {
      calls++;
      assert.equal(method, "send_payment");
      assert.equal(params[0].dry_run, true, "health must never send a real payment");
      assert.equal(params[0].keysend, true);
      if (mode === "ok") return { fee: "0x0" };
      if (mode === "low") throw new Error("Send payment error: Failed to build route, Insufficient balance: max outbound liquidity 80400000001 is insufficient");
      throw new Error("peer offline");
    },
  };
  let t = 0;
  const lookup = async (id) => (id === "of1" ? { payee: R, amount: 100000000n } : null);
  const h = new RouteHealth({ hub, statusFile: path.join(os.tmpdir(), "no-such-health.json"), lookup, now: () => t });
  assert.equal((await h.canCarry("of1")).can_carry, true);
  assert.equal((await h.canCarry("of1")).can_carry, true);
  assert.equal(calls, 1, "a second ask within 10 s must come from the cache");
  mode = "low";
  t = 20000;
  assert.deepEqual([(await h.canCarry("of1")).can_carry, (await h.canCarry("of1")).reason], [false, "liquidity"]);
  mode = "down";
  t = 40000;
  assert.equal((await h.canCarry("of1")).reason, "unreachable");
  await assert.rejects(h.canCarry("unknown"), (e) => e.status === 404);
  assert.equal(h.lastCheck(), null);
});

test("visitor message: honest about liquidity, silent when the route is fine or unknown", () => {
  assert.equal(routeReason({ can_carry: true }, 100000000n), null);
  assert.equal(routeReason({ can_carry: null }, 100000000n), null);
  assert.equal(routeReason(null, 100000000n), null);
  assert.match(routeReason({ can_carry: false, reason: "liquidity" }, 250000000n), /cannot carry 2\.5 CKB.*earlier sales.*No money moves/);
  assert.match(routeReason({ can_carry: false, reason: "unreachable" }, 1n), /cannot reach the researcher.*No money moves/);
});

// A recording built from consistent values (a test fixture; real ones come only from e2e).
// `priv` is the maintainer private key it is sealed to (random when omitted).
function fixture(priv = null) {
  const m = crypto.createECDH("secp256k1");
  if (priv) m.setPrivateKey(priv);
  else m.generateKeys();
  const mk = m.getPublicKey("hex", "compressed");
  const challengeBytes = Buffer.from(JSON.stringify({ id: "c1", price_shannons: 100000000, maintainer_pubkey: mk, network: "testnet" }));
  const k = crypto.randomBytes(32).toString("hex");
  const h = crypto.createHash("sha256").update(Buffer.from(k, "hex")).digest("hex");
  const pk = "02" + "ab".repeat(32);
  return buildRecording({
    challengeId: "c1",
    challengeBytes,
    challengeSignature: signChallenge(challengeBytes, loadKey(m.getPrivateKey("hex")).key),
    offer: { offer_id: "o1", receipt_b64: "AAAA", invoice: "fibt1...", meta: { challenge_id: "c1", payee: pk } },
    maintainerPubkey: mk,
    payment: { payment_hash: h, preimage: k, amount: "100000000", fee: "100000", settle_ms: 500, buyer_node: pk, hub: pk, researcher: pk, buyer_channel_id: "0x01" },
    replay: { old: { verdict: "fails", detail: "x" }, fixed: { verdict: "passes", detail: "y" } },
    reportSha256: "cd".repeat(32),
  });
}

test("recording: a consistent one validates; any inconsistency is refused", () => {
  validateRecording(fixture());
  const bad = (f, re) => {
    const r = fixture();
    f(r);
    assert.throws(() => validateRecording(r), re);
  };
  bad((r) => (r.kind = "other"), /kind/);
  bad((r) => (r.network = "mainnet"), /testnet/);
  bad((r) => (r.payment.preimage = "00".repeat(32)), /sha256\(preimage\)/);
  bad((r) => (r.payment.amount = "1"), /price/);
  bad((r) => (r.replay.fixed.verdict = "fails"), /replays/);
  bad((r) => (r.challenge.sha256 = "00".repeat(32)), /challenge file/);
  bad((r) => (r.offer.meta.challenge_id = "other"), /another challenge/);
  bad((r) => (r.maintainer_pubkey = "02" + "00".repeat(32)), /maintainer/);
  bad((r) => delete r.challenge.signature, /signature/);
});

// A public server with a stand-in hub. `opts.priv` is the maintainer key, `opts.consumed`
// the offers already paid, `opts.invoices` maps invoice -> {hash, payee, amount} for
// parse_invoice, and `opts.offers` writes offer folders.
async function app(env, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-sr-"));
  const invoices = opts.invoices ?? {};
  const hub = http.createServer(async (req, res) => {
    let b = "";
    for await (const c of req) b += c;
    const { method, params } = JSON.parse(b);
    if (method === "node_info") return res.end(JSON.stringify({ result: { pubkey: "02" + "11".repeat(32), tlc_fee_proportional_millionths: "0x3e8" } }));
    if (method === "send_payment") return res.end(JSON.stringify({ error: { message: "Failed to build route, Insufficient balance: max outbound liquidity 1 is insufficient" } }));
    if (method === "parse_invoice" && invoices[params[0].invoice]) {
      const i = invoices[params[0].invoice];
      return res.end(JSON.stringify({ result: { invoice: { amount: "0x" + BigInt(i.amount).toString(16), data: { payment_hash: "0x" + i.hash, attrs: [{ payee_public_key: i.payee }] } } } }));
    }
    res.end(JSON.stringify({ error: { message: "no" } }));
  });
  await new Promise((r) => hub.listen(0, "127.0.0.1", r));
  fs.writeFileSync(path.join(dir, "m.key"), (opts.priv ?? crypto.randomBytes(32)).toString("hex"));
  fs.mkdirSync(path.join(dir, "pool"), { recursive: true });
  if (opts.consumed) fs.writeFileSync(path.join(dir, "pool", "consumed.json"), JSON.stringify(opts.consumed));
  for (const [id, o] of Object.entries(opts.offers ?? {})) {
    fs.mkdirSync(path.join(dir, "o", id), { recursive: true });
    for (const [f, v] of Object.entries(o)) fs.writeFileSync(path.join(dir, "o", id, f), v);
  }
  if (opts.challenges) {
    fs.mkdirSync(path.join(dir, "c"), { recursive: true });
    for (const [id, v] of Object.entries(opts.challenges)) fs.writeFileSync(path.join(dir, "c", `${id}.json`), v);
  }
  const { createApp } = await import("../../server/index.mjs");
  const cfg = loadConfig({ PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/1/ws/p2p/Qm", PROOFDESK_HUB_RPC: `http://127.0.0.1:${hub.address().port}`, PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"), PROOFDESK_POOL_DIR: path.join(dir, "pool"), PROOFDESK_CHALLENGES_DIR: path.join(dir, "c"), PROOFDESK_OFFERS_DIR: path.join(dir, "o"), ...env(dir) });
  const { server } = await createApp(cfg);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    dir,
    origin: `http://127.0.0.1:${server.address().port}`,
    close() {
      server.closeAllConnections();
      server.close();
      hub.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("server: recorded run is off by default, served only when valid", async () => {
  const off = await app(() => ({}));
  try {
    assert.equal((await fetch(`${off.origin}/api/recorded-run`)).status, 404);
    assert.equal((await (await fetch(`${off.origin}/api/config`)).json()).recordedRun, false);
  } finally {
    off.close();
  }
  const priv = crypto.randomBytes(32);
  const good = fixture(priv);
  const invoices = { [good.offer.invoice]: { hash: good.payment.payment_hash, payee: good.payment.researcher, amount: good.payment.amount } };
  const goodFile = path.join(os.tmpdir(), `proofdesk-rec-${process.pid}.json`);
  const badFile = path.join(os.tmpdir(), `proofdesk-rec-bad-${process.pid}.json`);
  fs.writeFileSync(goodFile, JSON.stringify(good));
  const tampered = fixture(priv);
  tampered.payment.preimage = "00".repeat(32);
  fs.writeFileSync(badFile, JSON.stringify(tampered));
  try {
    const on = await app(() => ({ PROOFDESK_RECORDED_RUN: goodFile }), { priv, consumed: ["o1"], invoices });
    try {
      const r = await fetch(`${on.origin}/api/recorded-run`);
      assert.equal(r.status, 200);
      assert.equal((await r.json()).kind, "proofdesk-recorded-run/v1");
      assert.equal((await (await fetch(`${on.origin}/api/config`)).json()).recordedRun, true);
    } finally {
      on.close();
    }
    const bad = await app(() => ({ PROOFDESK_RECORDED_RUN: badFile }), { priv, consumed: ["o1"], invoices });
    try {
      assert.equal((await fetch(`${bad.origin}/api/recorded-run`)).status, 404, "an invalid recording must stay off");
    } finally {
      bad.close();
    }
    const unpaid = await app(() => ({ PROOFDESK_RECORDED_RUN: goodFile }), { priv, consumed: [], invoices });
    try {
      assert.equal((await fetch(`${unpaid.origin}/api/recorded-run`)).status, 404, "a recording whose offer is still for sale must stay off");
    } finally {
      unpaid.close();
    }
  } finally {
    fs.rmSync(goodFile, { force: true });
    fs.rmSync(badFile, { force: true });
  }
});

test("server: /api/health is read-only, answers can_carry and the last self-payment check", async () => {
  const priv = crypto.randomBytes(32);
  const m = crypto.createECDH("secp256k1");
  m.setPrivateKey(priv);
  const a = await app(() => ({}), {
    priv,
    challenges: { c1: JSON.stringify({ id: "c1", network: "testnet", price_shannons: 100000000, maintainer_pubkey: m.getPublicKey("hex", "compressed") }) },
    offers: { of1: { "meta.json": JSON.stringify({ challenge_id: "c1", payee: R }), "receipt.bin": "r", "invoice.txt": "fibt1of1" } },
    invoices: { fibt1of1: { hash: "ab".repeat(32), payee: R, amount: 100000000 } },
  });
  try {
    fs.writeFileSync(path.join(a.dir, "pool", "health.json"), JSON.stringify({ checked_at: "2026-12-13T00:00:00Z", self_payment: { ok: true }, forecast: { channels: 2, warn: false } }));
    const r = await (await fetch(`${a.origin}/api/health?offer=of1`)).json();
    assert.equal(r.can_carry, false);
    assert.equal(r.reason, "liquidity");
    assert.deepEqual(r.last_check, { checked_at: "2026-12-13T00:00:00Z", self_payment_ok: true, self_payment_skipped: false, channels: 2, warn: false });
    assert.equal((await fetch(`${a.origin}/api/health?offer=../x`)).status, 400);
    assert.equal((await fetch(`${a.origin}/api/health`, { method: "POST", body: "{}" })).status, 404);
  } finally {
    a.close();
  }
});

test("the public server cannot move liquidity: no payment, rebalance or channel calls in server code", () => {
  const dir = path.join(import.meta.dirname, "..", "..", "server");
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const forbidden of ["send_payment_with_router", "build_router", "open_channel", "shutdown_channel"]) {
      assert.ok(!src.includes(forbidden), `${f} mentions ${forbidden}`);
    }
    assert.doesNotMatch(src, /import[^;]*(hub-ops|tools\/)/, `${f} imports an operator tool`);
    const sends = src.match(/"send_payment"/g) ?? [];
    if (sends.length) assert.match(src, /dry_run: true/, `${f} calls send_payment without dry_run`);
  }
});
