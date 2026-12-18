import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { classifyHubChannel, classifyInvoiceStatus, heldOffers, HubChannelList, HubChannelStatus, PayeeStatus, pendingHashes, quarantineTainted, taintedHashes } from "../../server/routes.mjs";
import { Catalog } from "../../server/offers.mjs";
import { loadConfig } from "../../server/config.mjs";
import { createApp, withinBootBudget } from "../../server/index.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-payee-"));
const HASH = "ab".repeat(32);
const PAYEE = "03" + "96".repeat(32);

test("classifyInvoiceStatus maps only Open, Expired, Cancelled to unpaid and Received, Paid to paid", () => {
  for (const status of ["Open", "Expired", "Cancelled"]) {
    assert.equal(classifyInvoiceStatus({ status }, HASH), "unpaid", status);
    assert.equal(classifyInvoiceStatus({ status, invoice: { data: { payment_hash: "0x" + HASH.toUpperCase() } } }, HASH), "unpaid", status);
  }
  for (const status of ["Received", "Paid"]) {
    assert.equal(classifyInvoiceStatus({ status }, HASH), "paid", status);
  }
  for (const bad of [
    null,
    undefined,
    "Open",
    123,
    [],
    {},
    { status: null },
    { status: 42 },
    { status: "" },
    { status: "open" },
    { status: "EXPIRED" },
    { status: "cancelled" },
    { status: "Pending" },
    { status: "Inflight" },
    { status: "Failed" },
    { status: "Unknown" },
    { status: "Open", invoice: { data: { payment_hash: "0x" + "cd".repeat(32) } } },
  ]) {
    assert.equal(classifyInvoiceStatus(bad, HASH), "unknown", JSON.stringify(bad));
  }
});

test("PayeeStatus maps RPC errors, timeouts, missing receiver and payee mismatches to unknown", async () => {
  let reply = async () => ({ status: "Open" });
  let calls = 0;
  const receiver = {
    async call(method, params) {
      calls++;
      assert.equal(method, "get_invoice");
      assert.deepEqual(params, [{ payment_hash: "0x" + HASH }]);
      return reply();
    },
  };
  let now = 1000;
  let settled = false;
  let target = { hash: HASH, payee: PAYEE };
  const checker = new PayeeStatus({
    receiver,
    researcherPubkey: PAYEE,
    isSettled: (id) => settled && id === "of1",
    lookup: async (id) => (id === "of1" ? target : null),
    timeoutMs: 30,
    now: () => now,
  });

  assert.equal((await checker.check("of1")).status, "unpaid");
  reply = async () => ({ status: "Received" });
  assert.equal((await checker.check("of1")).status, "paid", "default ttlMs=0 does not serve stale unpaid");
  reply = async () => { throw new Error("Invoice not found"); };
  assert.equal((await checker.check("of1")).status, "unknown");
  reply = async () => new Promise(() => {}); // hangs forever
  assert.equal((await checker.check("of1")).status, "unknown");
  reply = async () => ({ status: "Open" });
  target = { hash: HASH, payee: "02" + "77".repeat(32) };
  assert.equal((await checker.check("of1")).status, "unknown", "payee mismatch must stay unknown");
  target = { hash: HASH, payee: PAYEE };
  settled = true;
  const beforeCalls = calls;
  assert.equal((await checker.check("of1")).status, "paid");
  assert.equal(calls, beforeCalls, "settled offer short-circuits without RPC");
  await assert.rejects(checker.check("missing"), (e) => e.status === 404);

  const noReceiver = new PayeeStatus({ receiver: null, lookup: async () => ({ hash: HASH, payee: PAYEE }) });
  assert.equal((await noReceiver.check("of1")).status, "unknown");
});

test("PayeeStatus short TTL expires promptly, supports fresh bypass, and caches nothing on errors", async () => {
  let now = 1000;
  let calls = 0;
  let mode = "Open";
  const receiver = {
    async call() {
      calls++;
      if (mode === "error") throw new Error("rpc down");
      return { status: mode };
    },
  };
  const checker = new PayeeStatus({
    receiver,
    researcherPubkey: PAYEE,
    lookup: async () => ({ hash: HASH, payee: PAYEE }),
    ttlMs: 10000, // clamped to <= 2000 ms
    now: () => now,
  });
  assert.equal((await checker.check("of1")).status, "unpaid");
  assert.equal(calls, 1);
  now += 1500;
  mode = "Received";
  assert.equal((await checker.check("of1")).status, "unpaid");
  assert.equal(calls, 1);
  assert.equal((await checker.check("of1", { fresh: true })).status, "paid", "fresh bypasses cached unpaid");
  assert.equal(calls, 2);
  assert.equal((await checker.check("of1")).status, "paid", "fresh paid result is cached within TTL");
  assert.equal(calls, 2);
  now += 2100; // past 2000 ms clamp
  mode = "error";
  assert.equal((await checker.check("of1")).status, "unknown");
  assert.equal(calls, 3);
  mode = "Open";
  assert.equal((await checker.check("of1")).status, "unpaid", "errors are never cached");
  assert.equal(calls, 4);
});

test("GET /api/offers/:id/invoice-status returns receiver status, handles errors/timeouts/settled and rate limits", async () => {
  const dir = tmp();
  let receiverReply = async () => ({ status: "Open" });
  let receiverPubkey = PAYEE;
  let receiverCalls = 0;
  const makeServer = (handler) => new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      let b = "";
      for await (const c of req) b += c;
      const { method, id, params } = JSON.parse(b);
      res.setHeader("content-type", "application/json");
      await handler(method, params, id, res);
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
  const hub = await makeServer((method, params, id, res) => {
    if (method === "node_info") return res.end(JSON.stringify({ jsonrpc: "2.0", id, result: { pubkey: "02" + "11".repeat(32) } }));
    if (method === "parse_invoice") {
      return res.end(JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: { invoice: { data: { payment_hash: "0x" + HASH, attrs: [{ payee_public_key: PAYEE }] } } },
      }));
    }
    res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { message: "unexpected" } }));
  });
  const receiver = await makeServer(async (method, _params, id, res) => {
    if (method === "node_info") return res.end(JSON.stringify({ jsonrpc: "2.0", id, result: { pubkey: receiverPubkey } }));
    if (method === "get_invoice") {
      receiverCalls++;
      try {
        const result = await receiverReply();
        return res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
      } catch (e) {
        return res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { message: e.message } }));
      }
    }
    res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { message: "unknown" } }));
  });
  const m = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dir, "m.key"), m.toString("hex"));
  fs.mkdirSync(path.join(dir, "offers", "of1"), { recursive: true });
  fs.writeFileSync(path.join(dir, "offers", "of1", "meta.json"), JSON.stringify({ challenge_id: "c1", payee: PAYEE }));
  fs.writeFileSync(path.join(dir, "offers", "of1", "receipt.bin"), "r");
  fs.writeFileSync(path.join(dir, "offers", "of1", "invoice.txt"), "fibt1of1");
  fs.mkdirSync(path.join(dir, "pool"), { recursive: true });
  fs.writeFileSync(path.join(dir, "pool", "consumed.json"), JSON.stringify(["settled1"]));

  const cfg = loadConfig({
    PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/8238/ws/p2p/Qm",
    PROOFDESK_HUB_RPC: `http://127.0.0.1:${hub.address().port}`,
    PROOFDESK_RESEARCHER_RPC: `http://127.0.0.1:${receiver.address().port}`,
    PROOFDESK_RESEARCHER_PUBKEY: PAYEE,
    PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"),
    PROOFDESK_POOL_DIR: path.join(dir, "pool"),
    PROOFDESK_OFFERS_DIR: path.join(dir, "offers"),
    PROOFDESK_CHALLENGES_DIR: path.join(dir, "challenges"),
  });
  const { server } = await createApp(cfg);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    let statusRequests = 0;
    const getStatus = async (id, { fresh = false } = {}) => {
      statusRequests++;
      const r = await fetch(`${origin}/api/offers/${id}/invoice-status${fresh ? "?fresh=1" : ""}`);
      return { code: r.status, body: await r.json() };
    };
    for (const [raw, expected] of [
      [{ status: "Open" }, "unpaid"],
      [{ status: "Expired" }, "unpaid"],
      [{ status: "Cancelled" }, "unpaid"],
      [{ status: "Received" }, "paid"],
      [{ status: "Paid" }, "paid"],
      [{ status: "SomethingElse" }, "unknown"],
      [null, "unknown"],
    ]) {
      receiverReply = async () => raw;
      const res = await getStatus("of1", { fresh: true });
      assert.equal(res.code, 200);
      assert.equal(res.body.status, expected);
      assert.deepEqual([res.body.withdrawn, res.body.held], [false, false], "an offer on sale is neither withdrawn nor held");
    }
    receiverReply = async () => { throw new Error("invoice missing"); };
    assert.equal((await getStatus("of1", { fresh: true })).body.status, "unknown");

    // Wrong receiver node identity must yield unknown, never unpaid.
    receiverReply = async () => ({ status: "Open" });
    receiverPubkey = "02" + "22".repeat(32);
    assert.equal((await getStatus("of1", { fresh: true })).body.status, "unknown");
    receiverPubkey = PAYEE;

    // 2000 ms server cache serves cached unpaid to polling, while ?fresh=1 bypasses it.
    receiverReply = async () => ({ status: "Open" });
    const beforeCache = receiverCalls;
    assert.equal((await getStatus("of1")).body.status, "unpaid");
    assert.equal(receiverCalls, beforeCache + 1);
    receiverReply = async () => ({ status: "Received" });
    assert.equal((await getStatus("of1")).body.status, "unpaid");
    assert.equal(receiverCalls, beforeCache + 1);
    assert.equal((await getStatus("of1", { fresh: true })).body.status, "paid");
    assert.equal(receiverCalls, beforeCache + 2);

    // Settled offer returns paid even when receiver errors.
    receiverReply = async () => { throw new Error("down"); };
    assert.equal((await getStatus("settled1")).body.status, "paid");

    assert.equal((await getStatus("unknown-offer")).code, 404);
    assert.equal((await getStatus("bad!id")).code, 400);
    assert.equal((await fetch(`${origin}/api/offers/of1/invoice-status`, { method: "POST" })).status, 404);

    // Rate limit enforces 60 requests/min (61st returns 429 with error JSON).
    let limited = false;
    while (statusRequests < 70) {
      statusRequests++;
      const r = await fetch(`${origin}/api/offers/settled1/invoice-status`);
      if (r.status === 429) {
        const body = await r.json();
        assert.match(body.error, /too many/i);
        assert.equal(statusRequests, 61);
        limited = true;
        break;
      }
      assert.equal(r.status, 200);
      assert.ok(statusRequests <= 60);
    }
    assert.equal(limited, true, "rate limit did not trigger");
  } finally {
    server.closeAllConnections();
    server.close();
    hub.close();
    receiver.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const CHAN = "0x" + "44".repeat(32);
const OWN = "0x" + "e5".repeat(32);
const hubChan = (extra = {}) => ({ channel_id: CHAN, state: { state_name: "ChannelReady" }, offered_tlc_balance: "0x0", received_tlc_balance: "0x0", ...extra });
const closedChan = (extra = {}) => hubChan({
  state: { state_name: "Closed", state_flags: "UNCOOPERATIVE_LOCAL|WAITING_ONCHAIN_SETTLEMENT" },
  received_tlc_balance: "0x5fd8220",
  pending_tlcs: [{ id: "0x0", amount: "0x5fd8220", payment_hash: "e5".repeat(32), expiry: "0x0",
    forwarding_channel_id: null, forwarding_tlc_id: null, status: { Inbound: "AnnounceWaitAck" } }],
  ...extra,
});

test("classifyHubChannel is idle only for that exact ready channel with nothing in flight", () => {
  assert.equal(classifyHubChannel({ channels: [hubChan()] }, CHAN), "idle", "a missing pending_tlcs field does not block idle");
  assert.equal(classifyHubChannel({ channels: [hubChan({ pending_tlcs: undefined })] }, CHAN), "idle", "an undefined pending_tlcs field does not block idle");
  assert.equal(classifyHubChannel({ channels: [hubChan({ pending_tlcs: [] })] }, CHAN), "idle");
  assert.equal(classifyHubChannel({ channels: [hubChan({ channel_id: CHAN.toUpperCase().replace("0X", "0x") })] }, CHAN), "idle");
  assert.equal(classifyHubChannel({ channels: [hubChan({ channel_id: "0x" + "45".repeat(32), offered_tlc_balance: "0x1" }), hubChan()] }, CHAN), "idle", "other channels do not matter");
  for (const extra of [
    { offered_tlc_balance: "0x5fd8220" },
    { received_tlc_balance: "0x1" },
    { pending_tlcs: [{ id: "0x0" }] },
    { offered_tlc_balance: "0x1", state: { state_name: "ShuttingDown" } },
  ]) {
    assert.equal(classifyHubChannel({ channels: [hubChan(extra)] }, CHAN), "busy", JSON.stringify(extra));
  }
  for (const bad of [
    null,
    undefined,
    [],
    "channels",
    {},
    { channels: null },
    { channels: {} },
    { channels: [] },
    { channels: [hubChan({ channel_id: "0x" + "45".repeat(32) })] },
    { channels: [hubChan(), hubChan()] },
    { channels: [null, hubChan({ state: { state_name: "AwaitingChannelReady" } })] },
    { channels: [hubChan({ state: null })] },
    { channels: [hubChan({ state: { state_name: "Closed" } })] },
    { channels: [hubChan({ state: { state_name: "ChannelClosing" } })] },
    { channels: [hubChan({ offered_tlc_balance: undefined })] },
    { channels: [hubChan({ received_tlc_balance: null })] },
    { channels: [hubChan({ offered_tlc_balance: 0 })] },
    { channels: [hubChan({ offered_tlc_balance: "0" })] },
    { channels: [hubChan({ received_tlc_balance: "0xzz" })] },
    { channels: [hubChan({ pending_tlcs: "none" })] },
    { channels: [hubChan({ pending_tlcs: {} })] },
  ]) {
    assert.equal(classifyHubChannel(bad, CHAN), "unknown", JSON.stringify(bad));
  }
});

test("classifyHubChannel is closed for that exact Closed channel with only AnnounceWaitAck pending TLCs", () => {
  const realClosed = { channel_id: CHAN, state: { state_name: "Closed", state_flags: "UNCOOPERATIVE_LOCAL|WAITING_ONCHAIN_SETTLEMENT" },
    offered_tlc_balance: "0x0", received_tlc_balance: "0x5fd8220", local_balance: "0x0", remote_balance: "0x4a817c800", enabled: true,
    pending_tlcs: [{ id: "0x0", amount: "0x5fd8220", payment_hash: "e5".repeat(32), expiry: "0x0",
      forwarding_channel_id: null, forwarding_tlc_id: null, status: { Inbound: "AnnounceWaitAck" } }] };
  assert.equal(classifyHubChannel({ channels: [realClosed] }, CHAN, OWN), "closed", "the real closed shape is closed");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: undefined })] }, CHAN, OWN), "busy", "no pending_tlcs field with a balance is busy, never closed");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: null })] }, CHAN, OWN), "busy", "a null pending_tlcs with a balance is busy, never closed");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: undefined, received_tlc_balance: "0x0" })] }, CHAN, OWN), "unknown", "no pending_tlcs field with zero balances is unknown, never closed");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: null, received_tlc_balance: "0x0" })] }, CHAN, OWN), "unknown", "a null pending_tlcs with zero balances is unknown, never closed");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [], offered_tlc_balance: "0x0", received_tlc_balance: "0x0" })] }, CHAN, OWN), "closed", "no pending TLCs and zero balances is closed");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [] })] }, CHAN, OWN), "busy", "empty pending_tlcs with a received balance is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [], received_tlc_balance: "0x0", offered_tlc_balance: "0x1" })] }, CHAN, OWN), "busy", "empty pending_tlcs with an offered balance is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "Closed" }, pending_tlcs: [
    { payment_hash: OWN, status: { Inbound: "AnnounceWaitAck" } }, { payment_hash: OWN, status: { Inbound: "AnnounceWaitAck" } },
  ] })] }, CHAN, OWN), "closed", "every pending TLC has the exact pending status and this offer's hash");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "Closed" }, pending_tlcs: [
    { status: { Inbound: "AnnounceWaitAck" } }, { status: { Inbound: "AnnounceWaitAck" } },
  ] })] }, CHAN, OWN), "busy", "pending TLCs without a payment hash are busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "Closed" }, offered_tlc_balance: "0x0", received_tlc_balance: "0x0",
    pending_tlcs: [{ status: { Inbound: "Committed" } }] })] }, CHAN, OWN), "busy", "a committed pending TLC is not closed");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [{ status: { Outbound: "AnnounceWaitAck" } }] })] }, CHAN, OWN), "busy", "an outbound TLC is not closed");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "Closed" }, offered_tlc_balance: "0x0", received_tlc_balance: "0x0",
    pending_tlcs: [{ status: { Inbound: "AnnounceWaitAck", extra: "x" } }] })] }, CHAN, OWN), "busy", "an extra status key is not closed");
  assert.equal(classifyHubChannel({ channels: [closedChan({ offered_tlc_balance: "0x1", pending_tlcs: [
    { status: { Inbound: "Committed" } },
  ] })] }, CHAN, OWN), "busy", "a non-zero balance with a non-closed pending TLC is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: "none" })] }, CHAN, OWN), "unknown", "malformed pending_tlcs is unknown");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: {} })] }, CHAN, OWN), "unknown", "malformed pending_tlcs is unknown");
  assert.equal(classifyHubChannel({ channels: [closedChan({ offered_tlc_balance: undefined })] }, CHAN, OWN), "unknown", "missing quantity is unknown");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "Closed" }, offered_tlc_balance: "0x0", received_tlc_balance: "0x1", pending_tlcs: [] })] }, CHAN, OWN), "busy", "closed with a balance and no pending TLCs is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "Closed" }, offered_tlc_balance: "0x0", received_tlc_balance: "0x0", pending_tlcs: "none" })] }, CHAN, OWN), "unknown", "malformed pending_tlcs is unknown even with zero balances");
  assert.equal(classifyHubChannel({ channels: [closedChan(), closedChan()] }, CHAN, OWN), "unknown", "two matching entries are unknown");
  assert.equal(classifyHubChannel({ channels: [closedChan({ channel_id: "0x" + "45".repeat(32) })] }, CHAN, OWN), "unknown", "no matching entry is unknown");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "ChannelReady" } })] }, CHAN, OWN), "busy", "ready with a non-zero balance is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "ChannelReady" }, received_tlc_balance: "0x0", pending_tlcs: [] })] }, CHAN, OWN), "idle", "ready with nothing pending is idle");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "Closed" }, pending_tlcs: [{ status: null }] })] }, CHAN, OWN), "busy", "a pending TLC without a status is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name: "Closed" }, pending_tlcs: [{ status: [] }] })] }, CHAN, OWN), "busy", "a pending TLC with an array status is busy");
});

test("classifyHubChannel is closed only when every pending TLC carries this offer's payment hash", () => {
  const tlc = (status, payment_hash = OWN) => ({ id: "0x0", amount: "0x5fd8220", payment_hash, expiry: "0x0", status });
  const awa = { Inbound: "AnnounceWaitAck" };
  assert.equal(classifyHubChannel({ channels: [closedChan()] }, CHAN, OWN), "closed", "the fixture's 0x-less hash matches the 0x form");
  assert.equal(classifyHubChannel({ channels: [closedChan()] }, CHAN, OWN.slice(2)), "closed", "the 0x-less form matches too");
  assert.equal(classifyHubChannel({ channels: [closedChan()] }, CHAN, OWN.toUpperCase().replace("0X", "0x")), "closed", "case does not matter");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [tlc(awa)] })] }, CHAN, OWN), "closed");
  assert.equal(classifyHubChannel({ channels: [closedChan()] }, CHAN, "0x" + "e6".repeat(32)), "busy", "another offer's hash is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan()] }, CHAN), "busy", "no offer hash is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan()] }, CHAN, null), "busy", "a null offer hash is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan()] }, CHAN, "0x" + "e5".repeat(31)), "busy", "a short offer hash is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [tlc(awa), tlc(awa, "0x" + "e6".repeat(32))] })] }, CHAN, OWN), "busy", "one TLC with another hash is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [tlc(awa, null)] })] }, CHAN, OWN), "busy", "a TLC with a null hash is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [tlc(awa, "0xzz")] })] }, CHAN, OWN), "busy", "a TLC with a malformed hash is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [tlc(awa), tlc({ Inbound: "Committed" })] })] }, CHAN, OWN), "busy", "AnnounceWaitAck mixed with Committed is busy");
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [tlc({ Inbound: "Committed" }), tlc(awa)] })] }, CHAN, OWN), "busy", "Committed mixed with AnnounceWaitAck is busy");
  for (const state_name of ["ChannelClosing", "ShuttingDown", "Closing", "AwaitingChannelReady"]) {
    assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name } })] }, CHAN, OWN), "busy", `${state_name} with a pending TLC is not Closed`);
    assert.equal(classifyHubChannel({ channels: [closedChan({ state: { state_name }, received_tlc_balance: "0x0", pending_tlcs: [] })] }, CHAN, OWN), "unknown", `${state_name} with nothing pending is not Closed`);
  }
  assert.equal(classifyHubChannel({ channels: [closedChan({ pending_tlcs: [], received_tlc_balance: "0x0" })] }, CHAN, "0x" + "e6".repeat(32)), "closed", "an empty Closed channel with zero balances is closed whatever the hash");
});

test("taintedHashes collects pending TLC hashes from every channel that is not ready, skipping malformed entries but never the hashes that parse", () => {
  const other = "0x" + "e6".repeat(32);
  const ready = hubChan({ channel_id: "0x" + "45".repeat(32), received_tlc_balance: "0x1", pending_tlcs: [{ payment_hash: other, status: { Inbound: "Committed" } }] });
  assert.deepEqual([...taintedHashes({ channels: [closedChan(), ready] })], ["e5".repeat(32)], "a ready channel's pending TLC is not tainted");
  assert.deepEqual([...taintedHashes({ channels: [closedChan({ state: { state_name: "ShuttingDown" }, pending_tlcs: [{ payment_hash: other }] })] })], ["e6".repeat(32)], "a closing channel counts");
  assert.deepEqual([...taintedHashes({ channels: [closedChan({ state: null, pending_tlcs: [{ payment_hash: other.toUpperCase().replace("0X", "0x") }] })] })], ["e6".repeat(32)], "a channel with no state counts, hashes are normalised");
  assert.deepEqual([...taintedHashes({ channels: [closedChan({ pending_tlcs: undefined }), closedChan({ pending_tlcs: [] })] })], [], "no pending TLCs, nothing tainted");
  assert.deepEqual([...taintedHashes({ channels: [] })], []);
  for (const bad of [null, undefined, [], "x", {}, { channels: null }, { channels: {} }]) {
    assert.equal(taintedHashes(bad), null, JSON.stringify(bad));
  }
  const hashless = closedChan({ channel_id: "0x" + "46".repeat(32), pending_tlcs: [{ status: { Inbound: "AnnounceWaitAck" } }] });
  for (const odd of [null, "x", hashless, closedChan({ pending_tlcs: "x" }), closedChan({ pending_tlcs: [null, { payment_hash: "0x12" }] })]) {
    assert.deepEqual([...taintedHashes({ channels: [odd] })], [], JSON.stringify(odd));
    assert.deepEqual([...taintedHashes({ channels: [odd, closedChan()] })], ["e5".repeat(32)], `a malformed entry hides no other hash: ${JSON.stringify(odd)}`);
    assert.deepEqual([...taintedHashes({ channels: [closedChan(), odd] })], ["e5".repeat(32)], `in either order: ${JSON.stringify(odd)}`);
  }
  assert.deepEqual([...taintedHashes({ channels: [closedChan({ pending_tlcs: [{ status: {} }, closedChan().pending_tlcs[0]] })] })], ["e5".repeat(32)], "a hashless TLC on the same channel hides nothing");
  assert.deepEqual([...pendingHashes({ channels: [closedChan(), hubChan({ pending_tlcs: [{ payment_hash: other }, { payment_hash: 7 }] })] })].sort(), ["e5".repeat(32), "e6".repeat(32)], "pendingHashes counts ready channels too");
  assert.equal(pendingHashes({ nothing: true }), null);
});

// A real Catalog over a temporary offers folder; each offer's invoice parses to the hash given.
function sweepCatalog(offers, { consumed = [], receiver = null, log } = {}) {
  const root = tmp();
  const offersDir = path.join(root, "offers");
  for (const [id] of offers) {
    fs.mkdirSync(path.join(offersDir, id), { recursive: true });
    fs.writeFileSync(path.join(offersDir, id, "meta.json"), JSON.stringify({ challenge_id: "c1", payee: PAYEE }));
    fs.writeFileSync(path.join(offersDir, id, "receipt.bin"), "r");
    fs.writeFileSync(path.join(offersDir, id, "invoice.txt"), `fibt1${id}`);
  }
  fs.writeFileSync(path.join(root, "consumed.json"), JSON.stringify(consumed));
  const hashes = Object.fromEntries(offers.map(([id, h]) => [`fibt1${id}`, h]));
  const parser = {
    async call(method, [{ invoice }]) {
      assert.equal(method, "parse_invoice");
      if (hashes[invoice] == null) throw new Error("cannot parse");
      return { invoice: { data: { payment_hash: hashes[invoice], attrs: [{ payee_public_key: invoice.endsWith("elsewhere") ? "02" + "11".repeat(32) : PAYEE }] } } };
    },
  };
  const make = () => new Catalog({ challengesDir: path.join(root, "challenges"), offersDir, consumedFile: path.join(root, "consumed.json"), hub: parser, maintainerPubkey: "00", receiver, researcherPubkey: PAYEE, log });
  return { root, make, catalog: make() };
}

test("quarantineTainted retires only unpaid offers whose hash a channel that is not ready holds, once, and nothing on a hub error", async () => {
  const H = (b) => "0x" + b.repeat(32);
  const { root, make, catalog } = sweepCatalog([["tainted", H("e5")], ["unrelated", H("e6")], ["paid", H("e7")], ["readyonly", H("e8")], ["unparsed", null]], { consumed: ["paid"] });
  let reply = async () => ({ channels: [
    closedChan(),
    closedChan({ channel_id: "0x" + "46".repeat(32), pending_tlcs: [{ payment_hash: H("e7"), status: { Inbound: "AnnounceWaitAck" } }] }),
    closedChan({ channel_id: "0x" + "48".repeat(32), pending_tlcs: [{ status: { Inbound: "AnnounceWaitAck" } }, { payment_hash: "0x12" }] }),
    hubChan({ channel_id: "0x" + "47".repeat(32), received_tlc_balance: "0x1", pending_tlcs: [{ payment_hash: H("e8"), status: { Inbound: "Committed" } }] }),
  ] });
  let calls = 0;
  const hub = { async call(method, params) {
    calls++;
    assert.equal(method, "list_channels");
    assert.deepEqual(params, [{ include_closed: true }]);
    return reply();
  } };
  const logs = [];
  const log = (line) => logs.push(line);
  try {
    for (const broken of [async () => { throw new Error("hub down"); }, async () => ({ channels: "x" })]) {
      const good = reply;
      reply = broken;
      logs.length = 0;
      assert.deepEqual(await quarantineTainted({ hub, catalog, log }), [], "a hub error or malformed answer retires nothing");
      assert.equal(logs.length, 1, "one log line per failed run");
      assert.match(logs[0], /channel list could not be read; nothing retired/);
      assert.doesNotMatch(logs[0], /[0-9a-f]{64}/, "no hashes or secrets in the log");
      reply = good;
    }
    assert.equal(catalog.isRetired("tainted"), false);
    assert.equal(fs.existsSync(path.join(root, "retired.json")), false, "nothing written on a failed run");

    logs.length = 0;
    assert.deepEqual(await quarantineTainted({ hub, catalog, log }), ["tainted"]);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /retired 1 offer\(s\) \(tainted\); 1 offer\(s\) could not be checked/);
    assert.equal(catalog.isRetired("tainted"), true, "the tainted hash is retired");
    assert.equal(catalog.isRetired("unrelated"), false, "an unrelated hash is untouched");
    assert.equal(catalog.isRetired("paid"), false, "a paid offer is untouched even with a tainted hash");
    assert.equal(catalog.isConsumed("paid"), true);
    assert.equal(catalog.isConsumed("tainted"), false, "retiring never marks paid");
    assert.equal(catalog.isRetired("readyonly"), false, "a hash on a ChannelReady channel is untouched");
    assert.equal(catalog.isRetired("unparsed"), false, "an offer the hub cannot parse is skipped");

    const saved = fs.readFileSync(path.join(root, "retired.json"), "utf8");
    assert.equal(JSON.parse(saved).tainted.reason, "hub_closed_channel");
    logs.length = 0;
    assert.deepEqual(await quarantineTainted({ hub, catalog, log }), [], "a second run retires nothing new");
    assert.equal(fs.readFileSync(path.join(root, "retired.json"), "utf8"), saved, "the second run keeps the first record");
    assert.equal(catalog.retire("tainted", "other"), false, "retire is idempotent");
    assert.equal(fs.readFileSync(path.join(root, "retired.json"), "utf8"), saved);

    // Withdrawn for good: never served, not counted open, not counted paid, and persisted.
    const reloaded = make();
    assert.equal(reloaded.isRetired("tainted"), true, "retired offers persist");
    for (const c of [catalog, reloaded]) {
      assert.deepEqual(c.offerIds("c1").filter((o) => c.isOpen(o)).sort(), ["readyonly", "unparsed", "unrelated"]);
      for (let i = 0; i < 6; i++) assert.notEqual(c.next("c1", [], Date.now() + i * 11 * 60 * 1000)?.offer.offer_id, "tainted", "a retired offer is never served");
      assert.equal(c.next("c1", ["readyonly", "unparsed", "unrelated"]), null, "a retired offer is not served even when it is the only one left");
    }
    assert.equal(calls, 4);
    const empty = { async call() { return { channels: [hubChan()] }; } };
    assert.deepEqual(await quarantineTainted({ hub: empty, catalog: reloaded, log }), [], "nothing tainted, nothing retired");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Catalog.summary counts retired offers neither open nor paid", () => {
  const { root, catalog } = sweepCatalog([["a", "0x" + "e5".repeat(32)], ["b", "0x" + "e6".repeat(32)], ["c", "0x" + "e7".repeat(32)]], { consumed: ["c"] });
  try {
    catalog.challengeBytes = () => Buffer.from(JSON.stringify({ id: "c1" }));
    assert.deepEqual([catalog.summary("c1").offers_open, catalog.summary("c1").offers_paid], [2, 1]);
    assert.equal(catalog.retire("a", "hub_closed_channel"), true);
    assert.deepEqual([catalog.summary("c1").offers_open, catalog.summary("c1").offers_paid], [1, 1]);
    assert.equal(catalog.retire("bad id!", "x"), false, "an invalid id is never written");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("HubChannelStatus maps errors and timeouts to unknown, caches only non-unknown for at most 2 s, and fresh asks on its own", async () => {
  let now = 1000;
  let calls = 0;
  let reply = async () => ({ channels: [hubChan()] });
  const hub = {
    async call(method, params) {
      calls++;
      assert.equal(method, "list_channels");
      assert.deepEqual(params, [{ include_closed: true }]);
      return reply();
    },
  };
  const checker = new HubChannelStatus({ hub, ttlMs: 10000, timeoutMs: 30, now: () => now });
  assert.equal((await checker.check(CHAN, { hash: OWN })).status, "idle");
  assert.equal(calls, 1);
  reply = async () => ({ channels: [hubChan({ offered_tlc_balance: "0x1" })] });
  now += 1500;
  assert.equal((await checker.check(CHAN, { hash: OWN })).status, "idle", "served from the cache within 2 s");
  assert.equal(calls, 1);
  assert.equal((await checker.check(CHAN, { fresh: true, hash: OWN })).status, "busy", "fresh bypasses the cache");
  assert.equal(calls, 2);
  now += 2100; // past the 2000 ms clamp
  reply = async () => ({ channels: [closedChan()] });
  const closed = await checker.check(CHAN, { hash: OWN });
  assert.deepEqual([closed.status, closed.held], ["closed", true], "closed is asked when the cache has expired, and holds this offer's hash");
  assert.equal(calls, 3);
  const other = await checker.check(CHAN, { hash: "0x" + "e6".repeat(32) });
  assert.deepEqual([other.status, other.held], ["busy", false], "another offer's hash on the same channel is never served the cached closed answer");
  assert.equal(calls, 4);
  reply = async () => { throw new Error("hub down"); };
  const beforeClosed = calls;
  assert.equal((await checker.check(CHAN, { hash: OWN })).status, "closed", "closed is cached within 2 s");
  assert.equal(calls, beforeClosed, "the cached closed answer asks no hub");
  assert.equal((await checker.check(CHAN, { fresh: true, hash: OWN })).status, "unknown", "fresh bypasses the closed cache and reports failure");
  assert.equal(calls, beforeClosed + 1);
  assert.equal((await checker.check(CHAN, { hash: OWN })).status, "unknown", "the failed fresh call is never cached as closed");
  assert.equal((await checker.check(CHAN, { hash: OWN })).status, "unknown");
  reply = async () => new Promise(() => {}); // hangs forever
  assert.equal((await checker.check(CHAN, { hash: OWN })).status, "unknown", "a hang times out as unknown");
  reply = async () => ({ channels: [] });
  assert.equal((await checker.check(CHAN, { hash: OWN })).status, "unknown");
  const before = calls;
  reply = async () => ({ channels: [hubChan()] });
  assert.equal((await checker.check(CHAN, { hash: OWN })).status, "idle", "unknown is never cached");
  assert.equal(calls, before + 1);
  // Concurrent polls share one hub call.
  now += 2100;
  const [a, b] = await Promise.all([checker.check(CHAN, { hash: OWN }), checker.check(CHAN, { hash: OWN })]);
  assert.equal(a.status, "idle");
  assert.equal(b.status, "idle");
  assert.equal(calls, before + 2);
  // Fresh calls each ask the hub on their own; a plain call still shares its own call.
  let finish;
  now += 2100;
  const held = new Promise((resolve) => { finish = () => resolve({ channels: [hubChan({ received_tlc_balance: "0x2" })] }); });
  reply = () => held;
  const pending = [checker.check(CHAN, { fresh: true, hash: OWN }), checker.check(CHAN, { fresh: true, hash: OWN }), checker.check(CHAN, { hash: OWN })];
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, before + 5, "two fresh calls and one plain call made three separate hub calls");
  finish();
  assert.deepEqual((await Promise.all(pending)).map((r) => r.status), ["busy", "busy", "busy"]);
  assert.equal(calls, before + 5);
  reply = async () => ({ channels: [hubChan()] });
  assert.equal((await checker.check(CHAN, { fresh: true, hash: OWN })).status, "idle", "a later fresh call asks the hub again");
  assert.equal(calls, before + 6);
});

test("GET /api/offers/:id/hub-status validates its input, maps the hub's answer, bypasses the cache with fresh=1 and rate limits", async () => {
  const dir = tmp();
  let channels = async () => ({ channels: [hubChan()] });
  let listCalls = 0;
  const hub = await new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      let b = "";
      for await (const c of req) b += c;
      const { method, id } = JSON.parse(b);
      res.setHeader("content-type", "application/json");
      if (method === "node_info") return res.end(JSON.stringify({ jsonrpc: "2.0", id, result: { pubkey: "02" + "11".repeat(32) } }));
      if (method === "parse_invoice") {
        const hash = { fibt1of1: OWN, fibt1of2: "0x" + "e6".repeat(32) }[JSON.parse(b).params[0].invoice];
        return res.end(JSON.stringify({ jsonrpc: "2.0", id, result: { invoice: { data: { payment_hash: hash, attrs: [] } } } }));
      }
      if (method === "list_channels") {
        listCalls++;
        try {
          return res.end(JSON.stringify({ jsonrpc: "2.0", id, result: await channels() }));
        } catch (e) {
          return res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { message: e.message } }));
        }
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { message: "unexpected" } }));
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
  fs.writeFileSync(path.join(dir, "m.key"), crypto.randomBytes(32).toString("hex"));
  fs.mkdirSync(path.join(dir, "offers", "of1"), { recursive: true });
  fs.writeFileSync(path.join(dir, "offers", "of1", "meta.json"), JSON.stringify({ challenge_id: "c1", payee: PAYEE }));
  fs.writeFileSync(path.join(dir, "offers", "of1", "receipt.bin"), "r");
  fs.writeFileSync(path.join(dir, "offers", "of1", "invoice.txt"), "fibt1of1");
  fs.mkdirSync(path.join(dir, "offers", "of2"), { recursive: true });
  fs.writeFileSync(path.join(dir, "offers", "of2", "meta.json"), JSON.stringify({ challenge_id: "c1", payee: PAYEE }));
  fs.writeFileSync(path.join(dir, "offers", "of2", "receipt.bin"), "r");
  fs.writeFileSync(path.join(dir, "offers", "of2", "invoice.txt"), "fibt1of2");
  fs.mkdirSync(path.join(dir, "offers", "settled1"), { recursive: true });
  fs.writeFileSync(path.join(dir, "offers", "settled1", "meta.json"), JSON.stringify({ challenge_id: "c1", payee: PAYEE }));
  fs.writeFileSync(path.join(dir, "offers", "settled1", "receipt.bin"), "r");
  fs.writeFileSync(path.join(dir, "offers", "settled1", "invoice.txt"), "fibt1settled1");
  fs.mkdirSync(path.join(dir, "pool"), { recursive: true });
  fs.writeFileSync(path.join(dir, "pool", "consumed.json"), JSON.stringify(["settled1"]));
  const cfg = loadConfig({
    PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/8238/ws/p2p/Qm",
    PROOFDESK_HUB_RPC: `http://127.0.0.1:${hub.address().port}`,
    PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"),
    PROOFDESK_POOL_DIR: path.join(dir, "pool"),
    PROOFDESK_OFFERS_DIR: path.join(dir, "offers"),
    PROOFDESK_CHALLENGES_DIR: path.join(dir, "challenges"),
  });
  const { server, catalog } = await createApp(cfg);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let requests = 0;
  const ask = async (id, channel, { fresh = false } = {}) => {
    requests++;
    const q = channel === undefined ? "" : `?channel=${encodeURIComponent(channel)}${fresh ? "&fresh=1" : ""}`;
    const r = await fetch(`${origin}/api/offers/${id}/hub-status${q}`);
    return { code: r.status, body: await r.json() };
  };
  try {
    for (const [reply, expected] of [
      [{ channels: [hubChan()] }, "idle"],
      [{ channels: [closedChan({ pending_tlcs: [], received_tlc_balance: "0x0" })] }, "closed"],
      [{ channels: [hubChan({ offered_tlc_balance: "0x5fd8220" })] }, "busy"],
      [{ channels: [hubChan({ received_tlc_balance: "0x1" })] }, "busy"],
      [{ channels: [hubChan({ pending_tlcs: [{}] })] }, "busy"],
      [{ channels: [] }, "unknown"],
      [{ channels: [hubChan({ state: { state_name: "NegotiatingFunding" } })] }, "unknown"],
      [{ nothing: true }, "unknown"],
    ]) {
      channels = async () => reply;
      const res = await ask("of1", CHAN, { fresh: true });
      assert.equal(res.code, 200);
      assert.equal(res.body.status, expected, JSON.stringify(reply));
      assert.match(res.body.checked_at, /^\d{4}-\d\d-\d\dT/);
      assert.equal(res.body.withdrawn, false, "nothing here shows this offer's hash on a closed channel");
      assert.deepEqual(Object.keys(res.body).sort(), ["checked_at", "status", "withdrawn"]);
    }
    assert.equal((await fetch(`${origin}/api/offers/of1`)).status, 200, "an empty closed channel withdraws nothing: it proves no hash");
    channels = async () => { throw new Error("hub error"); };
    assert.equal((await ask("of1", CHAN, { fresh: true })).body.status, "unknown");

    // A 2 s cache serves polling; fresh=1 asks the hub again.
    channels = async () => ({ channels: [hubChan()] });
    const before = listCalls;
    assert.equal((await ask("of1", CHAN)).body.status, "idle");
    channels = async () => ({ channels: [hubChan({ offered_tlc_balance: "0x1" })] });
    assert.equal((await ask("of1", CHAN)).body.status, "idle");
    assert.equal(listCalls, before + 1);
    assert.equal((await ask("of1", CHAN, { fresh: true })).body.status, "busy");
    assert.equal(listCalls, before + 2);

    // A closed channel holding this offer's hash withdraws the offer at once, and only this one.
    channels = async () => ({ channels: [closedChan()] });
    const other = await ask("of2", CHAN, { fresh: true });
    assert.deepEqual([other.body.status, other.body.withdrawn], ["busy", false], "another offer's hash on the channel is busy and not withdrawn");
    const closed = await ask("of1", CHAN, { fresh: true });
    assert.deepEqual([closed.code, closed.body.status, closed.body.withdrawn], [200, "closed", true]);
    assert.equal(catalog.isRetired("of1"), true);
    assert.equal(catalog.isConsumed("of1"), false, "withdrawing never marks paid");
    const gone = await fetch(`${origin}/api/offers/of1`);
    assert.equal(gone.status, 410, "the withdrawn offer's GET refuses it");
    assert.match((await gone.json()).error, /withdrawn/);
    assert.equal((await fetch(`${origin}/api/offers/of2`)).status, 200, "the other offer is still served");
    const again = await ask("of1", CHAN, { fresh: true });
    assert.deepEqual([again.code, again.body.status, again.body.withdrawn], [200, "closed", true], "hub-status still answers for a withdrawn offer");
    const withdrawnStatus = await fetch(`${origin}/api/offers/of1/invoice-status`);
    assert.notEqual(withdrawnStatus.status, 410, "invoice-status still answers for a withdrawn offer");
    assert.deepEqual([(await withdrawnStatus.json()).withdrawn], [true], "and says it is withdrawn, so the page never sends it again");
    assert.equal((await fetch(`${origin}/api/offers/of1/receipt.bin`)).status, 200, "the published files stay");

    // A paid offer is never reported idle, whatever the hub says.
    channels = async () => ({ channels: [hubChan()] });
    const paid = await ask("settled1", CHAN, { fresh: true });
    assert.equal(paid.code, 200);
    assert.equal(paid.body.status, "unknown");

    for (const bad of [undefined, "", "44".repeat(32), "0x" + "44".repeat(31), "0x" + "44".repeat(33), "0x" + "4G".repeat(32), "0x" + "AB".repeat(32), "0X" + "44".repeat(32), ` ${CHAN}`]) {
      const r = await ask("of1", bad);
      assert.equal(r.code, 400, String(bad));
      assert.match(r.body.error, /channel/);
    }
    assert.equal((await ask("bad!id", CHAN)).code, 400);
    assert.equal((await ask("unknown-offer", CHAN)).code, 404);
    assert.equal((await fetch(`${origin}/api/offers/of1/hub-status?channel=${CHAN}`, { method: "POST" })).status, 404);

    // 60 requests per minute per client; the 61st is refused.
    let limited = false;
    while (requests < 70) {
      const r = await ask("of1", CHAN);
      if (r.code === 429) {
        assert.match(r.body.error, /too many/i);
        assert.equal(requests, 61);
        limited = true;
        break;
      }
      assert.equal(r.code, 200);
    }
    assert.equal(limited, true, "rate limit did not trigger");
    // The invoice-status quota is separate.
    assert.notEqual((await fetch(`${origin}/api/offers/of1/invoice-status`)).status, 429);
  } finally {
    server.closeAllConnections();
    server.close();
    hub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("HubChannelStatus retires on its own hash when a closed channel elsewhere lists a hashless TLC", async () => {
  const hashless = closedChan({ channel_id: "0x" + "46".repeat(32), pending_tlcs: [{ status: { Inbound: "AnnounceWaitAck" } }] });
  for (const channels of [[hashless, closedChan()], [closedChan(), hashless]]) {
    const checker = new HubChannelStatus({ hub: { call: async () => ({ channels }) } });
    const r = await checker.check(CHAN, { hash: OWN, fresh: true });
    assert.deepEqual([r.status, r.held], ["closed", true]);
  }
});

test("heldOffers holds unpaid offers whose hash any hub channel has pending, ready channels included, and holds nothing without a list", async () => {
  const H = (b) => "0x" + b.repeat(32);
  const { root, catalog } = sweepCatalog([["inflight", H("e5")], ["unrelated", H("e6")], ["unparsed", null]]);
  const ids = ["inflight", "unrelated", "unparsed"];
  const held = async (list) => [...(await heldOffers({ catalog, ids, list }))].sort();
  try {
    const readyTlc = hubChan({ received_tlc_balance: "0x1", pending_tlcs: [{ payment_hash: H("e5"), status: { Inbound: "AnnounceWaitAck" } }] });
    assert.deepEqual(await held({ channels: [readyTlc] }), ["inflight"], "a ChannelReady in-flight TLC holds its offer, and only it");
    assert.deepEqual(await held({ channels: [closedChan()] }), ["inflight", "unparsed"], "a closed channel's TLC holds, and an unparseable offer is held for safety while a channel that is not ready lists TLCs");
    assert.deepEqual(await held({ channels: [hubChan()] }), [], "nothing pending, nothing held");
    assert.deepEqual(await held(null), [], "no list: nothing held, serving never blocks");
    assert.deepEqual(await held({ nothing: true }), []);
    assert.deepEqual(await held({ channels: [closedChan({ pending_tlcs: [] }), hubChan()] }), [], "a closed channel with nothing pending holds nothing, not even an unparseable offer");
    assert.deepEqual(await held({ channels: [closedChan({ pending_tlcs: "x" })] }), ["unparsed"], "a channel that is not ready with an odd pending list holds the unparseable offer");
    let parses = 0;
    const counting = { invoiceText: (id) => catalog.invoiceText(id), hashOf: async (id, inv) => { parses++; return catalog.hashOf(id, inv); } };
    assert.deepEqual([...(await heldOffers({ catalog: counting, ids, list: { channels: [hubChan(), closedChan({ pending_tlcs: [] })] } }))], []);
    assert.equal(parses, 0, "with nothing pending anywhere no invoice is parsed");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("HubChannelList reuses one list (or one failure) for 5 s, shares concurrent reads, reads fresh on request, and logs once until it recovers", async () => {
  let now = 0;
  let calls = 0;
  let reply = async () => ({ channels: [] });
  const logs = [];
  const list = new HubChannelList({ hub: { call: async (method, params) => {
    calls++;
    assert.equal(method, "list_channels");
    assert.deepEqual(params, [{ include_closed: true }]);
    return reply();
  } }, now: () => now, log: (l) => logs.push(l) });
  const [a, b] = await Promise.all([list.read(), list.read()]);
  assert.equal(a, b);
  assert.equal(calls, 1, "concurrent reads share one hub call");
  now += 4900;
  assert.equal(await list.read(), a, "reused within 5 s");
  assert.equal(calls, 1);
  now += 200;
  reply = async () => { throw new Error("hub down"); };
  assert.equal(await list.read(), null);
  assert.equal(calls, 2);
  assert.equal(await list.read(), null, "a failure is reused, so a hanging hub delays one request per 5 s");
  assert.equal(calls, 2);
  assert.equal(await list.read({ fresh: true }), null, "a fresh read asks again");
  assert.equal(calls, 3);
  assert.equal(logs.length, 1, "one log line for a run of failures");
  reply = async () => ({ nothing: true });
  assert.equal(await list.read({ fresh: true }), null, "a malformed list is no list");
  reply = async () => ({ channels: [closedChan()] });
  now += 5000;
  assert.deepEqual((await list.read()).channels, [closedChan()]);
  reply = async () => { throw new Error("hub down again"); };
  now += 5000;
  assert.equal(await list.read(), null);
  assert.equal(logs.length, 2, "a new failure after a recovery logs again");
  const seen = { channels: [hubChan()] };
  list.seen(seen);
  assert.equal(await list.read(), seen, "a list a hub-status request read is reused");
  list.seen({ channels: "x" });
  assert.equal(await list.read(), seen, "a malformed hub-status list is not kept");
  assert.equal(await list.read({ fresh: true }), seen, "a failed fresh read keeps a list still within its 5 s");
  now += 5000;
  assert.equal(await list.read({ fresh: true }), null, "but not one past it");
});

test("withinBootBudget never waits past its budget, even for a sweep that hangs or fails", async () => {
  const t0 = Date.now();
  await withinBootBudget(new Promise(() => {}), 50);
  assert.ok(Date.now() - t0 < 2000);
  await withinBootBudget(Promise.reject(new Error("x")), 50);
  assert.equal(await withinBootBudget(Promise.resolve("done"), 50), "done");
});

// A server over a stock challenge "c1" with offers h1 (hash e5) and h2 (hash e6), and a hub whose
// channel list is `channels()`.
async function holdApp(channels, { listCalls = { n: 0 }, parse = async () => {}, researcher = null, retired = null } = {}) {
  const dir = tmp();
  // A payee node that reports every invoice open and records each cancel_invoice in `researcher`.
  const payeeNode = researcher && await new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      let b = "";
      for await (const c of req) b += c;
      const { method, id, params } = JSON.parse(b);
      const reply = (result) => res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
      if (method === "node_info") return reply({ pubkey: PAYEE });
      if (method === "get_invoice") return reply({ status: "Open", invoice: { data: { payment_hash: params[0].payment_hash } } });
      if (method === "cancel_invoice") {
        if (researcher.down) return res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { message: "payee node busy" } }));
        researcher.push(params[0].payment_hash);
        return reply({ status: "Cancelled" });
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { message: "unexpected" } }));
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
  const hub = await new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      let b = "";
      for await (const c of req) b += c;
      const { method, id, params } = JSON.parse(b);
      const reply = (result) => res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
      res.setHeader("content-type", "application/json");
      if (method === "node_info") return reply({ pubkey: "02" + "11".repeat(32) });
      if (method === "parse_invoice") {
        await parse();
        const hash = { fibt1h1: "0x" + "e5".repeat(32), fibt1h2: "0x" + "e6".repeat(32) }[params[0].invoice];
        return reply({ invoice: { data: { payment_hash: hash, attrs: [{ payee_public_key: PAYEE }] } } });
      }
      if (method === "list_channels") {
        listCalls.n++;
        try {
          return reply(await channels());
        } catch (e) {
          return res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { message: e.message } }));
        }
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { message: "unexpected" } }));
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
  const key = crypto.randomBytes(32);
  const ecdh = crypto.createECDH("secp256k1");
  ecdh.setPrivateKey(key);
  fs.writeFileSync(path.join(dir, "m.key"), key.toString("hex"));
  fs.mkdirSync(path.join(dir, "challenges"), { recursive: true });
  fs.writeFileSync(path.join(dir, "challenges", "c1.json"), JSON.stringify({ id: "c1", price_shannons: 100, maintainer_pubkey: ecdh.getPublicKey("hex", "compressed") }));
  for (const o of ["h1", "h2"]) {
    fs.mkdirSync(path.join(dir, "offers", o), { recursive: true });
    fs.writeFileSync(path.join(dir, "offers", o, "meta.json"), JSON.stringify({ challenge_id: "c1", payee: PAYEE }));
    fs.writeFileSync(path.join(dir, "offers", o, "receipt.bin"), "r");
    fs.writeFileSync(path.join(dir, "offers", o, "invoice.txt"), `fibt1${o}`);
  }
  fs.mkdirSync(path.join(dir, "pool"), { recursive: true });
  if (retired) fs.writeFileSync(path.join(dir, "pool", "retired.json"), JSON.stringify(retired));
  const cfg = loadConfig({
    PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/8238/ws/p2p/Qm",
    PROOFDESK_HUB_RPC: `http://127.0.0.1:${hub.address().port}`,
    PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"),
    PROOFDESK_POOL_DIR: path.join(dir, "pool"),
    PROOFDESK_OFFERS_DIR: path.join(dir, "offers"),
    PROOFDESK_CHALLENGES_DIR: path.join(dir, "challenges"),
    ...(payeeNode ? { PROOFDESK_RESEARCHER_RPC: `http://127.0.0.1:${payeeNode.address().port}`, PROOFDESK_RESEARCHER_PUBKEY: PAYEE } : {}),
  });
  const realSetInterval = globalThis.setInterval;
  const intervals = [];
  globalThis.setInterval = (fn, ms, ...rest) => {
    intervals.push({ fn, ms });
    return realSetInterval(fn, ms, ...rest);
  };
  let app;
  try {
    app = await createApp(cfg);
  } finally {
    globalThis.setInterval = realSetInterval;
  }
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const get = async (p) => {
    const r = await fetch(origin + p);
    return { code: r.status, body: await r.json() };
  };
  const close = () => {
    app.server.closeAllConnections();
    app.server.close();
    hub.closeAllConnections();
    hub.close();
    payeeNode?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { app, get, close, intervals, listCalls };
}

const inflightOnReady = () => ({ channels: [hubChan({ received_tlc_balance: "0x1", pending_tlcs: [{ payment_hash: "0x" + "e5".repeat(32), status: { Inbound: "AnnounceWaitAck" } }] })] });

test("an offer whose hash is in flight on the hub is held: never served by next, its GET answers 410, its invoice status says held; others are unaffected", async () => {
  const listCalls = { n: 0 };
  const s = await holdApp(async () => inflightOnReady(), { listCalls });
  try {
    await s.app.booted;
    for (let i = 0; i < 4; i++) {
      const next = await s.get("/api/offers/next?challenge=c1");
      assert.equal(next.code, 200);
      assert.equal(next.body.offer.offer_id, "h2", "the held offer was served, or its lease fallen back to");
    }
    const held = await s.get("/api/offers/h1");
    assert.equal(held.code, 410);
    assert.match(held.body.error, /in flight through the Proofdesk hub/);
    assert.doesNotMatch(held.body.error, /withdrawn/, "the hold is worded apart from a withdrawal");
    assert.equal((await s.get("/api/offers/h2")).code, 200);
    const status = await s.get("/api/offers/h1/invoice-status");
    assert.deepEqual([status.body.withdrawn, status.body.held], [false, true]);
    assert.deepEqual([(await s.get("/api/offers/h2/invoice-status")).body.held], [false]);
    assert.equal(s.app.catalog.isRetired("h1"), false, "a hold on a ready channel is not a withdrawal");
    assert.equal(s.app.catalog.isConsumed("h1"), false);
    assert.ok(listCalls.n <= 2, `the 5 s list is reused (${listCalls.n} hub calls)`);
    // Only h1 open and held: next serves nothing rather than the held offer.
    s.app.catalog.retire("h2", "test");
    const none = await s.get("/api/offers/next?challenge=c1");
    assert.equal(none.code, 404);
    assert.equal(none.body.held, true);
    assert.match(none.body.error, /payment to an offer for this challenge is in progress .* Try again in a few minutes/);
    s.app.catalog.retire("h1", "test");
    const gone = await s.get("/api/offers/next?challenge=c1");
    assert.deepEqual([gone.code, gone.body.held, gone.body.error], [404, undefined, "no unpaid offer for this challenge"], "nothing held: the plain wording");
  } finally {
    s.close();
  }
});

test("a hub that cannot be read holds nothing and blocks no serving", async () => {
  const s = await holdApp(async () => { throw new Error("hub down"); });
  try {
    await s.app.booted;
    const served = new Set();
    for (let i = 0; i < 4; i++) served.add((await s.get("/api/offers/next?challenge=c1")).body.offer.offer_id);
    assert.deepEqual([...served].sort(), ["h1", "h2"]);
    assert.equal((await s.get("/api/offers/h1")).code, 200);
    assert.equal((await s.get("/api/offers/h1/invoice-status")).body.held, false);
  } finally {
    s.close();
  }
});

test("after a restart with a fresh store, a payment the hub still shows in flight holds its offer at once", async () => {
  const s = await holdApp(async () => inflightOnReady());
  try {
    assert.equal(s.app.catalog.isRetired("h1"), false, "nothing was stored");
    assert.equal((await s.get("/api/offers/next?challenge=c1")).body.offer.offer_id, "h2");
    assert.equal((await s.get("/api/offers/h1")).code, 410);
  } finally {
    s.close();
  }
});

test("the boot sweep runs before serving and the 5-minute sweep is scheduled", async () => {
  const closedH1 = () => ({ channels: [closedChan({ pending_tlcs: [{ payment_hash: "0x" + "e5".repeat(32), status: { Inbound: "AnnounceWaitAck" } }] })] });
  const booting = await holdApp(async () => closedH1());
  try {
    await withinBootBudget(booting.app.booted, 5000);
    assert.equal(booting.app.catalog.isRetired("h1"), true, "the boot sweep did not retire the offer the hub holds");
    assert.equal(booting.app.catalog.isRetired("h2"), false);
  } finally {
    booting.close();
  }
  let reads = 0;
  const later = await holdApp(async () => {
    if (++reads === 1) throw new Error("hub down at boot");
    return closedH1();
  });
  try {
    await later.app.booted;
    assert.equal(later.app.catalog.isRetired("h1"), false);
    const timer = later.intervals.find(({ ms }) => ms === 5 * 60 * 1000);
    assert.ok(timer, "no 5-minute sweep was scheduled");
    timer.fn();
    for (let i = 0; i < 100 && !later.app.catalog.isRetired("h1"); i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(later.app.catalog.isRetired("h1"), true, "the 5-minute sweep did not retire the offer");
  } finally {
    later.close();
  }
});

test("boot completes within its budget when the hub's channel list hangs, and serving waits at most once per 5 s", async () => {
  const s = await holdApp(() => new Promise(() => {}));
  try {
    const t0 = Date.now();
    await withinBootBudget(s.app.booted, 200);
    assert.ok(Date.now() - t0 < 3000);
    await s.app.booted;
    const t1 = Date.now();
    assert.equal((await s.get("/api/offers/h1")).code, 200, "serving does not wait on the hub");
    assert.equal((await s.get("/api/offers/next?challenge=c1")).code, 200);
    assert.ok(Date.now() - t1 < 1000, `a failed list read is reused (${Date.now() - t1} ms)`);
  } finally {
    s.close();
  }
});

test("a hub that hangs on parse_invoice delays serving at most about a second and holds the unparsed offers for safety", async () => {
  const closedOther = () => ({ channels: [closedChan({ pending_tlcs: [{ payment_hash: "0x" + "e9".repeat(32), status: { Inbound: "AnnounceWaitAck" } }] })] });
  const s = await holdApp(async () => closedOther(), { parse: () => new Promise(() => {}) });
  try {
    await withinBootBudget(s.app.booted, 100);
    const t0 = Date.now();
    const next = await s.get("/api/offers/next?challenge=c1");
    assert.ok(Date.now() - t0 < 2500, `next waited ${Date.now() - t0} ms`);
    assert.equal(next.code, 404, "an offer whose hash could not be read while a closed channel lists TLCs was served");
    const t1 = Date.now();
    assert.equal((await s.get("/api/offers/h1")).code, 410);
    assert.ok(Date.now() - t1 < 2500);
  } finally {
    s.close();
  }
});

test("retire cancels the withdrawn offer's open invoice on the payee node, best effort, and never a paid, held or foreign one", async () => {
  const H = (b) => "0x" + b.repeat(32);
  const calls = [];
  const logs = [];
  const status = { [H("e5")]: "Open", [H("e6")]: "Received", [H("e7")]: "Open", [H("e8")]: "Open", [H("ea")]: "Open" };
  const receiver = { async call(method, [{ payment_hash }]) {
    calls.push([method, payment_hash]);
    if (payment_hash === H("e8")) throw new Error("payee node down");
    if (method === "get_invoice") return { status: status[payment_hash], invoice: { data: { payment_hash: payment_hash === H("ea") ? H("eb") : payment_hash } } };
    if (method === "cancel_invoice") return { status: "Cancelled" };
    throw new Error("unexpected");
  } };
  const { root, catalog } = sweepCatalog([["open", H("e5")], ["received", H("e6")], ["paid", H("e7")], ["down", H("e8")], ["elsewhere", H("e9")], ["mismatch", H("ea")], ["held", H("ec")]],
    { consumed: ["paid"], receiver, log: (l) => logs.push(l) });
  const settle = () => new Promise((r) => setTimeout(r, 50));
  try {
    assert.equal(catalog.retire("open", "hub_closed_channel"), true, "retire never waits for the cancel");
    await settle();
    assert.deepEqual(calls, [["get_invoice", H("e5")], ["cancel_invoice", H("e5")]]);
    calls.length = 0;
    assert.equal(catalog.retire("open", "again"), false);
    await settle();
    assert.deepEqual(calls, [], "an offer already retired is not cancelled again");
    catalog.retire("received", "x");
    catalog.retire("paid", "x");
    catalog.retire("elsewhere", "x");
    catalog.retire("mismatch", "x");
    await settle();
    assert.deepEqual(calls, [["get_invoice", H("e6")], ["get_invoice", H("ea")]], "only an Open invoice of this payee, unpaid, with the same hash is cancelled");
    assert.equal(await catalog.cancelInvoice("paid"), "skipped: not a withdrawn unpaid offer");
    assert.equal(await catalog.cancelInvoice("held"), "skipped: not a withdrawn unpaid offer", "a held offer is never cancelled");
    assert.equal(await catalog.cancelInvoice("received"), "skipped: the payee reports it Received");
    assert.equal(await catalog.cancelInvoice("elsewhere"), "skipped: the invoice names another payee");
    assert.equal(catalog.retire("down", "x"), true, "a payee node error never blocks the retire");
    await settle();
    assert.equal(catalog.isRetired("down"), true);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /invoice cancel for withdrawn offer down failed: payee node down/);
    calls.length = 0;
    await catalog.cancelRetired();
    assert.deepEqual(calls, [["get_invoice", H("e8")]], "only the failed cancel is tried again; settled ones are not asked again");
    assert.equal(await new Catalog({ challengesDir: root, offersDir: path.join(root, "offers"), consumedFile: path.join(root, "consumed.json"), hub: null, maintainerPubkey: "00" }).cancelInvoice("open"), "skipped: no payee node configured");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a held offer is never cancelled on the payee node, and the hub-status route cancels only what it retires", async () => {
  const H = (b) => "0x" + b.repeat(32);
  const calls = [];
  const receiver = { async call(method, [{ payment_hash }]) {
    calls.push(method);
    return { status: "Open", invoice: { data: { payment_hash } } };
  } };
  const { root, catalog } = sweepCatalog([["inflight", H("e5")]], { receiver });
  try {
    const readyTlc = hubChan({ received_tlc_balance: "0x1", pending_tlcs: [{ payment_hash: H("e5"), status: { Inbound: "AnnounceWaitAck" } }] });
    assert.deepEqual([...(await heldOffers({ catalog, ids: ["inflight"], list: { channels: [readyTlc] } }))], ["inflight"]);
    await quarantineTainted({ catalog, answer: { channels: [readyTlc] } });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(calls, [], "holding or sweeping a ready channel cancels nothing");
    await quarantineTainted({ catalog, answer: { channels: [closedChan({ pending_tlcs: [{ payment_hash: H("e5"), status: { Inbound: "AnnounceWaitAck" } }] })] } });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(calls, ["get_invoice", "cancel_invoice"], "the sweep's retire cancels the invoice");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the Pay-time GET and invoice-status with fresh=1 read the hub's list afresh, at most once a second however many ask", async () => {
  const listCalls = { n: 0 };
  let inflight = false;
  const s = await holdApp(async () => (inflight ? inflightOnReady() : { channels: [] }), { listCalls });
  try {
    await s.app.booted;
    assert.equal((await s.get("/api/offers/h1")).code, 200);
    const base = listCalls.n;
    inflight = true;
    assert.equal((await s.get("/api/offers/h1")).code, 200, "a plain GET uses the shared list");
    assert.equal(listCalls.n, base);
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal((await s.get("/api/offers/h1?fresh=1")).code, 410, "the Pay-time GET saw the payment now in flight");
    assert.equal(listCalls.n, base + 1);
    const flood = await Promise.all(Array.from({ length: 20 }, () => s.get("/api/offers/h2?fresh=1")));
    assert.ok(flood.every((r) => r.code === 200));
    assert.equal(listCalls.n, base + 1, "a flood of fresh requests within a second asks the hub no more");
    await new Promise((r) => setTimeout(r, 1100));
    inflight = false;
    assert.equal((await s.get("/api/offers/h1/invoice-status?fresh=1")).body.held, false, "invoice-status fresh=1 reads afresh too");
    assert.equal(listCalls.n, base + 2);
  } finally {
    s.close();
  }
});

test("the server cancels a withdrawn offer's invoice on the payee node, and never a held one", async () => {
  const cancels = [];
  const closedH1 = () => ({ channels: [closedChan({ pending_tlcs: [{ payment_hash: "0x" + "e5".repeat(32), status: { Inbound: "AnnounceWaitAck" } }] }),
    hubChan({ received_tlc_balance: "0x1", pending_tlcs: [{ payment_hash: "0x" + "e6".repeat(32), status: { Inbound: "AnnounceWaitAck" } }] })] });
  const s = await holdApp(async () => closedH1(), { researcher: cancels });
  try {
    await s.app.booted;
    for (let i = 0; i < 100 && cancels.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(cancels, ["0x" + "e5".repeat(32)], "the withdrawn offer's invoice was not cancelled");
    assert.equal((await s.get("/api/offers/h2")).code, 410, "h2 is held");
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(cancels, ["0x" + "e5".repeat(32)], "a held offer's invoice was cancelled");
  } finally {
    s.close();
  }
});

test("withdrawn offers' invoices are cancelled at boot, a failed cancel is retried by the 5-minute sweep, and a settled one is not asked again", async () => {
  const cancels = [];
  cancels.down = true;
  const s = await holdApp(async () => ({ channels: [] }), { researcher: cancels, retired: { h1: { reason: "operator_seed", at: "2026-12-17T00:00:00.000Z" } } });
  const wait = async (until) => {
    for (let i = 0; i < 150 && !until(); i++) await new Promise((r) => setTimeout(r, 20));
  };
  try {
    await s.app.booted;
    await wait(() => s.app.catalog.cancelSettled.size > 0 || cancels.length > 0);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(cancels.length, 0, "the payee node refused the boot cancel");
    cancels.down = false;
    const timer = s.intervals.find(({ ms }) => ms === 5 * 60 * 1000);
    timer.fn();
    await wait(() => cancels.length > 0);
    assert.deepEqual([...cancels], ["0x" + "e5".repeat(32)], "the 5-minute sweep did not retry the failed cancel");
    timer.fn();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(cancels.length, 1, "a cancelled invoice is not asked again");
    assert.equal(s.app.catalog.isRetired("h2"), false);
  } finally {
    s.close();
  }
});

test("at boot an offer withdrawn before this release has its invoice cancelled", async () => {
  const cancels = [];
  const s = await holdApp(async () => ({ channels: [] }), { researcher: cancels, retired: { h2: { reason: "operator_seed", at: "2026-12-17T00:00:00.000Z" } } });
  try {
    await s.app.booted;
    for (let i = 0; i < 150 && cancels.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(cancels, ["0x" + "e6".repeat(32)]);
  } finally {
    s.close();
  }
});
