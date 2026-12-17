import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { classifyHubChannel, classifyInvoiceStatus, HubChannelStatus, PayeeStatus } from "../../server/routes.mjs";
import { loadConfig } from "../../server/config.mjs";
import { createApp } from "../../server/index.mjs";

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
const hubChan = (extra = {}) => ({ channel_id: CHAN, state: { state_name: "ChannelReady" }, offered_tlc_balance: "0x0", received_tlc_balance: "0x0", ...extra });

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

test("HubChannelStatus maps errors and timeouts to unknown, caches only idle or busy for at most 2 s, and fresh asks on its own", async () => {
  let now = 1000;
  let calls = 0;
  let reply = async () => ({ channels: [hubChan()] });
  const hub = {
    async call(method, params) {
      calls++;
      assert.equal(method, "list_channels");
      assert.deepEqual(params, [{}]);
      return reply();
    },
  };
  const checker = new HubChannelStatus({ hub, ttlMs: 10000, timeoutMs: 30, now: () => now });
  assert.equal((await checker.check(CHAN)).status, "idle");
  assert.equal(calls, 1);
  reply = async () => ({ channels: [hubChan({ offered_tlc_balance: "0x1" })] });
  now += 1500;
  assert.equal((await checker.check(CHAN)).status, "idle", "served from the cache within 2 s");
  assert.equal(calls, 1);
  assert.equal((await checker.check(CHAN, { fresh: true })).status, "busy", "fresh bypasses the cache");
  assert.equal(calls, 2);
  now += 2100; // past the 2000 ms clamp
  reply = async () => { throw new Error("hub down"); };
  assert.equal((await checker.check(CHAN)).status, "unknown");
  reply = async () => new Promise(() => {}); // hangs forever
  assert.equal((await checker.check(CHAN)).status, "unknown", "a hang times out as unknown");
  reply = async () => ({ channels: [] });
  assert.equal((await checker.check(CHAN)).status, "unknown");
  const before = calls;
  reply = async () => ({ channels: [hubChan()] });
  assert.equal((await checker.check(CHAN)).status, "idle", "unknown is never cached");
  assert.equal(calls, before + 1);
  // Concurrent polls share one hub call.
  now += 2100;
  const [a, b] = await Promise.all([checker.check(CHAN), checker.check(CHAN)]);
  assert.equal(a.status, "idle");
  assert.equal(b.status, "idle");
  assert.equal(calls, before + 2);
  // Fresh calls each ask the hub on their own; a plain call still shares its own call.
  let finish;
  now += 2100;
  const held = new Promise((resolve) => { finish = () => resolve({ channels: [hubChan({ received_tlc_balance: "0x2" })] }); });
  reply = () => held;
  const pending = [checker.check(CHAN, { fresh: true }), checker.check(CHAN, { fresh: true }), checker.check(CHAN)];
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, before + 5, "two fresh calls and one plain call made three separate hub calls");
  finish();
  assert.deepEqual((await Promise.all(pending)).map((r) => r.status), ["busy", "busy", "busy"]);
  assert.equal(calls, before + 5);
  reply = async () => ({ channels: [hubChan()] });
  assert.equal((await checker.check(CHAN, { fresh: true })).status, "idle", "a later fresh call asks the hub again");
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
  const { server } = await createApp(cfg);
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
    }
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
