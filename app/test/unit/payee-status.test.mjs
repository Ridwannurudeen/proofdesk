import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { classifyInvoiceStatus, PayeeStatus } from "../../server/routes.mjs";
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
