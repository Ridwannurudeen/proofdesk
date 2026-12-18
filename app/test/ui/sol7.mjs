import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { payEnabled, setUpChannel, step } from "../e2e/hosted-journey.mjs";
import { encodeInputBytes } from "../../web/js/kit.js";
import { regressionTest } from "../../web/js/regression.js";
import { findChrome } from "../../tools/lib.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const files = new Map([["/", "app/web/index.html"], ["/app", "app/web/app.html"], ["/verify.html", "app/web/verify.html"]]);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = files.get(pathname) ?? (/^\/(js|css|wasm)\/[\w.-]+$/.test(pathname) &&
    (pathname.startsWith("/wasm/") ? "verify-wasm/pkg/" + path.basename(pathname) : "app/web" + pathname));
  try {
    if (!file) throw new Error("unknown fixture path");
    const bytes = await readFile(path.join(root, file));
    res.writeHead(200, {
      "content-type": types[path.extname(file)],
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-embedder-policy": "require-corp",
    });
    res.end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});

let browser;
let origin;
let app;
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  app = `${origin}/app`;
  browser = await chromium.launch({ executablePath: findChrome() });
});
after(async () => {
  await browser?.close();
  server.close();
});

const digest = (v) => createHash("sha256").update(v).digest("hex");
const signer = "02" + "11".repeat(32);
const hub = "02" + "22".repeat(32);
const seller = "03" + "33".repeat(32);
const channel = "0x" + "44".repeat(32);
const challengeIds = ["chrono-1705", "molecule-117"];
const fullRouteDelayMs = 10000;

async function fixture(t, { count = 3, empty = false, badOpening = false, immediate = false, available = challengeIds, balanceDelay = 0, pendingPolls = 0, failed = false, holdReadiness = false, loseFirstHandoff = false, routing = null, payeeStatus = "unpaid", hubStatus = "unknown" } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  const stats = { handoffs: 0, handoffRequests: [], next: 0, payeeStatus, invoiceStatusCalls: 0, invoiceStatusQueries: [], hubStatus, hubStatusCalls: 0, hubStatusQueries: [] };
  const claims = new Set();
  const catalogue = Object.fromEntries(challengeIds.map((id) => {
    const challenge = { id, title: id, repo: "example/demo", old_rev: "1".repeat(40), rule: "The result survives storage.", image_id: "0".repeat(64), price_shannons: 100000000, network: "testnet", maintainer_pubkey: signer };
    return [id, { id, challenge, offers_open: available.includes(id) ? count : 0 }];
  }));
  const invoices = {};
  const offers = {};
  for (const [id, { challenge }] of Object.entries(catalogue)) {
    for (let i = 0; i < count; i++) {
      const k = randomBytes(32).toString("hex");
      const H = digest(Buffer.from(k, "hex"));
      const offerId = `${id}-${i}`;
      const invoice = `fixture-invoice-${offerId}`;
      const journal = { H, M: signer, payee: seller, challenge_sha256: digest(JSON.stringify(challenge)), C: "01" };
      offers[offerId] = { offer_id: offerId, invoice, receipt_b64: Buffer.from(JSON.stringify(journal)).toString("base64"), meta: { challenge_id: id, payee: seller } };
      invoices[invoice] = { H, k };
    }
  }
  const nodeStub = `
    const invoices = ${JSON.stringify(invoices)};
    const key = "proofdesk.keys";
    export const hasNodeState = () => localStorage.getItem(key) !== null;
    export const isNotFound = (e) => e.message === "payment session not found";
    export class BuyerNode {
      async start({ keys } = {}) {
        this.funded = !keys;
        this.info = { pubkey: ${JSON.stringify(signer)} };
        this.fiber = { newInvoice: async () => ({ invoice_address: "different" }) };
      }
      async stop() {}
      async connectHub() {}
      async hubConnected() { return localStorage.getItem("fixture.hub-connected") !== "0"; }
      async hubChannels() {
        const settledBalance = localStorage.getItem("fixture.settled-balance");
        if (settledBalance !== null && ++this.balanceReads > ${balanceDelay}) {
          localStorage.setItem("fixture.balance", settledBalance);
          localStorage.removeItem("fixture.settled-balance");
        }
        const pending = localStorage.getItem("fixture.pending-tlcs");
        const one = (id) => ({ channel_id: id, state: { state_name: localStorage.getItem("fixture.state") ?? "ChannelReady" }, enabled: true, local_balance: localStorage.getItem("fixture.balance") ?? "1000000000",
          offered_tlc_balance: localStorage.getItem("fixture.offered") ?? "0x0", received_tlc_balance: "0x0",
          ...(pending ? { pending_tlcs: JSON.parse(pending) } : {}) });
        if (!this.funded) return [];
        return localStorage.getItem("fixture.channels") === "2" ? [one(${JSON.stringify(channel)}), one("0x" + "45".repeat(32))] : [one(${JSON.stringify(channel)})];
      }
      async status() { return { connected: true, channels: this.funded ? 1 : 0, spendable: 1_000_000_000n }; }
      async waitUsable() {
        while (${holdReadiness} && localStorage.getItem("fixture.channel-ready") !== "1") {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return this.status();
      }
      async parseInvoice(invoice) {
        const H = invoices[invoice]?.H ?? "ab".repeat(32);
        const timestamp = Date.now() - Number(localStorage.getItem("fixture.invoice-age") ?? 0);
        return { currency: "Fibt", amount: 100000000, data: { payment_hash: H, timestamp, attrs: [
          { payee_public_key: ${JSON.stringify(seller)} }, { hash_algorithm: "sha256" }, { expiry_time: 3600 },
        ] } };
      }
      async sendPayment(invoice, maxFee) {
        if (!this.funded) throw new Error("no funded channel");
        localStorage.setItem("fixture.sends", String(Number(localStorage.getItem("fixture.sends") ?? 0) + 1));
        localStorage.setItem("fixture.last-max-fee", String(maxFee ?? ""));
        if (localStorage.getItem("fixture.fail-send") === "1") throw new Error("fixture send refused");
        const { H, k } = invoices[invoice];
        const p = { status: ${failed} ? "Failed" : "Success", payment_preimage: ${badOpening} ? "!" : k, fee: "0x64", created_at: "0x100", last_updated_at: "0x200" };
        if (localStorage.getItem("fixture.hold-send") === "1") {
          // The node knows the payment and has it in flight while the send is held.
          localStorage.setItem("fixture.payment." + H, JSON.stringify({ status: "Inflight" }));
          while (localStorage.getItem("fixture.hold-send") === "1") await new Promise((resolve) => setTimeout(resolve, 20));
        }
        this.polls = 0;
        localStorage.setItem("fixture.payment." + H, JSON.stringify(p));
        this.balanceReads = 0;
        const balance = (BigInt(localStorage.getItem("fixture.balance") ?? "1000000000") - 100000100n).toString();
        localStorage.setItem(${balanceDelay} === 0 ? "fixture.balance" : "fixture.settled-balance", balance);
        performance.mark("fixture-payment-success");
        return ${immediate} ? { payment_hash: H, status: "Success" } : { payment_hash: H };
      }
      async getPayment(hash) {
        performance.mark("fixture-payment-poll");
        const lookup = localStorage.getItem("fixture.lookup");
        if (lookup === "error") throw new Error("status unavailable");
        if (lookup === "Failed") return { status: "Failed", failed_error: "fixture failure" };
        if (lookup) return { status: lookup };
        const payment = localStorage.getItem("fixture.payment." + hash.replace(/^0x/, ""));
        if (!payment) throw new Error("payment session not found");
        if (${immediate} && !localStorage.getItem("fixture.reconciliation")) throw new Error("status unavailable");
        if (this.polls++ < ${pendingPolls}) return { status: "Inflight" };
        return JSON.parse(payment);
      }
    }
  `;
  if (routing) {
    await context.route("**/vendor-bundle/yaml.js", (route) => route.fulfill({
      contentType: "text/javascript",
      body: "export const parseDocument = () => ({ setIn() {}, toString() { return ''; } });",
    }));
    await context.route("**/vendor/fiber-js.js", (route) => route.fulfill({ contentType: "text/javascript", body: nodeStub + `
      const hub = ${JSON.stringify(hub)};
      const seller = ${JSON.stringify(seller)};
      const routing = ${JSON.stringify(routing)};
      window.fixturePayments = [];
      export const randomSecretKey = () => new Uint8Array(32);
      export class Fiber extends BuyerNode {
        getDefaultConfig() { return ""; }
        async start(_config, _fiberKey, _ckbKey, _chainSpec, _logLevel, prefix) {
          this.funded = prefix === "/wasm";
        }
        async nodeInfo() { return { pubkey: ${JSON.stringify(signer)} }; }
        async listPeers() { return { peers: [{ pubkey: hub }] }; }
        async listChannels() { return { channels: await this.hubChannels() }; }
        async parseInvoice({ invoice }) { return super.parseInvoice(invoice); }
        async getPayment({ payment_hash }) { return super.getPayment(payment_hash); }
        async sendPayment(params) {
          window.fixturePayments.push(params);
          if (!params.dry_run) return super.sendPayment(params.invoice);
          // A channel the hub closed: the node still lists it ready, but no route can be built.
          if (localStorage.getItem("fixture.route-dead") === "1") throw new Error("Failed to build route, max outbound liquidity 0");
          if (params.target_pubkey !== seller) return;
          window.fixtureFullRouteAt ??= performance.now() + ${fullRouteDelayMs};
          if (params.trampoline_hops) {
            if (routing === "unsupported") {
              throw new Error("Failed to build route; trampoline hop does not support trampoline routing; request body must be omitted");
            }
          } else if (routing === "unsupported" ? localStorage.getItem("fixture.full-route") !== "ready" : performance.now() < window.fixtureFullRouteAt) {
            throw new Error("Failed to build route");
          }
        }
      }
    ` }));
  } else {
    await context.route("**/js/node.js", (route) => route.fulfill({ contentType: "text/javascript", body: nodeStub }));
  }
  await context.route("**/fixture-wasm.js", (route) => route.fulfill({ contentType: "text/javascript", body: `
    const receipts = ${JSON.stringify(Object.values(offers).map((offer) => Buffer.from(offer.receipt_b64, "base64").toString()))};
    export const verify_challenge_signature = () => true;
    export function verify_receipt(bytes) {
      const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (!receipts.includes(json)) throw new Error("invalid fixture receipt");
      return json;
    }
    export const open_report = () => Uint8Array.of(65, ...new Uint8Array(1023));
    export const replay = (_id, _x, which) => JSON.stringify({ verdict: which === "old" ? "fails" : "passes", detail: "Fixture verdict" });
  ` }));
  await context.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const [, , a, b, c] = url.pathname.split("/");
    const json = (data, status = 200) => route.fulfill({ status, json: data });
    if (a === "config") return json({ wasmEntry: "/fixture-wasm.js", hubPubkey: hub, researcherPubkey: routing ? seller : null, recordedRun: true });
    if (a === "demo-maintainer-key") return json({ pubkey: signer });
    if (a === "health") return json({ can_carry: true });
    if (a === "handoff") {
      const body = route.request().postDataJSON();
      stats.handoffRequests.push(body);
      if (!body.claim_id || !claims.has(body.claim_id)) stats.handoffs++;
      if (body.claim_id) claims.add(body.claim_id);
      if (loseFirstHandoff && stats.handoffRequests.length === 1) return route.abort("aborted");
      const keys = routing ? JSON.stringify({ fiber: "00", ckb: "00" }) : "fixture-keys";
      return empty ? json({ error: "no pre-opened channel is free right now" }, 503) : json({ id: "fixture", dump: { keys, dbs: [] } });
    }
    if (a === "challenges") {
      if (!b) return json(Object.values(catalogue));
      if (c === "file") return json(catalogue[b].challenge);
      if (c === "signature") return route.fulfill({ body: "fixture signature" });
    }
    if (a === "offers") {
      if (b === "next") {
        const id = url.searchParams.get("challenge");
        return json({ offer: offers[`${id}-${stats.next++ % count}`], decoy_invoice: "different" });
      }
      if (c === "settled") return json({ fix: { fixed_rev: "2".repeat(40) } });
      if (c === "invoice-status") {
        stats.invoiceStatusCalls++;
        stats.invoiceStatusQueries.push(url.search);
        const next = typeof stats.payeeStatus === "function" ? stats.payeeStatus(stats.invoiceStatusCalls) : stats.payeeStatus;
        if (next === "abort") return route.abort("failed");
        if (next === "http500") return json({ error: "server error" }, 500);
        // "withdrawn" and "held": the payee reports unpaid, but the server has the offer off sale.
        if (next === "withdrawn" || next === "held") return json({ status: "unpaid", withdrawn: next === "withdrawn", held: next === "held" });
        return json({ status: next });
      }
      if (c === "hub-status") {
        stats.hubStatusCalls++;
        stats.hubStatusQueries.push(url.search);
        return (async () => {
          const next = typeof stats.hubStatus === "function" ? await stats.hubStatus(stats.hubStatusCalls, url.searchParams.get("fresh") === "1") : stats.hubStatus;
          if (next === "abort") return route.abort("failed");
          if (next === "http500") return json({ error: "server error" }, 500);
          // The real server withdraws an offer whose hash the closed channel holds; hubWithdrawn
          // false plays a closed channel listing no pending payment.
          return json({ status: next, withdrawn: next === "closed" && stats.hubWithdrawn !== false });
        })();
      }
      if (stats.retired?.has(b)) return json({ error: "this offer has been withdrawn: a payment to it is held on a payment channel the Proofdesk hub closed, so it must not be paid again. Open the challenge for a fresh offer." }, 410);
      return json(offers[b]);
    }
    return json({ error: "unconfigured fixture" }, 404);
  });
  return { context, page, stats, invoices };
}

const pay = (page) => page.getByRole("button", { name: /Pay .* & open/ });
const review = (page) => page.getByRole("heading", { name: "Review and pay" }).waitFor();
const setup = (page) => page.getByRole("button", { name: "Set up payment channel", exact: true });
const sentCount = (page) => page.evaluate(() => Number(localStorage.getItem("fixture.sends") ?? 0));
// The current flow: a separate trusted setup press, then a fresh trusted Pay click once ready.
async function buy(page) {
  await setUpChannel(page, 4000);
  await (await payEnabled(page, 4000)).click();
}
const shot = (page, name) => process.env.PROOFDESK_UI_SHOTS && page.screenshot({ path: path.join(process.env.PROOFDESK_UI_SHOTS, `${name}.png`), fullPage: true });

test("18. Readiness records peer and channel transitions and first route failure and success", async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  await context.route("**/vendor/fiber-js.js", (route) => route.fulfill({ contentType: "text/javascript", body: "export class Fiber {} export const randomSecretKey = () => new Uint8Array(32);" }));
  await context.route("**/vendor-bundle/yaml.js", (route) => route.fulfill({ contentType: "text/javascript", body: "export const parseDocument = () => ({});" }));
  const page = await context.newPage();
  await page.goto(origin + "/verify.html");
  const result = await page.evaluate(async ({ hub, seller }) => {
    const { BuyerNode } = await import("/js/node.js");
    const buyer = new BuyerNode({ hubPubkey: hub, researcherPubkey: seller });
    let connected = false;
    let channelReads = 0;
    let researcherAttempts = 0;
    const sends = [];
    buyer.fiber = {
      listPeers: async () => ({ peers: connected ? [{ pubkey: hub }] : [] }),
      connectPeer: async () => { connected = true; },
      listChannels: async () => ({ channels: [{
        state: { state_name: channelReads++ === 0 ? "Reestablishing" : "ChannelReady" },
        enabled: true, local_balance: "1000000000",
      }] }),
      sendPayment: async (params) => {
        sends.push(params);
        if (params.target_pubkey === seller && researcherAttempts++ === 0) {
          throw new Error('ErrorObject { code: ServerError(-32000), message: "Send payment error: Failed to build route, PathFind error: no path found", data: None }');
        }
      },
    };
    const readiness = { channelStates: {}, dryRuns: {} };
    const state = await buyer.waitUsable(5000, readiness);
    return { readiness, connected: state.connected, sends };
  }, { hub, seller });
  assert.equal(result.connected, true);
  const { readiness } = result;
  assert.ok(Number.isFinite(readiness.peerConnected));
  assert.ok(readiness.channelStates.Reestablishing <= readiness.channelStates.ChannelReady);
  for (const leg of ["hub", "researcher"]) {
    assert.ok(Number.isFinite(readiness.dryRuns[leg].first.at), leg);
    assert.ok(Number.isFinite(readiness.dryRuns[leg].first.duration), leg);
    assert.ok(Number.isFinite(readiness.dryRuns[leg].success.at), leg);
  }
  assert.match(readiness.dryRuns.researcher.first.error, /failed to build route/i);
  assert.doesNotMatch(JSON.stringify(readiness), /request body/);
  assert.ok(readiness.dryRuns.researcher.first.at < readiness.dryRuns.researcher.success.at);
  assert.ok(result.sends.every(({ dry_run, keysend, amount }) => dry_run === true && keysend === true && amount === "0x5f5e100"));
  const researcher = result.sends.filter(({ target_pubkey }) => target_pubkey === seller);
  assert.equal(researcher.length, 2);
  assert.ok(researcher.every(({ trampoline_hops }) => trampoline_hops?.[0] === hub));
});

for (const routing of ["trampoline", "unsupported"]) {
  test(`19. ${routing === "trampoline" ? "Trampoline enables Pay before full-route gossip" : "Unsupported trampoline waits for the full route"} and the browser pays once`, async (t) => {
    const { page, stats } = await fixture(t, { routing });
    await page.goto(app + "#/c/chrono-1705");
    await review(page);
    assert.equal(stats.handoffs, 0);
    await setup(page).click();
    await page.waitForFunction((seller) => window.fixturePayments.some((params) =>
      params.dry_run && params.target_pubkey === seller && params.trampoline_hops), seller);
    if (routing === "unsupported") {
      await page.waitForFunction((seller) => window.fixturePayments.some((params) =>
        params.dry_run && params.target_pubkey === seller && !params.trampoline_hops), seller);
      assert.equal(await pay(page).isDisabled(), true);
      await page.evaluate(() => localStorage.setItem("fixture.full-route", "ready"));
    }
    const table = t.mock.method(console, "table", () => {});
    await step("Fixture purchase", async () => {
      const action = await payEnabled(page, 4000);
      const probes = await page.evaluate(() => window.fixturePayments);
      assert.ok(probes.every(({ dry_run }) => dry_run));
      const researcher = probes.filter(({ target_pubkey }) => target_pubkey === seller);
      assert.deepEqual(researcher[0].trampoline_hops, [hub]);
      assert.equal(researcher[0].max_fee_amount, "0x7a120");
      if (routing === "trampoline") {
        assert.equal(researcher.length, 1);
        assert.ok(await page.evaluate(() => performance.now() < window.fixtureFullRouteAt));
      } else {
        assert.equal(researcher.filter(({ trampoline_hops }) => trampoline_hops).length, 1);
      }
      assert.equal(await sentCount(page), 0, "setup and readiness sent a payment");
      await action.click();
      await page.getByRole("heading", { name: "Report opened" }).waitFor();
    }, page, true);
    assert.equal(stats.handoffs, 1);
    const { sends, timings } = await page.evaluate(() => ({
      sends: window.fixturePayments.filter(({ dry_run }) => !dry_run),
      timings: window.__pdTimings,
    }));
    assert.equal(sends.length, 1);
    assert.equal(sends[0].invoice, "fixture-invoice-chrono-1705-0");
    assert.deepEqual(sends[0].trampoline_hops, routing === "trampoline" ? [hub] : undefined);
    const path = routing === "trampoline" ? "trampoline" : "full route";
    assert.equal(timings.paymentRoute, path);
    const { success } = timings.channelReadiness.dryRuns.researcher;
    assert.ok(success.at < timings.payPressed);
    assert.equal(success.path, path);
    assert.equal(table.mock.callCount(), 1);
    const [rows] = table.mock.calls[0].arguments;
    assert.equal(rows.find(({ stage }) => stage === "sendingPayment").path, path);
    const firstSuccess = rows.find(({ stage }) => stage === "researcher dry-run success");
    assert.equal(firstSuccess.path, path);
    assert.equal(firstSuccess["ms from navigation"], Math.round(success.at));
    if (routing === "unsupported") {
      const firstAttempt = rows.find(({ stage }) => stage === "researcher dry-run first");
      assert.equal(firstAttempt.path, "trampoline");
      assert.equal(firstAttempt.error, "does not support trampoline routing");
      assert.doesNotMatch(JSON.stringify(rows), /request body/);
    }
  });
}

test("19. Hosted Pay wait prints preparation timing when its budget expires", async (t) => {
  const { page } = await fixture(t, { holdReadiness: true });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await setup(page).click();
  await page.waitForFunction(() => window.__pdTimings.fundedNodeStarted != null);
  const table = t.mock.method(console, "table", () => {});
  await assert.rejects(step("Fixture purchase", () => payEnabled(page, 100), page, true),
    /Timeout 100ms exceeded.*Setting up your payment channel/s);
  assert.equal(table.mock.callCount(), 1);
  const [rows] = table.mock.calls[0].arguments;
  assert.ok(rows.some(({ stage }) => stage === "fundedNodeStarted"));
  assert.ok(rows.every((row) => row["ms from Pay"] === ""));
});

test("18. A Pay click before the channel is ready sends nothing; a fresh click after readiness sends once", async (t) => {
  const { page, stats } = await fixture(t, { holdReadiness: true });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await setup(page).click();
  await page.waitForFunction(() => window.proofdesk.state.funding !== null);
  await page.locator(".payment-progress").filter({ hasText: "Setting up your payment channel. No payment will be sent." }).waitFor();
  await page.waitForFunction(() => window.__pdTimings.fundedNodeStarted != null);
  assert.equal(stats.handoffs, 1);
  assert.equal(await pay(page).isDisabled(), true, "Pay is natively disabled until the channel is ready");
  if (process.env.PROOFDESK_UI_SHOTS) {
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await shot(page, `sol18-channel-preparing-${width}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  }
  await pay(page).click({ force: true });
  assert.equal(await page.evaluate(() => window.__pdTimings.payPressed), undefined, "an early click was accepted");
  await page.evaluate(() => localStorage.setItem("fixture.channel-ready", "1"));
  const action = await payEnabled(page, 4000);
  await page.waitForTimeout(500);
  assert.equal(await sentCount(page), 0, "the early click was queued and sent after readiness");
  assert.deepEqual(await page.evaluate(() => window.proofdesk.purchases.all(localStorage)), []);
  await action.click();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal(stats.handoffs, 1);
  assert.equal(await sentCount(page), 1);
  const timing = await page.evaluate(() => window.__pdTimings);
  assert.ok(timing.channelClaimed < timing.channelReady, JSON.stringify(timing));
  assert.ok(timing.channelReady < timing.payPressed, JSON.stringify(timing));
  assert.ok(timing.payPressed < timing.sendingPayment, JSON.stringify(timing));
});

test("18. Following an offer link and reading claims nothing until setup is pressed", async (t) => {
  const { page, stats } = await fixture(t);
  await page.goto(app);
  await page.locator("main .featured a.primary").click();
  await review(page);
  await page.locator("main h1").hover();
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(2100);
  assert.equal(stats.handoffs, 0, "reading an offer claimed a channel");
  assert.equal(await pay(page).isDisabled(), true);
  await page.locator(".payment-progress").filter({ hasText: "Set up your payment channel first. Setup does not pay for this report." }).waitFor();
  await setup(page).click();
  await page.waitForFunction(() => window.proofdesk.state.usable);
  assert.equal(await (await payEnabled(page, 4000)).isEnabled(), true);
  await page.locator(".payment-progress").filter({ hasText: "Your channel is ready. Pay sends one payment." }).waitFor();
  assert.equal(stats.handoffs, 1);
  assert.equal(await sentCount(page), 0);
});

test("18. A prepared channel survives reload and a second tab cannot claim another", async (t) => {
  const { context, page, stats } = await fixture(t, { holdReadiness: true });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await setup(page).click();
  await page.waitForFunction(() => window.__pdTimings.fundedNodeStarted != null);
  assert.equal(stats.handoffs, 1);
  const tab = await context.newPage();
  await tab.goto(app + "#/c/chrono-1705");
  await tab.getByText(/already open in another tab/).waitFor();
  await tab.mouse.wheel(0, 100);
  assert.equal(await setup(tab).isVisible(), false, "a second tab offered its own channel setup");
  assert.equal(stats.handoffs, 1);
  await tab.close();
  await page.reload();
  await review(page);
  assert.equal(await setup(page).isVisible(), false, "the prepared channel was not kept across reload");
  await page.evaluate(() => localStorage.setItem("fixture.channel-ready", "1"));
  await page.waitForFunction(() => window.proofdesk.state.usable);
  assert.equal(stats.handoffs, 1);
  assert.equal(await sentCount(page), 0);
  await (await payEnabled(page, 4000)).click();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal(stats.handoffs, 1);
  assert.equal(await sentCount(page), 1);
});

test("18. Reload recovers the same claim after its first response is lost", async (t) => {
  const { page, stats } = await fixture(t, { loseFirstHandoff: true });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await setup(page).click();
  await page.locator(".payment-progress").filter({ hasText: /could not|couldn't/i }).waitFor();
  assert.equal(stats.handoffs, 1);
  assert.ok(stats.handoffRequests[0].claim_id, "claim identity must be persisted before requesting a channel");
  await page.reload();
  await review(page);
  await setup(page).click();
  await page.waitForFunction(() => window.proofdesk.state.usable);
  assert.equal(stats.handoffRequests.length, 2);
  assert.equal(stats.handoffRequests[1].claim_id, stats.handoffRequests[0].claim_id);
  assert.equal(stats.handoffs, 1, "the mock server reused the original browser claim");
  assert.equal(await page.evaluate(() => Number(localStorage.getItem("fixture.sends") ?? 0)), 0);
});

test("18. Reload during import recovers its claim before starting a funded node", async (t) => {
  const { context, page, stats } = await fixture(t);
  await context.route("**/js/state-transfer.js", (route) => route.fulfill({ contentType: "text/javascript", body: `
    export const KEYS_ITEM = "proofdesk.keys";
    export async function importState(dump) {
      while (localStorage.getItem("fixture.import-ready") !== "1") {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      localStorage.setItem(KEYS_ITEM, dump.keys);
    }
  ` }));
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await setup(page).click();
  await page.waitForFunction(() => window.__pdTimings.channelClaimed != null);
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.keys")), null);
  assert.equal(await page.evaluate(() => window.__pdTimings.fundedNodeStarted), undefined);
  await page.reload();
  await review(page);
  await page.evaluate(() => localStorage.setItem("fixture.import-ready", "1"));
  await setup(page).click();
  await page.waitForFunction(() => window.proofdesk.state.usable);
  assert.equal(stats.handoffRequests.length, 2);
  assert.equal(stats.handoffRequests[1].claim_id, stats.handoffRequests[0].claim_id);
  assert.equal(stats.handoffs, 1);
});

test("18. Leaving during channel setup keeps the channel and sends no payment", async (t) => {
  const { page, stats } = await fixture(t, { holdReadiness: true });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await setup(page).click();
  await page.waitForFunction(() => window.__pdTimings.fundedNodeStarted != null);
  await pay(page).click({ force: true });
  await page.locator(".payment-progress").filter({ hasText: "Setting up your payment channel. No payment will be sent." }).waitFor();
  await page.locator(".crumbs").getByRole("link", { name: "Work desk", exact: true }).click();
  await page.locator("main a.button").first().waitFor();
  await page.evaluate(() => localStorage.setItem("fixture.channel-ready", "1"));
  await page.waitForFunction(() => window.proofdesk.state.usable);
  assert.equal(stats.handoffs, 1);
  assert.equal(await sentCount(page), 0);
  assert.deepEqual(await page.evaluate(() => window.proofdesk.purchases.all(localStorage)), []);
});

test("18. Home, unavailable offers, altered offers and external purchases do not claim", async (t) => {
  const { page, stats } = await fixture(t);
  for (const hash of ["/", "/c/chrono-1705/altered-proof", "/desk"]) {
    await page.goto(app + "#" + hash);
    await page.locator("main h1").waitFor();
    await page.locator("main h1").hover();
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(2100);
    assert.equal(stats.handoffs, 0, hash);
  }
  await page.route("**/api/offers/next?**", (route) => route.fulfill({ status: 404, json: { error: "no offer available" } }));
  await page.goto(app + "#/c/chrono-1705");
  await page.getByRole("heading", { name: "No offer to buy yet" }).waitFor();
  await page.locator("main h1").hover();
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(2100);
  assert.equal(stats.handoffs, 0);
  await page.unroute("**/api/offers/next?**");
  await page.reload();
  await review(page);
  await page.getByText("Pay from your own node", { exact: true }).click();
  await page.waitForTimeout(2100);
  assert.equal(stats.handoffs, 0, "reading the external payment option does not claim");
  await page.evaluate(() => localStorage.setItem("proofdesk.purchase.external", JSON.stringify({
    offer_id: "external", challenge_id: "molecule-117", route: "own-node", state: "failed", created_at: new Date().toISOString(),
  })));
  await page.goto(app + "#/c/chrono-1705");
  await page.reload();
  await review(page);
  await page.locator("main h1").hover();
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(2100);
  assert.equal(stats.handoffs, 0, "a purchase record suppresses a new pooled claim");
});

test("Phone controls have 44px targets, a keyboard menu and a visible fee", async (t) => {
  const { page, stats } = await fixture(t);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(app);
  // The practice case leads the work desk; a named control on the first screen reaches the testnet offer.
  const practice = page.getByRole("button", { name: "Check sample evidence", exact: true });
  const jump = page.getByRole("button", { name: "Go to the testnet catalogue", exact: true });
  const first = page.locator("main .featured a.primary");
  await first.waitFor();
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 667 });
    await page.evaluate(() => scrollTo(0, 0));
    // At 320px the header needs a row for the control, so on this short screen the practice action
    // sits at the fold; payment-consent holds it in the first 320x812 viewport.
    for (const control of width === 320 ? [jump] : [jump, practice]) {
      const box = await control.boundingBox();
      assert.ok(box.height >= 44 && box.y >= 0 && box.y + box.height <= 667, JSON.stringify(box));
    }
    const lead = await page.getByRole("heading", { level: 1, name: "Release summary counter" }).boundingBox();
    assert.ok(lead.y >= 0 && lead.y + lead.height <= 667, JSON.stringify(lead));
    assert.ok((await practice.boundingBox()).y < (await first.boundingBox()).y, "the practice case must lead the testnet offer");
    await jump.click();
    await page.waitForFunction(() => {
      const box = document.querySelector("main .featured a.primary").getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight;
    });
    assert.ok((await first.boundingBox()).height >= 44);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByText(/Routing fee cap.*0\.005 test CKB/).first().waitFor();
  const menu = page.getByRole("button", { name: "Menu" });
  await menu.press("Enter");
  const nav = page.getByRole("navigation");
  await nav.waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await nav.isVisible(), false);
  assert.ok(await menu.evaluate((button) => button === document.activeElement));
  await first.click();
  await review(page);
  assert.ok((await pay(page).boundingBox()).height >= 44);
  assert.equal(stats.handoffs, 0);
});

test("The catalogue control works from the keyboard, focuses the catalogue heading and leaves the route alone", async (t) => {
  const { page, stats } = await fixture(t);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(app);
  const first = page.locator("main .featured a.primary");
  await first.waitFor();
  const jump = page.getByRole("button", { name: "Go to the testnet catalogue", exact: true });
  const before = await page.evaluate(() => ({ hash: location.hash, view: window.proofdesk.state.view }));
  for (const key of ["Enter", " "]) {
    await page.evaluate(() => scrollTo(0, 0));
    await jump.focus();
    await page.keyboard.press(key);
    // Reduced motion jumps at once, so the offer is in view without waiting for an animation.
    const after = await page.evaluate(() => {
      const box = document.querySelector("main .featured a.primary").getBoundingClientRect();
      return { focused: document.activeElement.id, tabIndex: document.activeElement.tabIndex, inView: box.top >= 0 && box.bottom <= innerHeight,
        hash: location.hash, view: window.proofdesk.state.view };
    });
    assert.deepEqual(after, { focused: "market-title", tabIndex: -1, inView: true, ...before }, `after ${JSON.stringify(key)}`);
  }
  assert.equal(await page.getByRole("heading", { name: "Testnet catalogue" }).evaluate((heading) => heading === document.activeElement), true);
  await page.keyboard.press("Tab");
  assert.ok(await first.evaluate((link) => link === document.activeElement), "Tab after the jump must continue into the catalogue");
  assert.equal(stats.handoffs, 0);
});

test("Delayed route shows progress, times out and ignores late responses", async (t) => {
  const { page } = await fixture(t);
  await page.clock.install();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/programs", async (route) => {
    await held;
    await route.fulfill({ json: [] });
  });
  await page.goto(app + "#/maintainer");
  await page.locator("main [role=status]").first().waitFor();
  await page.clock.fastForward(61000);
  await page.getByRole("button", { name: "Retry" }).waitFor();
  release();
  await page.waitForLoadState("networkidle");
  assert.ok(await page.getByRole("button", { name: "Retry" }).isVisible());
  await page.getByRole("link", { name: "Back to challenges" }).click();
  await page.locator("main a.primary").waitFor();
});

test("A verifier load failure keeps Pay off and Retry preserves the browser record", async (t) => {
  const { page, stats } = await fixture(t);
  await page.route("**/fixture-wasm.js", (route) => route.abort(), { times: 1 });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  assert.ok(await pay(page).isDisabled());
  const record = JSON.stringify({ offer_id: "earlier", challenge_id: "molecule-117", state: "failed" });
  await page.evaluate((value) => localStorage.setItem("proofdesk.purchase.earlier", value), record);
  await page.getByRole("button", { name: "Retry" }).click();
  await page.locator(".checks li.ok").first().waitFor();
  assert.equal(await page.locator(".checks li.fail").count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.purchase.earlier")), record);
  assert.equal(stats.handoffs, 0);
});

test("1. The first action leads to a sealed offer with its price and a fallback", async (t) => {
  for (const [available, dest] of [[challengeIds, "#/c/chrono-1705"], [["molecule-117"], "#/c/molecule-117"], [[], "#/recorded"]]) {
    const { page } = await fixture(t, { available });
    await page.goto(app);
    const first = page.locator("main a.button").first();
    await first.waitFor();
    assert.equal(await first.getAttribute("href"), dest);
    if (available.length) assert.match(await first.textContent(), /Review the sealed report.*1 test CKB/);
    if (available === challengeIds && process.env.PROOFDESK_UI_SHOTS) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await shot(page, "sol7-landing-desktop");
    }
  }
});

test("2. Browsing allocates nothing and purchase claims only once, including reload", async (t) => {
  const { page, stats } = await fixture(t);
  await page.goto(app);
  await page.locator("main a.button").first().waitFor();
  await page.goto(app + "#/desk");
  await page.getByRole("heading", { name: "Researcher's desk" }).waitFor();
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  assert.equal(stats.handoffs, 0);
  await buy(page);
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal(stats.handoffs, 1);
});

test("2. An empty pool is explicit and the external-node option stays available", async (t) => {
  const { page, stats } = await fixture(t, { empty: true });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  assert.equal(stats.handoffs, 0);
  await setup(page).click();
  await page.locator(".pay").getByText(/No pre-opened.*free/).waitFor();
  assert.equal(stats.handoffs, 1);
  assert.equal(await pay(page).isDisabled(), true);
  assert.equal(await sentCount(page), 0);
  await page.getByText("Pay from your own node", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.proofdesk.purchases.all(localStorage)), []);
});

test("3. Both altered copies preserve the same offer and original digest with 1, 3 or 6 offers", async (t) => {
  for (const count of [1, 3, 6]) {
    const { page, stats } = await fixture(t, { count });
    await page.goto(app + "#/c/chrono-1705");
    await review(page);
    const original = await page.locator(".doc-head").textContent();
    await page.getByRole("button", { name: "Open the evidence" }).click();
    const receiptHash = await page.getByText("Receipt sha256", { exact: true }).locator("+ dd").textContent();
    await page.keyboard.press("Escape");
    for (const [name, failedCheck, sameDigest] of [[/swapped invoice/, /Paying reveals the proof's key/, true], [/tampered proof/, /Proof verifies/, false]]) {
      await page.getByRole("link", { name }).click();
      await page.getByRole("heading", { name: "Altered offer" }).waitFor();
      assert.equal(await page.locator(".doc-head").textContent(), original);
      assert.equal(await pay(page).count(), 0);
      assert.ok(await page.locator(".checks li.fail").filter({ hasText: failedCheck }).count());
      assert.match(await page.locator(".alteration").textContent(), /demonstration.*copy/i);
      assert.match(await page.locator(".verdict").textContent(), sameDigest ? /invoice does not match/i : /proof failed verification/i);
      await page.getByRole("button", { name: "Open the evidence" }).click();
      assert.equal(await page.getByText("Original receipt sha256", { exact: true }).locator("+ dd").textContent(), receiptHash);
      const copyHash = await page.getByText("Receipt sha256", { exact: true }).locator("+ dd").textContent();
      assert.equal(copyHash === receiptHash, sameDigest);
      await page.keyboard.press("Escape");
      await page.getByRole("link", { name: "Back to the genuine offer" }).click();
      await review(page);
      assert.equal(await page.locator(".doc-head").textContent(), original);
    }
    assert.equal(stats.next, 1);
  }
});

test("4. Success with an invalid opening value stays paid, with no second purchase", async (t) => {
  const { page } = await fixture(t, { badOpening: true });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await buy(page);
  await page.getByText(/Your node reported a successful payment/).first().waitFor();
  await page.reload();
  await page.getByText(/Your node reported a successful payment/).first().waitFor();
  assert.equal(await pay(page).count(), 0);
  assert.equal(await page.getByRole("link", { name: "Get a fresh offer" }).count(), 0);
  assert.doesNotMatch(await page.locator("main").textContent(), /no money moved/i);
});

test("4. A successful send stays paid when status is unavailable and can recover the opening value", async (t) => {
  const { page, stats } = await fixture(t, { immediate: true });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await buy(page);
  await page.getByText(/Your node reported a successful payment/).first().waitFor();
  await page.reload();
  await page.getByText(/Your node reported a successful payment/).first().waitFor();
  await page.evaluate(() => localStorage.setItem("fixture.reconciliation", "1"));
  await page.getByRole("button", { name: "Check payment status" }).click();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal(stats.handoffs, 1);
});

test("5. A 375px screen keeps the repair ahead of raw bytes and the error badge meets AA contrast", async (t) => {
  const { page } = await fixture(t);
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  const reading = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    overflowing: [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > innerWidth)
      .slice(0, 10).map((e) => `${e.tagName}.${e.className}`),
  }));
  assert.equal(reading.width, 375, reading.overflowing.join(", "));
  await buy(page);
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  const contrast = await page.locator(".badge-repro").evaluate((badge) => {
    const luminance = (rgb) => rgb.match(/\d+/g).map((value) => Number(value) / 255)
      .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
    const { color, backgroundColor } = getComputedStyle(badge);
    const [lighter, darker] = [luminance(backgroundColor), luminance(color)].sort((a, b) => b - a);
    return (lighter + 0.05) / (darker + 0.05);
  });
  assert.ok(contrast >= 4.5, `badge contrast is ${contrast.toFixed(2)}:1`);
  const fix = page.getByRole("button", { name: "Replay on the fixed revision" });
  assert.ok((await fix.boundingBox()).y < 800);
  assert.equal(await page.locator("details.raw-input[open]").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await fix.click();
  await page.getByText("Rule holds", { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector(".sealed.opened .strip").getAnimations().every((a) => a.playState === "finished"));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
  await shot(page, "sol7-report-phone");
});

test("6. Two distinct payments show reuse of one observed channel and actual fees", async (t) => {
  const { page, stats } = await fixture(t);
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await buy(page);
  let receipt = page.getByRole("region", { name: "Fiber receipt" });
  await receipt.waitFor();
  const firstHash = await receipt.getByText("Payment hash", { exact: true }).locator("+ dd").textContent();
  await page.getByRole("button", { name: "Open the evidence" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download verification package" }).click()]);
  const bundle = JSON.parse(await readFile(await download.path(), "utf8"));
  assert.deepEqual(Object.keys(bundle).sort(), ["challenge_b64", "meta", "receipt_b64", "signature", "version"]);
  assert.equal(bundle.meta.challenge_id, "chrono-1705");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Review another challenge" }).click();
  await review(page);
  await buy(page);
  receipt = page.getByRole("region", { name: "Fiber receipt" });
  await receipt.getByText(/2 payments.*same buyer channel/i).waitFor();
  assert.notEqual(await receipt.getByText("Payment hash", { exact: true }).locator("+ dd").textContent(), firstHash);
  assert.match(await receipt.textContent(), /100 shannons/);
  assert.match(await receipt.textContent(), /256 ms/);
  assert.match(await receipt.textContent(), new RegExp(channel));
  assert.equal(stats.handoffs, 1);
  await shot(page, "sol7-fiber-receipt-phone");
});

test("6. The report opens before a delayed buyer channel balance is verified", async (t) => {
  const { page, stats } = await fixture(t, { balanceDelay: 3 });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await buy(page);
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  const buyerChannel = page.getByRole("region", { name: "Fiber receipt" }).getByText("Buyer channel", { exact: true }).locator("+ dd");
  assert.equal(await buyerChannel.textContent(), "Checking…");
  await buyerChannel.getByText(channel, { exact: true }).waitFor();
  const timing = await page.evaluate(() => window.__pdTimings);
  assert.ok(timing.reportShown < timing.settlementDetailsDone, JSON.stringify(timing));
  t.diagnostic(`After Success: report shown in ${Math.round(timing.reportShown - timing.paymentSuccess)} ms, buyer channel verified in ${Math.round(timing.settlementDetailsDone - timing.paymentSuccess)} ms`);
  await page.reload();
  await buyerChannel.getByText(channel, { exact: true }).waitFor();
  assert.equal(stats.handoffs, 1);
});

test("6. A stale buyer channel balance times out and the Fiber receipt checks again on reload", async (t) => {
  const { page, stats } = await fixture(t, { balanceDelay: Infinity });
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await buy(page);
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  const buyerChannel = page.getByRole("region", { name: "Fiber receipt" }).getByText("Buyer channel", { exact: true }).locator("+ dd");
  assert.equal(await buyerChannel.textContent(), "Checking…");
  await buyerChannel.getByText("Unavailable", { exact: true }).waitFor({ timeout: 11500 });
  const timing = await page.evaluate(() => window.__pdTimings);
  assert.ok(timing.settlementDetailsDone - timing.paymentSuccess >= 9500, JSON.stringify(timing));
  t.diagnostic(`After Success: report shown in ${Math.round(timing.reportShown - timing.paymentSuccess)} ms, buyer channel lookup timed out in ${Math.round(timing.settlementDetailsDone - timing.paymentSuccess)} ms`);
  await page.evaluate(() => {
    localStorage.setItem("fixture.balance", localStorage.getItem("fixture.settled-balance"));
    localStorage.removeItem("fixture.settled-balance");
  });
  await page.reload();
  await buyerChannel.filter({ hasText: channel }).waitFor();
  assert.equal(await buyerChannel.textContent(), channel);
  assert.equal(stats.handoffs, 1);
});

test("6. Payment polling starts immediately, follows real progress and stops at success or failure", async (t) => {
  for (const [width, failed] of [[320, false], [375, false], [375, true], [1280, true]]) {
    const { page } = await fixture(t, { pendingPolls: 2, failed });
    await page.setViewportSize({ width, height: 900 });
    await page.goto(app + "#/c/chrono-1705");
    await review(page);
    await setUpChannel(page, 4000);
    const action = await payEnabled(page, 4000);
    // Measured once the channel is ready, so only the payment stages are compared.
    await page.evaluate(() => {
      const line = document.querySelector(".payment-progress");
      window.fixtureProgress = [];
      window.fixturePayHeight = document.querySelector(".pay").offsetHeight;
      window.fixtureProgressLive = line.getAttribute("aria-live");
      new MutationObserver(() => window.fixtureProgress.push({
        text: line.textContent, height: document.querySelector(".pay")?.offsetHeight,
      })).observe(line, { childList: true });
    });
    await action.click();
    if (process.env.PROOFDESK_UI_SHOTS) {
      await page.locator(".payment-progress").filter({ hasText: "Waiting for the payment to settle" }).waitFor();
      await shot(page, `sol17-payment-progress-${width}`);
    }
    if (failed) await page.getByRole("link", { name: "Get a fresh offer" }).waitFor();
    else await page.getByRole("heading", { name: "Report opened" }).waitFor();
    await page.waitForFunction(() => performance.now() - performance.getEntriesByName("fixture-payment-poll").at(-1).startTime >= 650);
    const { timing, polls, progress, height, live } = await page.evaluate(() => ({
      timing: window.__pdTimings,
      polls: performance.getEntriesByName("fixture-payment-poll").map((mark) => mark.startTime),
      progress: window.fixtureProgress,
      height: window.fixturePayHeight,
      live: window.fixtureProgressLive,
    }));
    assert.equal(live, "polite");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(polls.length, 3);
    assert.ok(polls[0] - timing.paymentSent < 150, JSON.stringify({ polls, timing }));
    for (const [i, time] of polls.slice(1).entries()) assert.ok(time - polls[i] >= 225 && time - polls[i] < 650);
    // The payment box keeps the ready state's height through every stage of the payment.
    const stages = ["Checking the offer again", "Sending payment through your channel", "Waiting for the payment to settle"];
    if (!failed) stages.push("Payment settled");
    for (const words of stages) {
      const stage = progress.find(({ text }) => text.includes(words));
      assert.ok(stage, JSON.stringify(progress));
      assert.equal(stage.height, height, `${words} at ${width}px`);
    }
    if (failed) {
      assert.equal(timing.paymentSuccess, undefined);
      assert.equal(timing.reportShown, undefined);
    } else {
      assert.ok(progress.some(({ text }) => text.includes("Payment settled")));
      assert.ok(progress.some(({ text }) => text.includes("Opening the report")));
      for (const stage of ["nodeStarted", "hubConnected", "channelReady", "offerChecksDone", "payPressed", "paymentSent", "paymentSuccess", "settlementDetailsDone", "reportDecrypted", "reportShown"]) {
        assert.ok(Number.isFinite(timing[stage]), stage);
      }
    }
  }
});

test("6. The report and fixed replay work while the server's settlement response is pending", async (t) => {
  const { page } = await fixture(t);
  const { promise, resolve } = Promise.withResolvers();
  await page.route("**/api/offers/*/settled", async (route) => {
    await promise;
    await route.fallback();
  });
  try {
    await page.goto(app + "#/c/chrono-1705");
    await review(page);
    await buy(page);
    await page.getByRole("heading", { name: "Report opened" }).waitFor();
    await page.getByRole("button", { name: "Replay on the fixed revision" }).click();
    await page.getByText("Rule holds", { exact: true }).waitFor();
  } finally {
    resolve();
  }
  await page.getByText("fixed_rev", { exact: true }).waitFor({ state: "attached" });
});

// A purchase a closed tab left in "sent", resumed by the funded node after a reload. The
// node has no session for it unless the test says otherwise.
const resumedOffer = "chrono-1705-0";
const resendButton = (page) => page.getByRole("button", { name: "Send the payment again" });
const recheckButton = (page) => page.getByRole("button", { name: "Check payment status" });
const progressText = (page) => page.locator("#payment-progress").textContent();
const resumedRecord = (page) => page.evaluate((id) => JSON.parse(localStorage.getItem("proofdesk.purchase." + id)), resumedOffer);
async function resumeSent(t, { items = {}, snapshot = true, record = {}, routing = null, payeeStatus = "unpaid", hubStatus, beforeReload } = {}) {
  const f = await fixture(t, { routing, payeeStatus, hubStatus });
  const { page, invoices } = f;
  const invoice = `fixture-invoice-${resumedOffer}`;
  await page.goto(app);
  await page.evaluate(({ rec, items, keys }) => {
    localStorage.setItem("proofdesk.keys", keys);
    for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v);
    localStorage.setItem("proofdesk.purchase." + rec.offer_id, JSON.stringify(rec));
  }, { keys: routing ? JSON.stringify({ fiber: "00", ckb: "00" }) : "fixture-keys", items, rec: {
    offer_id: resumedOffer, challenge_id: "chrono-1705", payment_hash: invoices[invoice].H, invoice, route: "browser",
    state: "sent", feeCap: "500000", created_at: new Date().toISOString(),
    ...(snapshot ? { buyer_channel: { id: channel, balance: "1000000000", amount: "100000000" } } : {}), ...record,
  } });
  await page.goto(app + `#/o/chrono-1705/${resumedOffer}`);
  await beforeReload?.(page);
  await page.reload();
  return { ...f, H: invoices[invoice].H, k: invoices[invoice].k };
}
// The channel is ready again in this session and the node has answered `seen` for the payment;
// then a few more polls, so a resend would have had every chance to appear.
async function settledOn(page, seen) {
  await page.waitForFunction(({ id, seen }) => {
    const { state } = window.proofdesk;
    return state.usable && state.lastProbe.get(id)?.seen === seen;
  }, { id: resumedOffer, seen });
  await page.waitForTimeout(1500);
}

for (const routing of [null, "trampoline"]) {
  test(`Interrupted payment: not found on a clean channel offers one resend of the same payment${routing ? " over trampoline" : ""}, and it opens the report`, async (t) => {
    const { page, stats, H } = await resumeSent(t, { routing });
    await resendButton(page).waitFor();
    assert.equal(await sentCount(page), 0, "a resend was sent without a press");
    assert.equal(await pay(page).count(), 0);
    assert.match(await progressText(page), /Your node's channel shows no money moved.*same invoice and payment hash/);
    await resendButton(page).click();
    await page.getByRole("heading", { name: "Report opened" }).waitFor();
    assert.equal(await sentCount(page), 1);
    const rec = await resumedRecord(page);
    assert.equal(rec.state, "settled");
    assert.equal(rec.payment_hash, H);
    assert.equal(rec.resends, 1);
    assert.equal(stats.handoffs, 0, "a resend claimed a channel");
    if (routing) {
      const sends = await page.evaluate(() => window.fixturePayments.filter(({ dry_run }) => !dry_run));
      assert.equal(sends.length, 1);
      assert.equal(sends[0].invoice, `fixture-invoice-${resumedOffer}`);
      assert.deepEqual(sends[0].trampoline_hops, [hub]);
    }
  });
}

for (const [name, opts, clean] of [
  ["a TLC is still offered", { items: { "fixture.offered": "0x5f5e164" } }, { "fixture.offered": "0x0" }],
  ["the balance changed", { items: { "fixture.balance": "899999900" } }, { "fixture.balance": "1000000000" }],
  ["there are two channels to the hub", { items: { "fixture.channels": "2" } }, { "fixture.channels": "1" }],
  ["no channel snapshot was saved", { snapshot: false }, null],
]) {
  test(`Interrupted payment: not found but ${name} offers no resend`, async (t) => {
    const { page } = await resumeSent(t, opts);
    await settledOn(page, "missing");
    assert.equal(await resendButton(page).count(), 0);
    assert.equal(await pay(page).count(), 0);
    assert.equal(await sentCount(page), 0);
    assert.equal((await resumedRecord(page)).state, "sent");
    if (clean) {
      // The same page offers it once the channel is clean, so the check above was reached.
      await page.evaluate((items) => Object.entries(items).forEach(([k, v]) => localStorage.setItem(k, v)), clean);
      await resendButton(page).waitFor();
      assert.equal(await sentCount(page), 0);
    }
  });
}

for (const lookup of ["Created", "Inflight", "error"]) {
  test(`Interrupted payment: ${lookup === "error" ? "a lookup error" : lookup} shows a re-check that never resends`, async (t) => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    const { page } = await resumeSent(t, { items: { "fixture.lookup": lookup }, record: { slow: true }, beforeReload: (p) =>
      p.route("**/js/node.js", async (route) => {
        await held;
        await route.fallback();
      }) });
    // Wording appears before the node has started.
    await page.getByRole("status").filter({ hasText: "Checking this payment. Starting your payment node…" }).waitFor();
    release();
    const seen = lookup === "error" ? "unknown" : lookup;
    await settledOn(page, seen);
    assert.equal(await resendButton(page).count(), 0);
    assert.equal(await pay(page).count(), 0);
    assert.match(await progressText(page), lookup === "error" ? /could not report this payment's status \(status unavailable\)\. Nothing is sent again/ : new RegExp(`reports this payment as ${lookup}.*Nothing is sent again`));
    await recheckButton(page).click();
    await page.locator("#payment-progress").filter({ hasText: /^Checked again\./ }).waitFor();
    assert.equal(await resendButton(page).count(), 0);
    assert.equal(await sentCount(page), 0);
    assert.equal((await resumedRecord(page)).state, "sent");
  });
}

for (const [name, items] of [["a clean", {}], ["a busy", { "fixture.offered": "0x5f5e164" }]]) {
  test(`Interrupted payment: Failed on ${name} channel keeps the failed verdict and a fresh offer, never a resend`, async (t) => {
    const { page } = await resumeSent(t, { items: { "fixture.lookup": "Failed", ...items } });
    await page.locator(".pay .verdict.fail").filter({ hasText: "fixture failure" }).waitFor();
    await page.getByRole("link", { name: "Get a fresh offer" }).waitFor();
    assert.equal(await resendButton(page).count(), 0);
    assert.equal(await sentCount(page), 0);
    assert.equal((await resumedRecord(page)).state, "failed");
  });
}

test("Interrupted payment: duplicate presses, a second tab and a reload mid-resend send once", async (t) => {
  const { context, page } = await resumeSent(t, { items: { "fixture.hold-send": "1" } });
  await resendButton(page).scrollIntoViewIfNeeded();
  const box = await resendButton(page).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: 3 });
  await page.waitForFunction(() => Number(localStorage.getItem("fixture.sends")) === 1);
  // The record says a resend started before the node was asked.
  assert.equal((await resumedRecord(page)).resends, 1);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const tab = await context.newPage();
  await tab.goto(app + `#/o/chrono-1705/${resumedOffer}`);
  await tab.getByText(/already open in another tab/).first().waitFor();
  await tab.waitForTimeout(1000);
  assert.equal(await resendButton(tab).count(), 0, "a second tab offered a resend");
  await tab.close();
  assert.equal(await sentCount(page), 1);
  // Reload while the send is held: the node now knows the payment, so it is never offered again.
  await page.reload();
  await settledOn(page, "Inflight");
  assert.equal(await resendButton(page).count(), 0);
  assert.equal(await sentCount(page), 1);
  await page.evaluate(() => localStorage.removeItem("fixture.hold-send"));
  await page.waitForTimeout(500);
  assert.equal(await sentCount(page), 1, "a held send was repeated after reload");
  assert.equal((await resumedRecord(page)).state, "sent");
});

test("Interrupted payment: the tab that pressed Pay gets the same re-check and resend rule without a reload", async (t) => {
  const { page, H } = await (async () => {
    const f = await fixture(t);
    return { ...f, H: f.invoices[`fixture-invoice-${resumedOffer}`].H };
  })();
  await page.goto(app + `#/o/chrono-1705/${resumedOffer}`);
  await review(page);
  await page.evaluate(() => localStorage.setItem("fixture.lookup", "Inflight"));
  await buy(page);
  await page.waitForFunction((id) => window.proofdesk.state.lastProbe.get(id)?.seen === "Inflight", resumedOffer);
  assert.equal(await recheckButton(page).count(), 0, "a re-check appeared before the payment was slow");
  // The 90 s threshold, without waiting for it.
  await page.evaluate((id) => {
    const key = "proofdesk.purchase." + id;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), slow: true }));
    window.proofdesk.state.repaintPay();
  }, resumedOffer);
  await recheckButton(page).click();
  await page.locator("#payment-progress").filter({ hasText: /^Checked again\. Still waiting for settlement\. Your node reports this payment as Inflight/ }).waitFor();
  assert.equal(await pay(page).count(), 0);
  assert.equal(await resendButton(page).count(), 0);
  // The node loses the session but the channel still shows the payment's balance change: no resend.
  await page.evaluate((H) => {
    localStorage.removeItem("fixture.lookup");
    localStorage.removeItem("fixture.payment." + H);
  }, H);
  await settledOn(page, "missing");
  assert.equal(await resendButton(page).count(), 0);
  // Once the channel shows the balance saved before paying, the same rule offers it here too.
  await page.evaluate(() => localStorage.setItem("fixture.balance", "1000000000"));
  await resendButton(page).waitFor();
  assert.equal(await pay(page).count(), 0, "a disabled Pay button stayed beside the resend");
  assert.equal(await sentCount(page), 1);
  await resendButton(page).click();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal(await sentCount(page), 2);
  assert.equal((await resumedRecord(page)).resends, 1);
});

test("Interrupted payment: an expired invoice is never resent and the offer is released for a fresh one", async (t) => {
  // Valid for one more minute: inside the pay margin, so it must not be sent again.
  const { page } = await resumeSent(t, { items: { "fixture.invoice-age": String(3600000 - 60000) } });
  await page.locator(".pay .verdict.fail").filter({ hasText: /invoice has expired or is about to, so it cannot be sent again/ }).waitFor();
  await page.getByRole("link", { name: "Get a fresh offer" }).waitFor();
  assert.equal(await resendButton(page).count(), 0);
  assert.equal(await sentCount(page), 0);
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "failed");
  assert.equal(await page.evaluate(() => window.proofdesk.purchases.blocking(localStorage, "chrono-1705")), null);
});

test("Interrupted payment: press-time flip to Inflight sends nothing", async (t) => {
  const { page } = await resumeSent(t);
  await resendButton(page).waitFor();
  await page.evaluate((id) => {
    const orig = window.proofdesk.state.node.getPayment.bind(window.proofdesk.state.node);
    window.proofdesk.state.node.getPayment = async (hash) => {
      if (window.proofdesk.state.resending.has(id)) return { status: "Inflight" };
      return orig(hash);
    };
  }, resumedOffer);
  await resendButton(page).click();
  await page.waitForFunction((id) => !window.proofdesk.state.resending.has(id), resumedOffer);
  assert.equal(await sentCount(page), 0);
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "sent");
  assert.equal(rec.resends, undefined);
});

test("Interrupted payment: press-time offered TLC or pending_tlcs sends nothing", async (t) => {
  for (const [label, patch] of [
    ["offered_tlc_balance", { offered_tlc_balance: "0x5f5e100" }],
    ["pending_tlcs", { pending_tlcs: [{ id: "tlc-1" }] }],
  ]) {
    const { page } = await resumeSent(t);
    await resendButton(page).waitFor();
    await page.evaluate(({ id, patch }) => {
      const orig = window.proofdesk.state.node.hubChannels.bind(window.proofdesk.state.node);
      window.proofdesk.state.node.hubChannels = async () => {
        const list = await orig();
        return window.proofdesk.state.resending.has(id) ? list.map((c) => ({ ...c, ...patch })) : list;
      };
    }, { id: resumedOffer, patch });
    await resendButton(page).click();
    await page.waitForFunction((id) => !window.proofdesk.state.resending.has(id), resumedOffer);
    assert.equal(await sentCount(page), 0, label);
    const rec = await resumedRecord(page);
    assert.equal(rec.state, "sent", label);
    assert.equal(rec.resends, undefined, label);
  }
  const { page } = await resumeSent(t, { items: { "fixture.pending-tlcs": JSON.stringify([{ id: "tlc-1" }]) } });
  await settledOn(page, "missing");
  assert.equal(await resendButton(page).count(), 0);
  assert.equal(await sentCount(page), 0);
});

test("Interrupted payment: hubConnected false at press sends nothing", async (t) => {
  const { page } = await resumeSent(t);
  await resendButton(page).waitFor();
  await page.evaluate((id) => {
    const orig = window.proofdesk.state.node.hubConnected.bind(window.proofdesk.state.node);
    window.proofdesk.state.node.hubConnected = async () => {
      if (window.proofdesk.state.resending.has(id)) return false;
      return orig();
    };
  }, resumedOffer);
  await resendButton(page).click();
  await page.waitForFunction((id) => !window.proofdesk.state.resending.has(id), resumedOffer);
  assert.equal(await sentCount(page), 0);
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "sent");
  assert.equal(rec.resends, undefined);
});

for (const status of ["paid", "unknown", "http500", "abort"]) {
  test(`Interrupted payment: payee status ${status} blocks both resend and expired release`, async (t) => {
    const { page } = await resumeSent(t, { payeeStatus: status });
    await settledOn(page, "missing");
    assert.equal(await resendButton(page).count(), 0);
    await recheckButton(page).waitFor();
    assert.match(await progressText(page), /could not be confirmed as unpaid/i);
    assert.equal(await sentCount(page), 0);
    assert.equal((await resumedRecord(page)).state, "sent");

    // Expired invoice must also stay in "sent" and never offer a fresh offer when payee is not unpaid.
    const exp = await resumeSent(t, { payeeStatus: status, items: { "fixture.invoice-age": String(3600000 - 60000) } });
    await settledOn(exp.page, "missing");
    assert.equal(await resendButton(exp.page).count(), 0);
    assert.equal(await exp.page.getByRole("link", { name: "Get a fresh offer" }).count(), 0);
    await recheckButton(exp.page).waitFor();
    assert.match(await progressText(exp.page), /could not be confirmed as unpaid/i);
    assert.equal((await resumedRecord(exp.page)).state, "sent");
  });

  test(`Interrupted payment: press-time payee flip to ${status} sends nothing`, async (t) => {
    const { page, stats } = await resumeSent(t, { payeeStatus: "unpaid" });
    await resendButton(page).waitFor();
    const callsBefore = stats.invoiceStatusCalls;
    stats.payeeStatus = () => (stats.invoiceStatusCalls > callsBefore ? status : "unpaid");
    await resendButton(page).click();
    await page.waitForFunction((id) => !window.proofdesk.state.resending.has(id), resumedOffer);
    assert.equal(await sentCount(page), 0);
    const rec = await resumedRecord(page);
    assert.equal(rec.state, "sent");
    assert.equal(rec.resends, undefined);
  });
}

for (const flag of ["withdrawn", "held"]) {
  test(`Interrupted payment: an unpaid invoice the server reports ${flag} is never sent again`, async (t) => {
    const { page } = await resumeSent(t, { payeeStatus: flag });
    await settledOn(page, "missing");
    await page.waitForFunction((id) => window.proofdesk.state.resendVerdict.get(id) === "off-sale", resumedOffer);
    assert.equal(await resendButton(page).count(), 0);
    assert.match(await progressText(page), /taken this offer off sale .* so it will not be sent again/);
    assert.equal(await sentCount(page), 0);
    assert.equal((await resumedRecord(page)).state, "sent");
  });

  test(`Interrupted payment: an expired invoice the server reports ${flag} is still released for a fresh offer`, async (t) => {
    const { page } = await resumeSent(t, { payeeStatus: flag, items: { "fixture.invoice-age": String(3600000 - 60000) } });
    await page.locator(".pay .verdict.fail").filter({ hasText: /invoice has expired or is about to, so it cannot be sent again/ }).waitFor();
    assert.equal(await resendButton(page).count(), 0);
    assert.equal(await sentCount(page), 0);
    assert.equal((await resumedRecord(page)).state, "failed");
    assert.equal(await page.evaluate(() => window.proofdesk.purchases.blocking(localStorage, "chrono-1705")), null);
  });

  test(`Interrupted payment: a press-time ${flag} answer sends nothing`, async (t) => {
    const { page, stats } = await resumeSent(t, { payeeStatus: "unpaid" });
    await resendButton(page).waitFor();
    const callsBefore = stats.invoiceStatusCalls;
    stats.payeeStatus = () => (stats.invoiceStatusCalls > callsBefore ? flag : "unpaid");
    await resendButton(page).click();
    await page.waitForFunction((id) => !window.proofdesk.state.resending.has(id), resumedOffer);
    assert.equal(await sentCount(page), 0);
    const rec = await resumedRecord(page);
    assert.equal(rec.state, "sent");
    assert.equal(rec.resends, undefined);
  });
}

test("Interrupted payment: refused resend releases only when payee confirms unpaid", async (t) => {
  for (const [status, wantState] of [["paid", "sent"], ["unknown", "sent"], ["unpaid", "failed"]]) {
    const { page, stats } = await resumeSent(t, { items: { "fixture.fail-send": "1" }, payeeStatus: "unpaid" });
    await resendButton(page).waitFor();
    const before = stats.invoiceStatusCalls;
    // Flip after the press-time resendCheck() call so we reach sendPayment() and test catch().
    stats.payeeStatus = (n) => (n >= before + 2 ? status : "unpaid");
    await resendButton(page).click();
    await page.waitForFunction((id) => !window.proofdesk.state.resending.has(id), resumedOffer);
    const rec = await resumedRecord(page);
    assert.equal(rec.state, wantState, status);
    if (wantState === "sent") {
      assert.equal(await page.getByRole("link", { name: "Get a fresh offer" }).count(), 0);
      await recheckButton(page).waitFor();
      assert.match(await progressText(page), /could not be confirmed as unpaid/i);
    } else {
      await page.getByRole("link", { name: "Get a fresh offer" }).waitFor();
    }
  }
});

test("Interrupted payment: follow polls payee status at most once per 5 s, while press-time resend asks fresh", async (t) => {
  const { page, stats } = await resumeSent(t, { payeeStatus: "unpaid" });
  await resendButton(page).waitFor();
  const firstAt = performance.now();
  assert.equal(stats.invoiceStatusCalls, 1);
  assert.equal(stats.invoiceStatusQueries[0], "");
  await page.waitForTimeout(1800);
  assert.equal(stats.invoiceStatusCalls, 1, "follow() polled payee status more than once within 5 s");
  while (stats.invoiceStatusCalls < 2 && performance.now() - firstAt < 7000) {
    await page.waitForTimeout(100);
  }
  const secondElapsed = performance.now() - firstAt;
  assert.equal(stats.invoiceStatusCalls, 2);
  assert.equal(stats.invoiceStatusQueries[1], "");
  assert.ok(secondElapsed >= 4800, `second payee poll arrived after ${Math.round(secondElapsed)} ms`);

  // Right after the second poll cached "unpaid", press-time resend() must still ask fresh.
  stats.payeeStatus = "paid";
  await resendButton(page).click();
  await page.waitForFunction((id) => !window.proofdesk.state.resending.has(id), resumedOffer);
  assert.equal(stats.invoiceStatusCalls, 3);
  assert.equal(stats.invoiceStatusQueries[2], "?fresh=1");
  assert.equal(await sentCount(page), 0);
  assert.equal((await resumedRecord(page)).state, "sent");
});

test("Interrupted payment: resends >= 1 never offers resend again even across reload", async (t) => {
  const { page } = await resumeSent(t, { record: { resends: 1 } });
  await settledOn(page, "missing");
  assert.equal(await resendButton(page).count(), 0);
  await recheckButton(page).waitFor();
  assert.match(await progressText(page), /already been sent again once/i);
  assert.equal(await sentCount(page), 0);
  await page.reload();
  await settledOn(page, "missing");
  assert.equal(await resendButton(page).count(), 0);
  await recheckButton(page).waitFor();
  assert.equal(await sentCount(page), 0);
});

test("Interrupted payment: feeCap saved at begin() is reused on resend, and missing feeCap blocks resend", async (t) => {
  const f = await fixture(t);
  const { page } = f;
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await page.evaluate(() => localStorage.setItem("fixture.lookup", "Inflight"));
  await buy(page);
  await page.waitForFunction((id) => window.proofdesk.state.lastProbe.get(id)?.seen === "Inflight", resumedOffer);
  const saved = await resumedRecord(page);
  assert.equal(saved.feeCap, "500000");

  // Simulate lost payment after reload while hubFeePpm rises; resend must reuse saved feeCap.
  await page.evaluate((H) => {
    localStorage.removeItem("fixture.lookup");
    localStorage.removeItem("fixture.payment." + H);
    localStorage.setItem("fixture.balance", "1000000000");
  }, saved.payment_hash);
  await page.reload();
  // The reloaded page reads its config asynchronously; raise the fee only once it is loaded.
  await page.waitForFunction(() => window.proofdesk?.state.cfg != null);
  await page.evaluate(() => { window.proofdesk.state.cfg.hubFeePpm = 50000; });
  await resendButton(page).waitFor();
  await resendButton(page).click();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("fixture.last-max-fee")), "500000");

  // Legacy record without feeCap must not offer resend.
  const noCap = await resumeSent(t, { record: { feeCap: null } });
  await settledOn(noCap.page, "missing");
  assert.equal(await resendButton(noCap.page).count(), 0);
  await recheckButton(noCap.page).waitFor();
  assert.match(await progressText(noCap.page), /no recorded fee cap/i);
  assert.equal(await sentCount(noCap.page), 0);
});

// A payment stuck in this browser's node, as the live interruption runs saw it: Fiber keeps it
// Inflight with an offered TLC on a channel it still shows ready, while the hub received the
// payment but never committed it and later closed the channel. The page clock is faked so the
// 120 s rule can be crossed without waiting.
const exitButton = (page) => page.getByRole("button", { name: "Start over with a fresh offer" });
const asideButton = (page) => page.getByRole("button", { name: "Set this payment aside" });
const wedged = { "fixture.lookup": "Inflight", "fixture.offered": "0x5fd8220" };
async function stuckPage(t, { items = wedged, hubStatus = "idle", payeeStatus = "unpaid", record } = {}) {
  const f = await resumeSent(t, { items, hubStatus, payeeStatus, record, beforeReload: (p) => p.clock.install() });
  await settledOn(f.page, items["fixture.lookup"] ?? "missing");
  return f;
}
// Past the 120 s rule, then past the next 5 s hub poll, so two separate hub answers exist.
async function pastExitRule(page) {
  await page.clock.fastForward(STUCK_MS + 1000);
  await page.waitForTimeout(800);
  await page.clock.fastForward(6000);
  await page.waitForTimeout(800);
}
const STUCK_MS = 120000;

for (const [name, items] of [["Inflight with an offered TLC", wedged], ["Created with an offered TLC", { ...wedged, "fixture.lookup": "Created" }], ["not found with an offered TLC", { "fixture.offered": "0x5fd8220" }]]) {
  test(`Stuck payment: ${name}, an idle hub and an unpaid invoice offer a start-over only after 120 s of readiness and two idle hub answers`, async (t) => {
    const { page, stats } = await stuckPage(t, { items });
    await page.clock.fastForward(STUCK_MS - 10000);
    await page.waitForTimeout(1000);
    assert.equal(await exitButton(page).count(), 0, "the start-over appeared before 120 s");
    assert.equal(stats.hubStatusCalls, 0, "the hub was asked before 120 s");
    await page.clock.fastForward(11000);
    await page.locator("#payment-progress").filter({ hasText: /asking it again a few seconds apart/ }).waitFor();
    assert.equal(stats.hubStatusCalls, 1);
    assert.equal(await exitButton(page).count(), 0, "one idle hub answer showed the start-over");
    await page.clock.fastForward(6000);
    await exitButton(page).waitFor();
    assert.ok(stats.hubStatusCalls >= 2);
    assert.match(await progressText(page), /hub sees nothing in flight on your channel and the payee confirms this invoice is unpaid.*if it ever completed later, you would have paid for two offers \(about 1 test CKB each\)/);
    assert.equal(stats.hubStatusQueries[0], `?channel=${encodeURIComponent(channel)}`);
    assert.equal(await resendButton(page).count(), 0);
    assert.equal(await pay(page).count(), 0);
    assert.equal(await sentCount(page), 0);
    assert.equal((await resumedRecord(page)).state, "sent");
  });
}

for (const lookup of ["Created", "Inflight"]) {
  test(`Stuck payment: ${lookup} with no offered TLC on this node's channel never offers a start-over`, async (t) => {
    const { page, stats } = await stuckPage(t, { items: { "fixture.lookup": lookup } });
    await pastExitRule(page);
    await pastExitRule(page);
    assert.equal(await exitButton(page).count(), 0);
    assert.equal(stats.hubStatusCalls, 0, "the hub was asked for a payment that is not wedged");
    assert.match(await progressText(page), new RegExp(`reports this payment as ${lookup}.*Nothing is sent again`));
    assert.equal((await resumedRecord(page)).state, "sent");
  });
}

test("Stuck payment: the 120 s count starts only once this node's channel offers a TLC, and a press after it clears abandons nothing", async (t) => {
  const { page, stats } = await stuckPage(t, { items: { "fixture.lookup": "Inflight" } });
  await page.clock.fastForward(STUCK_MS - 5000);
  await page.waitForTimeout(800);
  await page.evaluate(() => localStorage.setItem("fixture.offered", "0x5fd8220"));
  await page.waitForTimeout(800);
  await page.clock.fastForward(30000);
  await page.waitForTimeout(800);
  await page.clock.fastForward(6000);
  await page.waitForTimeout(800);
  assert.equal(await exitButton(page).count(), 0, "time before the TLC appeared was counted");
  assert.equal(stats.hubStatusCalls, 0, "the hub was asked before 120 s with the TLC offered");
  await pastExitRule(page);
  await exitButton(page).waitFor();
  // The offered balance clears while the press is checking: nothing is abandoned.
  await page.evaluate((id) => {
    const node = window.proofdesk.state.node;
    const orig = node.hubChannels.bind(node);
    node.hubChannels = async () => (await orig()).map((c) => (window.proofdesk.state.abandoning.has(id) ? { ...c, offered_tlc_balance: "0x0" } : c));
  }, resumedOffer);
  await exitButton(page).click();
  await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 0);
  await page.waitForTimeout(300);
  assert.equal((await resumedRecord(page)).state, "sent");
  assert.equal(new URL(page.url()).hash, `#/o/chrono-1705/${resumedOffer}`);
});

test("Stuck payment: hub answers that are not idle every time in a row never offer a start-over", async (t) => {
  const { page, stats } = await stuckPage(t, { hubStatus: (n) => (n % 2 ? "idle" : "busy") });
  await page.evaluate(() => {
    const offered = window.proofdesk.state.exit;
    const add = offered.add.bind(offered);
    offered.add = (id) => { window.fixtureEverOffered = true; return add(id); };
  });
  for (let i = 0; i < 3; i++) await pastExitRule(page);
  assert.ok(stats.hubStatusCalls >= 4, String(stats.hubStatusCalls));
  assert.equal(await page.evaluate(() => window.fixtureEverOffered ?? false), false, "the start-over was offered between busy answers");
  assert.equal(await exitButton(page).count(), 0);
  assert.equal((await resumedRecord(page)).state, "sent");
});

test("Stuck payment: a channel that dropped restarts the 120 s, and a resend already used or a changed balance never offers a start-over", async (t) => {
  const { page, stats } = await stuckPage(t);
  await page.clock.fastForward(STUCK_MS - 20000);
  await page.evaluate(() => { window.proofdesk.state.usable = false; });
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.proofdesk.state.usable = true; });
  await page.waitForTimeout(800);
  await page.clock.fastForward(30000);
  await page.waitForTimeout(800);
  assert.equal(await exitButton(page).count(), 0, "the drop did not restart the count");
  assert.equal(stats.hubStatusCalls, 0);
  await pastExitRule(page);
  await exitButton(page).waitFor();

  for (const opts of [{ record: { resends: 1 } }, { items: { ...wedged, "fixture.balance": "899999900" } }, { items: { ...wedged, "fixture.channels": "2" } }]) {
    const other = await stuckPage(t, opts);
    await pastExitRule(other.page);
    await other.page.waitForTimeout(800);
    assert.equal(await exitButton(other.page).count(), 0, JSON.stringify(opts));
    assert.equal(other.stats.hubStatusCalls, 0, JSON.stringify(opts));
  }
});

for (const [hubStatus, payeeStatus, words] of [
  ["busy", "unpaid", /hub still sees a payment in flight/],
  ["unknown", "unpaid", /hub could not confirm that nothing is in flight/],
  ["http500", "unpaid", /hub could not confirm that nothing is in flight/],
  ["abort", "unpaid", /hub could not confirm that nothing is in flight/],
  ["idle", "paid", /payee reports this invoice as paid/],
  ["idle", "unknown", /payee could not confirm this invoice is unpaid/],
  ["idle", "http500", /payee could not confirm this invoice is unpaid/],
]) {
  test(`Stuck payment: hub ${hubStatus} with payee ${payeeStatus} keeps waiting with a re-check and no start-over`, async (t) => {
    const { page, stats } = await stuckPage(t, { hubStatus, payeeStatus });
    await pastExitRule(page);
    await page.locator("#payment-progress").filter({ hasText: words }).waitFor();
    assert.match(await progressText(page), /cannot start over yet\. Nothing is sent again/);
    assert.ok(stats.hubStatusCalls >= 1);
    if (hubStatus !== "idle") assert.equal(stats.invoiceStatusCalls, 0, "the payee was asked although the hub did not confirm");
    await page.waitForTimeout(1000);
    assert.equal(await exitButton(page).count(), 0);
    await recheckButton(page).waitFor();
    assert.equal(await sentCount(page), 0);
    assert.equal((await resumedRecord(page)).state, "sent");
  });
}

test("Stuck payment: the press sends nothing, marks the record abandoned and opens a fresh offer; a reload never follows it again", async (t) => {
  const { page, stats } = await stuckPage(t);
  await pastExitRule(page);
  await exitButton(page).waitFor();
  stats.next = 1; // the fixture's next offer cycles; the server excludes closed offers itself
  const hubBefore = stats.hubStatusCalls;
  const payeeBefore = stats.invoiceStatusCalls;
  await exitButton(page).click();
  await page.waitForURL((url) => url.hash === "#/c/chrono-1705");
  await review(page);
  await page.getByRole("note").filter({ hasText: /You started over with this fresh offer\. The earlier payment stays stuck in this browser.*two offers \(about 1 test CKB each\)/ }).waitFor();
  assert.equal(stats.hubStatusQueries.slice(hubBefore).filter((q) => q.endsWith("&fresh=1")).length, 2, "the press did not ask the hub fresh before and after the payee");
  assert.equal(stats.invoiceStatusQueries.slice(payeeBefore).filter((q) => q === "?fresh=1").length, 1, "the press did not ask the payee fresh");
  assert.ok(await page.locator(".doc-head").filter({ hasText: "offer chrono-1705-1" }).isVisible(), "the fresh offer is not a different offer");
  assert.ok(await pay(page).isVisible());
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "abandoned");
  assert.equal(rec.reason, undefined);
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), null);
  assert.ok(Date.parse(rec.abandoned_at) > 0);
  assert.equal(await sentCount(page), 0);
  assert.equal(stats.handoffs, 0);
  assert.equal(await page.evaluate(() => performance.getEntriesByName("proofdesk-resendingPayment").length), 0);
  assert.equal(await page.evaluate(() => window.proofdesk.purchases.blocking(localStorage, "chrono-1705")), null);

  // The notice is shown once.
  await page.goto(app + "#/");
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  assert.equal(await page.getByRole("note").filter({ hasText: /You started over/ }).count(), 0);

  // After a reload the abandoned record is never followed, resent or offered again.
  await page.goto(app + `#/o/chrono-1705/${resumedOffer}`);
  await page.reload();
  await page.locator(".pay .verdict.fail").filter({ hasText: /set this payment aside/ }).waitFor();
  await page.getByRole("link", { name: "Get a fresh offer" }).waitFor();
  await page.waitForFunction(() => window.proofdesk.state.usable);
  await page.evaluate(() => localStorage.removeItem("fixture.offered"));
  await page.clock.fastForward(STUCK_MS + 1000);
  await page.waitForTimeout(1500);
  const after = await page.evaluate((id) => ({ polling: window.proofdesk.state.polling.has(id), probed: window.proofdesk.state.lastProbe.has(id),
    exit: window.proofdesk.state.exit.has(id), resend: window.proofdesk.state.resend.has(id) }), resumedOffer);
  assert.deepEqual(after, { polling: false, probed: false, exit: false, resend: false });
  assert.equal(await resendButton(page).count(), 0);
  assert.equal(await exitButton(page).count(), 0);
  assert.equal(await sentCount(page), 0);
  assert.deepEqual(await resumedRecord(page), rec);
  // The fresh offer can be bought: one payment, for the new offer only.
  stats.next = 2;
  await page.evaluate(() => localStorage.removeItem("fixture.lookup"));
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  await (await payEnabled(page, 4000)).click();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal(await sentCount(page), 1);
  assert.equal((await resumedRecord(page)).state, "abandoned");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("proofdesk.purchase.chrono-1705-2")).state), "settled");
});

test("Stuck payment: duplicate presses, a second tab and a reload mid-press abandon at most once", async (t) => {
  const { context, page, stats } = await stuckPage(t);
  await pastExitRule(page);
  await exitButton(page).waitFor();
  let release;
  const held = new Promise((resolve) => (release = resolve));
  stats.hubStatus = (_n, fresh) => (fresh ? held.then(() => "idle") : "idle");
  await exitButton(page).scrollIntoViewIfNeeded();
  const box = await exitButton(page).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: 3 });
  await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 1);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(stats.hubStatusQueries.filter((q) => q.endsWith("&fresh=1")).length, 1, "a duplicate press asked again");
  const tab = await context.newPage();
  await tab.goto(app + `#/o/chrono-1705/${resumedOffer}`);
  await tab.getByText(/already open in another tab/).first().waitFor();
  await tab.waitForTimeout(1000);
  assert.equal(await exitButton(tab).count(), 0, "a second tab offered a start-over");
  await tab.close();
  // Reload while the press waits for the hub: nothing was written, and the old press is gone.
  await page.reload();
  release();
  await settledOn(page, "Inflight");
  let rec = await resumedRecord(page);
  assert.equal(rec.state, "sent");
  assert.equal(rec.abandoned_at, undefined);
  // The reloaded page counts its own 120 s again, then one press abandons once.
  stats.hubStatus = "idle";
  await pastExitRule(page);
  await exitButton(page).waitFor();
  stats.next = 1;
  await exitButton(page).click({ clickCount: 2 });
  await page.waitForURL((url) => url.hash === "#/c/chrono-1705");
  rec = await resumedRecord(page);
  assert.equal(rec.state, "abandoned");
  const stamp = rec.abandoned_at;
  await page.waitForTimeout(500);
  assert.equal((await resumedRecord(page)).abandoned_at, stamp, "a second abandon was written");
  assert.equal(await sentCount(page), 0);
});

test("Stuck payment: Fiber Success recorded while a press waits for the hub abandons nothing", async (t) => {
  const { page, stats, H, k } = await stuckPage(t);
  await pastExitRule(page);
  await exitButton(page).waitFor();
  let release;
  const held = new Promise((resolve) => (release = resolve));
  stats.hubStatus = (_n, fresh) => (fresh ? held.then(() => "idle") : "idle");
  await exitButton(page).click();
  await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 1);
  await page.evaluate(({ H, k }) => {
    localStorage.removeItem("fixture.lookup");
    localStorage.setItem("fixture.payment." + H, JSON.stringify({ status: "Success", payment_preimage: k, fee: "0x64", created_at: "0x100", last_updated_at: "0x200" }));
  }, { H, k });
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem("proofdesk.purchase." + id)).state === "settled", resumedOffer);
  release();
  await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 0);
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "settled");
  assert.equal(rec.abandoned_at, undefined);
  assert.equal(await sentCount(page), 0);
});

test("Stuck payment: Fiber Success while the start-over is shown opens the report and abandons nothing", async (t) => {
  const { page, H, k } = await stuckPage(t);
  await pastExitRule(page);
  await exitButton(page).waitFor();
  await page.evaluate(({ H, k }) => {
    localStorage.removeItem("fixture.lookup");
    localStorage.setItem("fixture.payment." + H, JSON.stringify({ status: "Success", payment_preimage: k, fee: "0x64", created_at: "0x100", last_updated_at: "0x200" }));
  }, { H, k });
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "settled");
  assert.equal(rec.abandoned_at, undefined);
  assert.equal(await sentCount(page), 0);
});

for (const [name, flip] of [
  ["the hub to busy", { hub: "busy" }],
  ["the hub to unknown", { hub: "abort" }],
  ["the hub to busy after the payee answers", { hubAfterPayee: "busy" }],
  ["the payee to paid", { payee: "paid" }],
  ["the payee to unknown", { payee: "http500" }],
  ["Fiber to Success", { lookup: "Success" }],
  ["Fiber to Failed", { lookup: "Failed" }],
]) {
  test(`Stuck payment: a press-time flip of ${name} abandons nothing`, async (t) => {
    const { page, stats } = await stuckPage(t);
    await pastExitRule(page);
    await exitButton(page).waitFor();
    if (flip.hub) stats.hubStatus = (_n, fresh) => (fresh ? flip.hub : "idle");
    let freshHub = 0;
    if (flip.hubAfterPayee) stats.hubStatus = (_n, fresh) => (fresh && ++freshHub === 2 ? flip.hubAfterPayee : "idle");
    if (flip.payee) stats.payeeStatus = () => flip.payee;
    if (flip.lookup) {
      await page.evaluate(({ id, lookup }) => {
        const node = window.proofdesk.state.node;
        const orig = node.getPayment.bind(node);
        node.getPayment = async (hash) => (window.proofdesk.state.abandoning.has(id) ? { status: lookup } : orig(hash));
      }, { id: resumedOffer, lookup: flip.lookup });
    }
    await exitButton(page).click();
    await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 0);
    await page.waitForTimeout(300);
    const rec = await resumedRecord(page);
    assert.equal(rec.state, "sent");
    assert.equal(rec.abandoned_at, undefined);
    assert.equal(new URL(page.url()).hash, `#/o/chrono-1705/${resumedOffer}`);
    assert.equal(await sentCount(page), 0);
  });
}

test("Stuck payment: Fiber Success after the second hub answer abandons nothing and opens the report", async (t) => {
  const { page, stats, H, k } = await stuckPage(t);
  await pastExitRule(page);
  await exitButton(page).waitFor();
  let release;
  let asked;
  const second = new Promise((resolve) => { asked = resolve; });
  const held = new Promise((resolve) => { release = () => resolve("idle"); });
  let freshHub = 0;
  stats.hubStatus = (_n, fresh) => {
    if (!fresh) return "idle";
    freshHub++;
    if (freshHub === 2) {
      asked();
      return held;
    }
    return "idle";
  };
  await exitButton(page).click();
  await second;
  await page.evaluate(({ H, k }) => {
    localStorage.removeItem("fixture.lookup");
    localStorage.setItem("fixture.payment." + H, JSON.stringify({ status: "Success", payment_preimage: k, fee: "0x64", created_at: "0x100", last_updated_at: "0x200" }));
  }, { H, k });
  release();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 0);
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "settled");
  assert.equal(rec.abandoned_at, undefined);
  assert.equal(await sentCount(page), 0);
});

test("Stuck payment: an offered TLC that clears after the second hub answer abandons nothing", async (t) => {
  const { page, stats } = await stuckPage(t);
  await pastExitRule(page);
  await exitButton(page).waitFor();
  let release;
  let asked;
  const second = new Promise((resolve) => { asked = resolve; });
  const held = new Promise((resolve) => { release = () => resolve("idle"); });
  let freshHub = 0;
  stats.hubStatus = (_n, fresh) => {
    if (!fresh) return "idle";
    freshHub++;
    if (freshHub === 2) {
      asked();
      return held;
    }
    return "idle";
  };
  await exitButton(page).click();
  await second;
  await page.evaluate(() => localStorage.setItem("fixture.offered", "0x0"));
  release();
  await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 0);
  await page.waitForTimeout(500);
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "sent");
  assert.equal(rec.abandoned_at, undefined);
  assert.equal(new URL(page.url()).hash, `#/o/chrono-1705/${resumedOffer}`);
  assert.equal(await sentCount(page), 0);
});

test("Stuck payment: a failed local check clears the idle hub run so a later single idle answer does not count as two", async (t) => {
  const { page, stats } = await stuckPage(t);
  await pastExitRule(page);
  await exitButton(page).waitFor();
  await page.evaluate(() => localStorage.setItem("fixture.hub-connected", "0"));
  await page.clock.fastForward(6000);
  await page.waitForTimeout(800);
  assert.equal(await exitButton(page).count(), 0, "the start-over stayed after a failed local check");
  await page.clock.fastForward(240000);
  await page.waitForTimeout(500);
  const before = stats.hubStatusCalls;
  await page.evaluate(() => localStorage.removeItem("fixture.hub-connected"));
  await page.clock.fastForward(6000);
  await page.waitForTimeout(800);
  assert.equal(stats.hubStatusCalls, before + 1, "expected a single hub answer after the gap");
  assert.equal(await exitButton(page).count(), 0, "one idle answer after the gap counted as two");
  await page.clock.fastForward(6000);
  await page.waitForTimeout(800);
  await exitButton(page).waitFor();
  assert.ok(stats.hubStatusCalls >= before + 2);
});

test("Stuck payment: a slow fresh hub answer during one start-over press still abandons and shows a fresh offer", async (t) => {
  const { page, stats } = await stuckPage(t);
  await pastExitRule(page);
  await exitButton(page).waitFor();
  stats.hubStatus = async (_n, fresh) => {
    if (!fresh) return "idle";
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return "idle";
  };
  stats.next = 1;
  await exitButton(page).click();
  await page.waitForURL((url) => url.hash === "#/c/chrono-1705", { timeout: 10000 });
  await review(page);
  assert.ok(await page.locator(".doc-head").filter({ hasText: "offer chrono-1705-1" }).isVisible(), "the fresh offer is not a different offer");
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "abandoned");
  assert.ok(Date.parse(rec.abandoned_at) > 0);
  assert.equal(await sentCount(page), 0);
});

test("Stuck payment: two closed hub answers and an unpaid invoice offer the closed-channel set-aside after 120 s, one answer does not", async (t) => {
  const { page, stats } = await stuckPage(t, { hubStatus: "closed" });
  await page.clock.fastForward(STUCK_MS + 1000);
  await page.waitForTimeout(800);
  assert.equal(stats.hubStatusCalls, 1);
  assert.equal(await asideButton(page).count(), 0, "one closed hub answer showed the set-aside");
  // One closed answer is not a confirmation: the neutral waiting words, nothing said to be unpaid.
  const oneAnswer = await progressText(page);
  assert.doesNotMatch(oneAnswer, /nothing was paid|did not go through|hub closed/i, "one closed hub answer claimed the payment did not go through");
  assert.match(oneAnswer, /Still waiting for settlement\. Your node reports this payment as Inflight, so it may still complete\. Nothing is sent again/);
  assert.equal(await exitButton(page).count(), 0);
  await page.clock.fastForward(6000);
  await asideButton(page).waitFor();
  assert.ok(stats.hubStatusCalls >= 2);
  assert.ok(stats.invoiceStatusCalls >= 1, "the payee was not asked after the closed hub answer");
  const ready = await progressText(page);
  assert.match(ready, /hub closed your payment channel after the connection dropped\. The payee has not received your payment\. You can set this payment aside\. Nothing is sent again\./i);
  assert.doesNotMatch(ready, /still available|nothing was paid|did not go through|returns on chain/i, "the ready words overclaim");
  assert.equal(await exitButton(page).count(), 0);
  assert.equal(await resendButton(page).count(), 0);
  assert.equal(await pay(page).count(), 0);
  assert.equal(await sentCount(page), 0);
  assert.equal((await resumedRecord(page)).state, "sent");
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), null);
});

test("Stuck payment: closed hub answers alternating with idle never offer the closed set-aside", async (t) => {
  const { page, stats } = await stuckPage(t, { hubStatus: (n) => (n % 2 ? "closed" : "idle") });
  await page.evaluate(() => {
    const offered = window.proofdesk.state.exit;
    const add = offered.add.bind(offered);
    offered.add = (id) => { window.fixtureEverOffered = true; return add(id); };
  });
  for (let i = 0; i < 3; i++) {
    await pastExitRule(page);
    assert.equal(await asideButton(page).count(), 0);
    assert.equal(await exitButton(page).count(), 0);
  }
  assert.ok(stats.hubStatusCalls >= 4, String(stats.hubStatusCalls));
  assert.equal(await page.evaluate(() => window.fixtureEverOffered ?? false), false, "the set-aside was offered between mixed hub answers");
  assert.equal((await resumedRecord(page)).state, "sent");
  assert.equal(await sentCount(page), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), null);
});

for (const [payeeStatus, payee] of [
  ["paid", "paid"],
  ["unknown", "unknown"],
  ["http500", "unknown"],
]) {
  test(`Stuck payment: a closed hub with payee ${payeeStatus} keeps waiting, never says nothing was paid and never offers the set-aside`, async (t) => {
    const { page, stats } = await stuckPage(t, { hubStatus: "closed", payeeStatus });
    await pastExitRule(page);
    await page.waitForFunction(({ id, payee }) => {
      const v = window.proofdesk.state.exitVerdict.get(id);
      return v?.verdict === "unconfirmed" && v.hub === "closed" && v.payee === payee;
    }, { id: resumedOffer, payee });
    const words = await progressText(page);
    assert.doesNotMatch(words, /nothing was paid|did not go through|hub closed/i, "an unconfirmed closed answer claimed the payment did not go through");
    assert.match(words, /Still waiting for settlement\. Your node reports this payment as Inflight, so it may still complete\. Nothing is sent again/);
    assert.equal(await asideButton(page).count(), 0);
    assert.equal(await exitButton(page).count(), 0);
    assert.ok(stats.invoiceStatusCalls >= 1, "the payee was not asked for the closed hub");
    assert.equal((await resumedRecord(page)).state, "sent");
    assert.equal(await sentCount(page), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), null);
  });
}

for (const [name, freshMode] of [["idle", "idle"], ["closed then idle", "mixed"]]) {
  test(`Stuck payment: a hub closed while polling but ${name} at the press abandons nothing`, async (t) => {
    const { page, stats } = await stuckPage(t, { hubStatus: "closed" });
    await pastExitRule(page);
    await asideButton(page).waitFor();
    let freshCalls = 0;
    stats.hubStatus = (_n, fresh) => {
      if (!fresh) return "closed";
      freshCalls++;
      return freshMode === "mixed" && freshCalls === 2 ? "idle" : freshMode === "idle" ? "idle" : "closed";
    };
    await asideButton(page).click();
    await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 0);
    await page.waitForTimeout(300);
    const rec = await resumedRecord(page);
    assert.equal(rec.state, "sent");
    assert.equal(rec.abandoned_at, undefined);
    assert.equal(rec.reason, undefined);
    assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), null);
    assert.equal(new URL(page.url()).hash, `#/o/chrono-1705/${resumedOffer}`);
    assert.equal(await sentCount(page), 0);
    assert.equal(freshMode === "mixed" ? freshCalls : 1, freshMode === "mixed" ? 2 : 1);
  });
}

test("Stuck payment: a closed-channel press sends nothing, abandons with reason channel_closed, sets the dead flag and stays on the offer; reload and another offer keep the dead-channel message and Pay disabled", async (t) => {
  const { page, stats } = await stuckPage(t, { hubStatus: "closed" });
  await pastExitRule(page);
  await asideButton(page).waitFor();
  const hubBefore = stats.hubStatusCalls;
  const payeeBefore = stats.invoiceStatusCalls;
  assert.equal(await pay(page).count(), 0);
  await asideButton(page).click();
  await page.waitForFunction((id) => {
    const rec = JSON.parse(localStorage.getItem("proofdesk.purchase." + id));
    return rec?.state === "abandoned";
  }, resumedOffer);
  await page.locator("main .pay .verdict.fail").filter({ hasText: /hub closed your payment channel/ }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), "1");
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "abandoned");
  assert.equal(rec.reason, "channel_closed");
  assert.ok(Date.parse(rec.abandoned_at) > 0);
  assert.equal(await sentCount(page), 0);
  assert.equal(stats.handoffs, 0);
  assert.equal(new URL(page.url()).hash, `#/o/chrono-1705/${resumedOffer}`, "the closed press navigated away");
  assert.equal(await page.getByRole("link", { name: "Get a fresh offer" }).count(), 0);
  assert.equal(await page.getByRole("note").filter({ hasText: /You started over/ }).count(), 0);
  assert.equal(stats.hubStatusQueries.slice(hubBefore).filter((q) => q.endsWith("&fresh=1")).length, 2, "the press did not ask the hub fresh before and after the payee");
  assert.equal(stats.invoiceStatusQueries.slice(payeeBefore).filter((q) => q === "?fresh=1").length, 1, "the press did not ask the payee fresh");
  assert.equal(await page.evaluate(() => performance.getEntriesByName("proofdesk-resendingPayment").length), 0);
  const aside = await page.locator("main .pay .verdict.fail").textContent();
  assert.match(aside, /The Proofdesk hub closed your payment channel after the connection dropped\. The payee has not received your payment\. This offer has been withdrawn so nobody can pay it again by mistake\. To buy a report, open the challenge link below in another browser profile, or close every private window and then open it in a new private window\. That gets a new payment channel and a fresh offer\. Any test CKB left on the closed channel is settled on chain by the network\./);
  assert.doesNotMatch(aside, /still available|nothing was paid|did not go through|returns on chain|comes back/i, "the set-aside words overclaim");
  const link = page.locator("main .pay .wrap-value");
  assert.equal(await link.count(), 1);
  assert.equal(await link.textContent(), `${app}#/c/chrono-1705`, "the link to copy is not the challenge page");
  assert.equal(await page.locator("main .pay").filter({ hasText: "#/o/" }).count(), 0, "the withdrawn offer is still linked");
  assert.equal(await page.locator(`main .pay a[href*="${resumedOffer}"]`).count(), 0, "the withdrawn offer is still linked");

  await page.reload();
  await page.locator("main .pay .verdict.fail").filter({ hasText: /hub closed your payment channel/ }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), "1");
  assert.equal(await page.getByRole("link", { name: "Get a fresh offer" }).count(), 0);
  assert.equal(await pay(page).count(), 0);
  assert.equal((await resumedRecord(page)).state, "abandoned");
  assert.equal(await sentCount(page), 0);

  await page.goto(app + "#/o/molecule-117/molecule-117-1");
  await review(page);
  await page.locator("#payment-progress").filter({ hasText: /payment channel was closed by the Proofdesk hub/ }).waitFor();
  const otherWords = await page.locator("#payment-progress").textContent();
  assert.match(otherWords, /This browser's payment channel was closed by the Proofdesk hub, so this browser cannot pay for offers\. To buy a report, open this page in another browser profile, or close every private window and then open it in a new private window\./);
  assert.doesNotMatch(otherWords, /your payment did not|did not go through|nothing was paid|still available/i, "another offer's words speak about a payment it never had");
  assert.equal(await pay(page).isDisabled(), true, "Pay was not disabled on another offer");
  const setupButton = page.locator("main .pay button").filter({ hasText: "Set up payment channel" });
  assert.equal(await setupButton.count(), 1);
  assert.equal(await setupButton.isVisible(), false, "Setup was offered while the channel flag was set");
  assert.equal(await setupButton.evaluate((b) => b.disabled), true);
  assert.equal(stats.handoffs, 0);
  assert.equal(await sentCount(page), 0);
  assert.equal(new URL(page.url()).hash, "#/o/molecule-117/molecule-117-1");
});

test("Stuck payment: closed-channel duplicate presses and a second tab abandon once", async (t) => {
  const { context, page, stats } = await stuckPage(t, { hubStatus: "closed" });
  await pastExitRule(page);
  await asideButton(page).waitFor();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  stats.hubStatus = (_n, fresh) => (fresh ? held.then(() => "closed") : "closed");
  await asideButton(page).scrollIntoViewIfNeeded();
  const box = await asideButton(page).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: 3 });
  await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 1);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(stats.hubStatusQueries.filter((q) => q.endsWith("&fresh=1")).length, 1, "a duplicate press asked again");
  const tab = await context.newPage();
  await tab.goto(app + `#/o/chrono-1705/${resumedOffer}`);
  await tab.getByText(/already open in another tab/).first().waitFor();
  await tab.waitForTimeout(500);
  assert.equal(await asideButton(tab).count(), 0, "a second tab offered the set-aside");
  await tab.close();
  release();
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem("proofdesk.purchase." + id)).state === "abandoned", resumedOffer);
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "abandoned");
  assert.equal(rec.reason, "channel_closed");
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), "1");
  assert.equal(await sentCount(page), 0);
  assert.equal(stats.handoffs, 0);
  const stamp = rec.abandoned_at;
  await page.waitForTimeout(500);
  assert.equal((await resumedRecord(page)).abandoned_at, stamp);
  assert.equal((await resumedRecord(page)).state, "abandoned");
});

test("Stuck payment: Success while a closed-channel press waits abandons nothing and sets no dead flag", async (t) => {
  const { page, stats, H, k } = await stuckPage(t, { hubStatus: "closed" });
  await pastExitRule(page);
  await asideButton(page).waitFor();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  stats.hubStatus = (_n, fresh) => (fresh ? held.then(() => "closed") : "closed");
  await asideButton(page).click();
  await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 1);
  await page.evaluate(({ H, k }) => {
    localStorage.removeItem("fixture.lookup");
    localStorage.setItem("fixture.payment." + H, JSON.stringify({ status: "Success", payment_preimage: k, fee: "0x64", created_at: "0x100", last_updated_at: "0x200" }));
  }, { H, k });
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem("proofdesk.purchase." + id)).state === "settled", resumedOffer);
  release();
  await page.waitForFunction(() => window.proofdesk.state.abandoning.size === 0);
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  const rec = await resumedRecord(page);
  assert.equal(rec.state, "settled");
  assert.equal(rec.abandoned_at, undefined);
  assert.equal(rec.reason, undefined);
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), null);
  assert.equal(await sentCount(page), 0);
});

test("Stuck payment: a closed channel listing no pending payment sets it aside and says the offer was not withdrawn", async (t) => {
  const { page, stats } = await stuckPage(t, { hubStatus: "closed" });
  stats.hubWithdrawn = false;
  await pastExitRule(page);
  await asideButton(page).waitFor();
  await asideButton(page).click();
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem("proofdesk.purchase." + id)).state === "abandoned", resumedOffer);
  const rec = await resumedRecord(page);
  assert.equal(rec.reason, "channel_closed_empty");
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), "1");
  const words = await page.locator("main .pay .verdict.fail").textContent();
  assert.match(words, /The payee has not received your payment\. The hub's list shows no pending payment on the closed channel, so this offer was not withdrawn\. To buy a report, open the challenge link below/);
  assert.doesNotMatch(words, /has been withdrawn|still available|nothing was paid/i);
  assert.equal(await page.locator("main .pay .wrap-value").textContent(), `${app}#/c/chrono-1705`);
  assert.equal(await sentCount(page), 0);
});

test("A Pay press on an offer the server withdrew after it was checked is refused and sends nothing", async (t) => {
  const { page, stats } = await fixture(t);
  await page.goto(app + "#/c/chrono-1705");
  await review(page);
  assert.equal(await page.locator("main details.own-node").isVisible(), true);
  stats.retired = new Set(["chrono-1705-0", "chrono-1705-1", "chrono-1705-2"]);
  await buy(page);
  await page.locator("main .pay").filter({ hasText: /this offer has been withdrawn/ }).waitFor();
  assert.equal(await sentCount(page), 0);
  assert.deepEqual(await page.evaluate(() => window.proofdesk.purchases.all(localStorage)), []);
  assert.equal(await page.locator("main details.own-node").isVisible(), false, "the refused offer's invoice is still offered for another node");
  await page.getByRole("button", { name: "Open the evidence" }).click();
  assert.equal((await page.locator("#evidence").textContent()).includes("fixture-invoice-chrono-1705-"), false, "the evidence drawer still shows the refused offer's invoice");
});

// The dead-channel flag left by a closed-channel set-aside on another offer disables paying only
// for offers without a purchase in this browser; a purchase in flight or settled keeps its own
// controls and report.
const closedFlag = { "proofdesk.channel-closed": "1" };
const deadWords = /hub closed your payment channel|payment channel was closed by the Proofdesk hub/i;

test("Stuck payment: with the dead-channel flag set, a sent payment the node has no record of keeps its resend and opens its report", async (t) => {
  const { page, stats } = await resumeSent(t, { items: closedFlag });
  await resendButton(page).waitFor();
  assert.doesNotMatch(await progressText(page), deadWords);
  assert.match(await progressText(page), /You can send the same payment again/);
  assert.equal(await pay(page).count(), 0);
  await resendButton(page).click();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal(await sentCount(page), 1);
  assert.equal((await resumedRecord(page)).state, "settled");
  assert.equal(stats.handoffs, 0);
  // Reloaded with the flag still set, the settled purchase opens its report again.
  await page.reload();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), "1");
  assert.equal(await page.locator("main .pay").filter({ hasText: deadWords }).count(), 0, "the settled purchase showed the dead-channel message");
  assert.equal(await sentCount(page), 1, "the reload sent again");
});

test("Stuck payment: with the dead-channel flag set, a settled payment opens its report", async (t) => {
  const { page, H, k } = await resumeSent(t, { items: closedFlag });
  await settledOn(page, "missing");
  await page.evaluate(({ H, k }) => localStorage.setItem("fixture.payment." + H,
    JSON.stringify({ status: "Success", payment_preimage: k, fee: "0x64", created_at: "0x100", last_updated_at: "0x200" })), { H, k });
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal((await resumedRecord(page)).state, "settled");
  assert.equal(await page.locator("main .pay").filter({ hasText: deadWords }).count(), 0, "the settled purchase showed the dead-channel message");
  assert.equal(await sentCount(page), 0);
});

test("Stuck payment: with the dead-channel flag set, a stuck sent payment keeps its start-over and re-check controls", async (t) => {
  const { page } = await stuckPage(t, { items: { ...wedged, ...closedFlag } });
  await pastExitRule(page);
  await exitButton(page).waitFor();
  await recheckButton(page).waitFor();
  assert.doesNotMatch(await progressText(page), deadWords);
  assert.match(await progressText(page), /You can start over with a fresh offer/);
  assert.equal(await pay(page).count(), 0);
  assert.equal((await resumedRecord(page)).state, "sent");
  assert.equal(await sentCount(page), 0);
});

// A browser whose channel the hub closed has nothing to make ready: its node runs no readiness
// checks (no route dry runs) on boot, on the reload onto another offer, or in a second tab, while a
// profile without the flag still prepares its channel at boot.
// A page that never loads the node module (a second tab) has no call log and probes nothing.
const dryRuns = (page) => page.evaluate(() => (window.fixturePayments ?? []).filter(({ dry_run }) => dry_run).length);
test("Dead channel: with the flag set and no purchase in flight, boot runs no readiness dry runs, even on another offer and in a second tab", async (t) => {
  for (const flagged of [false, true]) {
    const { page, stats } = await resumeSent(t, { routing: "trampoline", record: { state: "abandoned", reason: flagged ? "channel_closed" : null },
      items: flagged ? closedFlag : {} });
    await page.goto(app + "#/c/molecule-117");
    await page.reload();
    await review(page);
    if (!flagged) {
      await page.waitForFunction(() => window.fixturePayments.some(({ dry_run }) => dry_run));
      continue;
    }
    await page.waitForTimeout(3000);
    assert.equal(await dryRuns(page), 0, "the dead channel was probed");
    assert.equal(await page.evaluate(() => window.__pdTimings.channelReadiness ?? null), null);
    assert.equal(await page.evaluate(() => window.proofdesk.state.usable), false);
    assert.equal(await pay(page).isDisabled(), true);
    assert.match(await progressText(page), deadWords);
    assert.equal(stats.handoffs, 0);
    const second = await page.context().newPage();
    await second.goto(app + "#/c/molecule-117");
    await second.getByText(/already open in another tab/).waitFor();
    await second.waitForTimeout(1500);
    assert.equal(await dryRuns(second), 0, "the second tab probed the dead channel");
    assert.equal(await dryRuns(page), 0);
  }
});

test("Dead channel: a purchase settled after the flag was set opens its report on reload without any readiness dry run", async (t) => {
  const { page } = await resumeSent(t, { routing: "trampoline", items: closedFlag });
  await resendButton(page).waitFor();
  assert.ok(await dryRuns(page) > 0, "a payment in flight on the channel still gets its readiness checks");
  await resendButton(page).click();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.equal((await resumedRecord(page)).state, "settled");
  await page.reload();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  await page.waitForTimeout(3000);
  assert.equal(await dryRuns(page), 0, "the settled purchase's reload probed the dead channel");
  assert.equal(await page.evaluate(() => window.fixturePayments.filter(({ dry_run }) => !dry_run).length), 0, "the reload sent a payment");
});

// The hub closed the channel before the reopened page ever reached channel ready: this node still
// lists the channel ready with the payment's offered TLC, but every readiness dry run fails. Once the
// hub's own read says closed, the page stops its dry runs and offers the hub-confirmed set-aside.
test("Stuck payment: a hub that closed the channel before the reopened page was ready stops the readiness dry runs and offers the set-aside", async (t) => {
  const { page, stats } = await resumeSent(t, { routing: "trampoline", hubStatus: "closed",
    items: { ...wedged, "fixture.route-dead": "1" }, beforeReload: (p) => p.clock.install() });
  await page.waitForFunction(() => (window.fixturePayments ?? []).some(({ dry_run }) => dry_run));
  await page.waitForTimeout(3000);
  const settled = await dryRuns(page);
  await pastExitRule(page);
  await asideButton(page).waitFor({ timeout: 8000 });
  assert.equal(await dryRuns(page), settled, "the page kept probing the channel the hub closed");
  assert.ok(stats.hubStatusCalls >= 2, String(stats.hubStatusCalls));
  assert.equal(await resendButton(page).count(), 0);
  await asideButton(page).click();
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem("proofdesk.purchase." + id)).state === "abandoned", resumedOffer);
  const rec = await resumedRecord(page);
  assert.equal(rec.reason, "channel_closed");
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), "1");
  assert.equal(await page.evaluate(() => window.fixturePayments.filter(({ dry_run }) => !dry_run).length), 0, "a payment was sent");
  assert.equal(await sentCount(page), 0);
  await page.clock.fastForward(STUCK_MS + 10000);
  await page.waitForTimeout(800);
  assert.equal(await dryRuns(page), settled, "the page probed the closed channel after the set-aside");
});

// The same early close with nothing offered on the channel: readiness stops on the hub's "closed"
// answer, and the page never offers to send the payment again over that dead channel.
test("Interrupted payment: a hub that closed the channel before the reopened page was ready offers no resend", async (t) => {
  const { page } = await resumeSent(t, { routing: "trampoline", hubStatus: "closed", items: { "fixture.route-dead": "1" } });
  await page.waitForFunction(() => window.proofdesk.state.hubClosed === true && window.proofdesk.state.usable === true);
  await settledOn(page, "missing");
  await page.waitForTimeout(1500);
  assert.equal(await resendButton(page).count(), 0, "a resend was offered on the channel the hub closed");
  assert.equal(await page.evaluate(() => window.fixturePayments.filter(({ dry_run }) => !dry_run).length), 0, "a payment was sent");
  assert.equal((await resumedRecord(page)).state, "sent");
  await page.goto(app + "#/o/molecule-117/molecule-117-1");
  await page.waitForFunction(() => window.proofdesk.state.hubClosed === true);
  assert.equal(await pay(page).isDisabled(), true, "Pay was enabled on another offer over the channel the hub closed");
});

// Only a "closed" answer stops readiness: a hub-status call that fails, or a hub that answers
// idle, leaves the page retrying its route checks as before, with no set-aside and no payment.
for (const hubStatus of ["http500", "abort", "idle"]) {
  test(`Stuck payment: a failing route check with hub answer ${hubStatus} keeps the readiness checks running`, async (t) => {
    const { page, stats } = await resumeSent(t, { routing: "trampoline", hubStatus, items: { ...wedged, "fixture.route-dead": "1" } });
    await page.waitForFunction(() => (window.fixturePayments ?? []).some(({ dry_run }) => dry_run));
    await page.waitForTimeout(1500);
    const first = await dryRuns(page);
    await page.waitForTimeout(1500);
    assert.ok(await dryRuns(page) > first, "the readiness checks stopped without a closed hub answer");
    assert.ok(stats.hubStatusCalls >= 1, String(stats.hubStatusCalls));
    assert.equal(await page.evaluate(() => window.proofdesk.state.usable), false);
    assert.equal(await page.evaluate(() => window.proofdesk.state.hubClosed), false);
    assert.equal(await asideButton(page).count(), 0);
    assert.equal(await page.evaluate(() => window.fixturePayments.filter(({ dry_run }) => !dry_run).length), 0, "a payment was sent");
    assert.equal((await resumedRecord(page)).state, "sent");
  });
}

// Why a channel this browser's own node no longer shows ready is never set aside: every local
// check (the 120 s count, the saved balance, the offered TLC) reads that ready channel, and no live
// run has shown what this node reports once the hub closes it (the runs saw it stay ready).
test("Stuck payment: a channel this browser's node no longer shows ready is never set aside, even with closed hub answers", async (t) => {
  const { page, stats } = await stuckPage(t, { hubStatus: "closed" });
  await page.evaluate(() => localStorage.setItem("fixture.state", "Closed"));
  await pastExitRule(page);
  await page.clock.fastForward(6000);
  await page.waitForTimeout(800);
  assert.equal(await asideButton(page).count(), 0);
  assert.equal(await exitButton(page).count(), 0);
  assert.equal(stats.hubStatusCalls, 0, "the hub was asked though the local channel is not ready");
  assert.doesNotMatch(await progressText(page), /nothing was paid|hub closed/i);
  assert.equal((await resumedRecord(page)).state, "sent");
  assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.channel-closed")), null);
  assert.equal(await sentCount(page), 0);
});

test("6. The static verifier accepts genuine public files and rejects altered or mismatched files", async (t) => {
  const { page } = await fixture(t);
  const requested = [];
  page.on("request", (request) => requested.push(new URL(request.url()).pathname));
  const response = await page.goto(origin + "/verify.html");
  assert.equal(response.status(), 200);
  const sample = "chrono-1705";
  const challenge = path.join(root, "challenges", sample + ".json");
  const receipt = path.join(root, "samples", sample, "receipt.bin");
  await page.getByText("Use individual files").click();
  await page.getByLabel("Signed challenge file").setInputFiles(challenge);
  await page.getByLabel("Challenge signature").setInputFiles(path.join(root, "challenges", sample + ".sig"));
  await page.getByLabel("Proof receipt").setInputFiles(receipt);
  await page.getByLabel("Offer metadata").setInputFiles(path.join(root, "samples", sample, "meta.json"));
  const verify = page.getByRole("button", { name: "Verify proof" });
  await verify.click();
  await page.getByText("Challenge signature, proof and bindings verified.").waitFor();
  await shot(page, "sol7-verifier-phone");
  const bytes = await readFile(challenge);
  await page.getByLabel("Signed challenge file").setInputFiles({ name: "changed.json", mimeType: "application/json", buffer: Buffer.concat([bytes, Buffer.from(" ")]) });
  await verify.click();
  await page.getByText(/Challenge signature did not verify/).waitFor();
  await page.getByLabel("Signed challenge file").setInputFiles(challenge);
  await page.getByLabel("Challenge signature").setInputFiles(path.join(root, "challenges", "molecule-117.sig"));
  await verify.click();
  await page.getByText(/Challenge signature did not verify/).waitFor();
  await page.getByLabel("Challenge signature").setInputFiles(path.join(root, "challenges", sample + ".sig"));
  await page.getByLabel("Proof receipt").setInputFiles({ name: "changed.bin", mimeType: "application/octet-stream", buffer: Buffer.from([1, 2, 3]) });
  await verify.click();
  await page.getByText(/Proof verification failed/).waitFor();
  const evidence = {
    version: 1,
    challenge_b64: bytes.toString("base64"),
    signature: await readFile(path.join(root, "challenges", sample + ".sig"), "utf8"),
    receipt_b64: (await readFile(receipt)).toString("base64"),
    meta: JSON.parse(await readFile(path.join(root, "samples", sample, "meta.json"), "utf8")),
  };
  const selectPackage = (value) => page.getByLabel("Verification package").setInputFiles({ name: "verification.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value)) });
  await selectPackage(evidence);
  await verify.click();
  await page.getByText("Challenge signature, proof and bindings verified.").waitFor();
  await selectPackage({ ...evidence, meta: { ...evidence.meta, challenge_id: "different" } });
  await verify.click();
  await page.getByText(/The offer metadata does not match/).waitFor();
  await selectPackage({ ...evidence, version: 2 });
  await verify.click();
  await page.getByText(/Unsupported verification package version/).waitFor();
  assert.ok(requested.every((pathname) => !pathname.startsWith("/api/") && !pathname.includes("node.js")), requested.join(", "));
});

function realUnzip(zipPath, outDir) {
  const tryCmd = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: "utf8" });
    if (r.error && r.error.code === "ENOENT") return null;
    if (r.status !== 0) {
      throw new Error(`${cmd} ${args.join(" ")} failed (exit ${r.status}): ${r.stderr || r.stdout}`);
    }
    return r.stdout;
  };
  if (tryCmd("unzip", ["-t", zipPath]) !== null) {
    tryCmd("unzip", ["-q", "-o", zipPath, "-d", outDir]);
    return;
  }
  const py = ["python3", "python"].find((bin) => tryCmd(bin, ["--version"]) !== null);
  if (py) {
    tryCmd(py, [
      "-c",
      "import sys, zipfile; zf = zipfile.ZipFile(sys.argv[1]); bad = zf.testzip(); assert bad is None, bad; zf.extractall(sys.argv[2])",
      zipPath,
      outDir,
    ]);
    return;
  }
  throw new Error("no unzip or python available to verify zip");
}

async function openReportFixture(t, program) {
  const challengeBytes = await readFile(path.join(root, "challenges", `${program}.json`));
  const challenge = JSON.parse(challengeBytes.toString("utf8"));
  const signature = (await readFile(path.join(root, "challenges", `${program}.sig`), "utf8")).trim();
  const fix = JSON.parse(await readFile(path.join(root, "challenges", `${program}.fix.json`), "utf8"));
  const badInputText = await readFile(path.join(root, "prover", "inputs", `${program}.bad.json`), "utf8");

  const k = randomBytes(32).toString("hex");
  const H = digest(Buffer.from(k, "hex"));
  const offerId = `${program}-kit-0`;
  const invoice = `fixture-invoice-${offerId}`;
  const journal = {
    H,
    E: "02" + "12".repeat(32),
    M: challenge.maintainer_pubkey,
    challenge_sha256: digest(challengeBytes),
    payee: seller,
    tag: "ab".repeat(32),
    C: "01",
  };
  const offer = {
    offer_id: offerId,
    invoice,
    receipt_b64: Buffer.from(JSON.stringify(journal)).toString("base64"),
    meta: { challenge_id: program, payee: seller },
  };

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e.message)));

  await context.route("**/js/node.js", (route) => route.fulfill({ contentType: "text/javascript", body: `
    const invoices = ${JSON.stringify({ [invoice]: { H, k } })};
    const key = "proofdesk.keys";
    export const hasNodeState = () => localStorage.getItem(key) !== null;
    export const isNotFound = (e) => e.message === "payment session not found";
    export class BuyerNode {
      async start({ keys } = {}) {
        this.funded = !keys;
        this.info = { pubkey: ${JSON.stringify(challenge.maintainer_pubkey)} };
        this.fiber = { newInvoice: async () => ({ invoice_address: "different" }) };
      }
      async stop() {}
      async connectHub() {}
      async hubConnected() { return true; }
      async hubChannels() {
        return this.funded ? [{ channel_id: ${JSON.stringify(channel)}, state: { state_name: "ChannelReady" }, enabled: true, local_balance: this.balance ?? "1000000000" }] : [];
      }
      async status() { return { connected: true, channels: this.funded ? 1 : 0, spendable: 1_000_000_000n }; }
      async waitUsable() { return this.status(); }
      async parseInvoice() {
        return { currency: "Fibt", amount: ${challenge.price_shannons}, data: { payment_hash: ${JSON.stringify(H)}, timestamp: Date.now(), attrs: [
          { payee_public_key: ${JSON.stringify(seller)} }, { hash_algorithm: "sha256" }, { expiry_time: 3600 },
        ] } };
      }
      async sendPayment() {
        if (!this.funded) throw new Error("no funded channel");
        this.balance = (1000000000n - BigInt(${challenge.price_shannons}) - 100n).toString();
        localStorage.setItem("fixture.payment." + ${JSON.stringify(H)}, JSON.stringify({ status: "Success", payment_preimage: ${JSON.stringify(k)}, fee: "0x64", created_at: "0x100", last_updated_at: "0x200" }));
        return { payment_hash: ${JSON.stringify(H)} };
      }
      async getPayment(hash) {
        const payment = localStorage.getItem("fixture.payment." + hash.replace(/^0x/, ""));
        if (!payment) throw new Error("payment session not found");
        return JSON.parse(payment);
      }
    }
  ` }));

  await context.route("**/wasm/proofdesk_verify_wasm.js*", (route) => {
    const url = new URL(route.request().url());
    if (route.request().resourceType() !== "script" || url.searchParams.get("raw") === "1") {
      return route.fallback();
    }
    return route.fulfill({
      contentType: "text/javascript",
      body: `
        import init, * as real from "/wasm/proofdesk_verify_wasm.js?raw=1";
        export * from "/wasm/proofdesk_verify_wasm.js?raw=1";
        export default function (...args) { return init(...args); }
        const expected = ${JSON.stringify(JSON.stringify(journal))};
        export function verify_receipt(bytes) {
          const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          if (json !== expected) throw new Error("invalid fixture receipt");
          return json;
        }
        export function open_report() {
          return real.encode_input(${JSON.stringify(program)}, ${JSON.stringify(badInputText)});
        }
      `,
    });
  });

  await context.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const [, , a, b, c] = url.pathname.split("/");
    const json = (data, status = 200) => route.fulfill({ status, json: data });
    if (a === "config") return json({ wasmEntry: "/wasm/proofdesk_verify_wasm.js", hubPubkey: hub, recordedRun: false });
    if (a === "demo-maintainer-key") return json({ pubkey: challenge.maintainer_pubkey });
    if (a === "health") return json({ can_carry: true });
    if (a === "handoff") return json({ id: "fixture", dump: { keys: "fixture-keys", dbs: [] } });
    if (a === "challenges" && b === program) {
      if (c === "file") return route.fulfill({ status: 200, contentType: "application/json", body: challengeBytes });
      if (c === "signature") return route.fulfill({ status: 200, contentType: "text/plain", body: signature + "\n" });
    }
    if (a === "offers") {
      if (b === "next") return json({ offer, decoy_invoice: "different" });
      if (b === offerId && c === "settled") return json({ fix });
      if (b === offerId && c === "invoice-status") return json({ status: "unpaid" });
      if (b === offerId) return json(offer);
    }
    return json({ error: "unconfigured fixture" }, 404);
  });

  await page.goto(`${app}#/c/${program}`);
  await review(page);
  await buy(page);
  await page.getByRole("heading", { name: "Report opened" }).waitFor();

  return { context, page, pageErrors, challengeBytes, signature, badInputText, offerId };
}

test("7. Replay kit appears after a report opens and passes real unzip and node replay.mjs", async (t) => {
  for (const program of challengeIds) {
    const { context, page, pageErrors, challengeBytes, signature, offerId } = await openReportFixture(t, program);

    await page.getByText("The offline replay kit contains the plaintext report. It runs in Node and uses Proofdesk's copy of the rule, not the upstream project's own test.").waitFor();
    const kitButton = page.getByRole("button", { name: "Download offline replay kit" });
    assert.equal(await kitButton.isVisible(), true);
    const [dl] = await Promise.all([page.waitForEvent("download"), kitButton.click()]);
    assert.equal(dl.suggestedFilename(), `${program}-replay-kit-${offerId}.zip`);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `proofdesk-ui-kit-${program}-`));
    try {
      const zipPath = path.join(tmp, dl.suggestedFilename());
      const extractDir = path.join(tmp, "kit");
      await dl.saveAs(zipPath);
      realUnzip(zipPath, extractDir);

      assert.deepEqual(fs.readFileSync(path.join(extractDir, `${program}.json`)), challengeBytes);
      assert.equal(fs.readFileSync(path.join(extractDir, `${program}.sig`), "utf8").trim(), signature);

      const replayOut = execFileSync(process.execPath, ["replay.mjs"], { cwd: extractDir, encoding: "utf8" });
      assert.match(replayOut, new RegExp(`Challenge:\\s+${program}`));
      assert.match(replayOut, /Signature check:\s+PASS/);
      assert.match(replayOut, /Input check:\s+PASS/);
      assert.match(replayOut, /Old revision:\s+FAILS/);
      assert.match(replayOut, /Fixed revision:\s+PASSES/);
      assert.match(replayOut, /Result:\s+PASS \(old fails, fixed passes\)/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    assert.deepEqual(pageErrors, []);
    await context.close();
  }
});

test("8. Rust regression test download appears after a report opens and contains the generated Rust file", async (t) => {
  for (const program of challengeIds) {
    const { context, page, pageErrors, badInputText } = await openReportFixture(t, program);

    await page.getByText("Rust regression test: a Cargo test for the upstream crate (fails on the old revision, passes on the fixed one).").waitFor();
    const rustButton = page.getByRole("button", { name: "Download Rust regression test" });
    assert.equal(await rustButton.isVisible(), true);

    const [dl] = await Promise.all([page.waitForEvent("download"), rustButton.click()]);
    const expected = regressionTest(program, encodeInputBytes(program, JSON.parse(badInputText)));
    assert.equal(dl.suggestedFilename(), expected.filename);

    const downloaded = await readFile(await dl.path(), "utf8");
    assert.equal(downloaded, expected.source);
    assert.equal(downloaded.includes("pdcore"), false);

    assert.deepEqual(pageErrors, []);
    await context.close();
  }
});

// The own-node option and the evidence drawer show the invoice only to a visitor who can pay it once.
const ownNode = (page) => page.locator("main details.own-node");
async function evidenceShowsInvoice(page, invoice) {
  await page.getByRole("button", { name: "Open the evidence" }).click();
  const text = await page.locator("#evidence").textContent();
  await page.locator("#evidence-close").click();
  return text.includes(invoice);
}

test("Own node: a fresh visitor on an offer on sale sees the invoice, and it hides once this browser has a purchase of it", async (t) => {
  const { page } = await fixture(t);
  await page.goto(app + "#/o/chrono-1705/chrono-1705-0");
  await review(page);
  assert.equal(await ownNode(page).isVisible(), true);
  assert.equal(await evidenceShowsInvoice(page, "fixture-invoice-chrono-1705-0"), true);
  await page.evaluate(() => {
    localStorage.setItem("proofdesk.purchase.chrono-1705-0", JSON.stringify({ offer_id: "chrono-1705-0", challenge_id: "chrono-1705", payment_hash: "00", invoice: "fixture-invoice-chrono-1705-0", route: "browser", state: "intent", created_at: new Date().toISOString() }));
    window.proofdesk.state.repaintPay();
  });
  assert.equal(await ownNode(page).isVisible(), false, "the invoice stays offered after a purchase began");
  assert.equal(await evidenceShowsInvoice(page, "fixture-invoice-chrono-1705-0"), false);
});

for (const [label, record, items] of [
  ["a sent payment", {}, {}],
  ["a payment set aside after the hub closed the channel", { state: "abandoned", reason: "channel_closed" }, { "proofdesk.channel-closed": "1" }],
  ["a failed payment", { state: "failed", error: "x" }, {}],
]) {
  test(`Own node: ${label} hides the invoice from the own-node option and the evidence drawer`, async (t) => {
    const { page } = await resumeSent(t, { record, items });
    await review(page);
    await page.waitForTimeout(500);
    assert.equal(await ownNode(page).isVisible(), false);
    assert.equal(await evidenceShowsInvoice(page, `fixture-invoice-${resumedOffer}`), false);
    assert.match(await page.getByRole("button", { name: "Open the evidence" }).textContent(), /evidence/);
  });
}

test("Own node: the dead-channel flag hides the invoice on another offer, and a withdrawn offer is never shown", async (t) => {
  const { page, stats } = await fixture(t);
  await page.goto(app);
  await page.evaluate(() => localStorage.setItem("proofdesk.channel-closed", "1"));
  await page.goto(app + "#/o/chrono-1705/chrono-1705-1");
  await review(page);
  assert.equal(await ownNode(page).isVisible(), false);
  assert.equal(await evidenceShowsInvoice(page, "fixture-invoice-chrono-1705-1"), false);
  await page.evaluate(() => localStorage.removeItem("proofdesk.channel-closed"));
  stats.retired = new Set(["chrono-1705-2"]);
  await page.goto(app + "#/o/chrono-1705/chrono-1705-2");
  await page.getByRole("heading", { name: "No offer to buy yet" }).waitFor();
  assert.equal(await ownNode(page).count(), 0);
  assert.equal(await page.locator("main").textContent().then((x) => x.includes("fixture-invoice-chrono-1705-2")), false);
});

test("Own node: a server answer that the offer is withdrawn or held hides the invoice", async (t) => {
  for (const flag of ["withdrawn", "held"]) {
    const { page } = await resumeSent(t, { payeeStatus: flag, record: { state: "intent" } });
    await review(page);
    await page.evaluate(() => localStorage.removeItem("proofdesk.purchase.chrono-1705-0"));
    await page.evaluate(({ id, flag }) => {
      window.proofdesk.state.payeeStatus.set(id, { status: "unpaid", offSale: flag === "held", at: performance.now() });
      if (flag === "withdrawn") window.proofdesk.state.hubStatus.set(id, { status: "closed", at: performance.now(), withdrawn: true });
      window.proofdesk.state.repaintPay();
    }, { id: resumedOffer, flag });
    assert.equal(await ownNode(page).isVisible(), false, flag);
    assert.equal(await evidenceShowsInvoice(page, `fixture-invoice-${resumedOffer}`), false, flag);
  }
});

test("No offer while a payment is in progress says so, and a plain empty stock keeps its own wording", async (t) => {
  const { page } = await fixture(t);
  const held = "a payment to an offer for this challenge is in progress through the Proofdesk hub, so no offer is on sale right now. Try again in a few minutes.";
  await page.route("**/api/offers/next?**", (route) => route.fulfill({ status: 404, json: { error: held, held: true } }));
  await page.goto(app + "#/c/chrono-1705");
  await page.getByRole("heading", { name: "A payment is in progress" }).waitFor();
  assert.equal(await page.locator("main .notice").first().textContent(), held);
  await page.unroute("**/api/offers/next?**");
  await page.route("**/api/offers/next?**", (route) => route.fulfill({ status: 404, json: { error: "no unpaid offer for this challenge" } }));
  await page.reload();
  await page.getByRole("heading", { name: "No offer to buy yet" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "A payment is in progress" }).count(), 0);
});

test("The Pay press rechecks the offer with fresh=1", async (t) => {
  const { page } = await fixture(t);
  const asked = [];
  page.on("request", (r) => { if (/\/api\/offers\/chrono-1705-\d$|\/api\/offers\/chrono-1705-\d\?/.test(r.url())) asked.push(new URL(r.url()).search); });
  await page.goto(app + "#/o/chrono-1705/chrono-1705-0");
  await review(page);
  assert.deepEqual(asked, [""], "the page load asks without fresh");
  await setup(page).click();
  await pay(page).click();
  await page.getByRole("heading", { name: "Report opened" }).waitFor();
  assert.deepEqual(asked, ["", "?fresh=1"]);
});
