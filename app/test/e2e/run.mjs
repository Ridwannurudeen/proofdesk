// End-to-end test in headless Chrome against CKB testnet.
//
// Part 1 (payments): the test explicitly imports a pooled channel for its direct RPC
// payments. The page's node pays researcher invoices routed
// buyer -> hub -> researcher; get_payment must return exactly the researcher's preimage k.
// It also checks real fnn invoices against the buyer checks, the one-payment gate, and that
// a reload resumes the same node without a second hand-off.
//
// Part 2 (full purchase, runs when verify-wasm/pkg and an offer exist): the judge journey in
// the UI: altered offers are rejected with no payment, the genuine offer is paid once, the
// report opens, old fails and fixed passes on replay, the test downloads, a random key
// is refused, and a reload shows the opened report without paying again.
//
// At the end the node is stopped and its state goes back into the pool, so the channel is
// reused and only one copy of it ever exists.
//
// Env: as for the server, plus PROOFDESK_RESEARCHER_RPC (default http://127.0.0.1:8227).
// Usage: node test/e2e/run.mjs [payments|full|all]   (default all; "full" skips part 1)
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../server/config.mjs";
import { createApp } from "../../server/index.mjs";
import { Pool } from "../../server/pool.mjs";
import { findChrome, rpc } from "../../tools/lib.mjs";

const mode = process.argv[2] ?? "all";
const researcherRpc = process.env.PROOFDESK_RESEARCHER_RPC ?? "http://127.0.0.1:8227";
const results = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - t0, detail });
    console.log(`PASS ${name} (${Date.now() - t0} ms)${detail ? ` ${detail}` : ""}`);
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, detail: e.message });
    console.log(`FAIL ${name}: ${e.message}`);
    throw e;
  }
};

const researcher = await rpc(researcherRpc, "node_info");
const cfg = loadConfig({ ...process.env, PROOFDESK_RESEARCHER_PUBKEY: process.env.PROOFDESK_RESEARCHER_PUBKEY ?? researcher.pubkey });
const { server, catalog } = await createApp(cfg);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const app = `${origin}/app`;
const pool = new Pool(cfg.poolDir);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-e2e-"));
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-e2e-dl-"));
const ctx = await chromium.launchPersistentContext(profile, { executablePath: findChrome(), headless: true, acceptDownloads: true, downloadsPath: downloads });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e.message)));
let nodeStarted = false;

async function waitUsable() {
  await page.waitForFunction(() => window.proofdesk?.state.usable === true, null, { timeout: 180000, polling: 250 });
  return page.evaluate(() => window.proofdesk.state.spendable.toString());
}

async function routedPayment(amountShannons, maxFee) {
  const k = crypto.randomBytes(32).toString("hex");
  const h = crypto.createHash("sha256").update(Buffer.from(k, "hex")).digest("hex");
  const inv = await rpc(researcherRpc, "new_invoice", [{ amount: "0x" + amountShannons.toString(16), currency: "Fibt", payment_preimage: "0x" + k, hash_algorithm: "sha256", expiry: "0xe10" }]);
  const r = await page.evaluate(async ([invoice, fee]) => {
    const node = window.proofdesk.state.node;
    const t0 = performance.now();
    const sp = await node.sendPayment(invoice, fee == null ? undefined : BigInt(fee));
    for (;;) {
      const p = await node.getPayment(sp.payment_hash);
      if (p.status === "Success" || p.status === "Failed") return { ...p, ms: performance.now() - t0 };
      if (performance.now() - t0 > 90000) return { ...p, ms: performance.now() - t0 };
      await new Promise((ok) => setTimeout(ok, 100));
    }
  }, [inv.invoice_address, maxFee == null ? null : String(maxFee)]);
  return { ...r, k, h, invoice: inv.invoice_address };
}

async function routedPaymentOk(amountShannons, maxFee) {
  const r = await routedPayment(amountShannons, maxFee);
  const { k, h } = r;
  assert.equal(r.status, "Success", `payment ${r.status}: ${r.failed_error ?? ""}`);
  assert.equal(r.payment_preimage, k, "get_payment must return exactly k");
  assert.equal(r.payment_hash.replace(/^0x/, ""), h, "payment hash must be sha256(k)");
  const replyKeys = Object.keys(r).filter((x) => !["k", "h", "invoice", "ms"].includes(x));
  return { ms: Math.round(r.ms), fee: BigInt(r.fee ?? 0), replyKeys, invoice: r.invoice, k, h };
}

try {
  const poolBefore = pool.count();
  await step("page loads cross-origin isolated without claiming a pooled channel", async () => {
    assert.ok(poolBefore > 0, "the pool is empty; run tools/fill-pool.mjs first");
    await page.goto(app + "#/desk"); // the catalogue alone does not start the node
    await page.waitForFunction(() => window.proofdesk?.state.node, null, { timeout: 60000 });
    assert.equal(await page.evaluate(() => self.crossOriginIsolated), true);
    assert.equal(await page.evaluate(() => window.proofdesk.state.scratch), true);
    assert.equal(pool.count(), poolBefore);
  });

  if (mode !== "full") {
    await step("import a pooled channel for direct test payments", async () => {
      await page.evaluate(async () => {
        const response = await fetch("/api/handoff", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        if (!response.ok) throw new Error(`pool handoff failed (HTTP ${response.status})`);
        const { dump } = await response.json();
        await window.proofdesk.state.node.stop();
        const { importState } = await import("/js/state-transfer.js");
        await importState(dump);
      });
      nodeStarted = true;
      await page.reload();
      assert.equal(pool.count(), poolBefore - 1);
      return `spendable ${BigInt(await waitUsable()) / 100000000n} CKB`;
    });
    const hub = await rpc(cfg.hubRpc, "node_info");
    const hubPpm = Number(BigInt(hub.tlc_fee_proportional_millionths));
    const { maxFeeShannons } = await import("../../web/js/util.js");
    await step("routed payment buyer -> hub -> researcher with max_fee_amount returns exactly k (x3)", async () => {
      // fnn 0.10.1 returns the route (`routers`) from get_payment only in debug builds
      // (#[cfg(debug_assertions)] in fiber-json-types/src/payment.rs), so the route is proven
      // from what release nodes do report:
      //  - the buyer node's only channels are with the hub, so any payment leaves through it;
      //  - the fee paid equals the hub's proportional fee on the amount, so one hop forwarded;
      //  - the hub's channel with this buyer gains amount + fee and its channel with the
      //    researcher loses exactly amount;
      //  - the researcher's invoice is Paid.
      const out = [];
      const maxFee = maxFeeShannons(100000000n, hubPpm);
      const buyer = await page.evaluate(() => window.proofdesk.state.node.info.pubkey);
      const buyerPeers = await page.evaluate(async () => [...new Set((await window.proofdesk.state.node.fiber.listChannels({})).channels.map((c) => c.pubkey))]);
      assert.deepEqual(buyerPeers, [hub.pubkey], `buyer channels go to ${buyerPeers.join(", ")}`);
      const hubSide = async () => {
        const { channels } = await rpc(cfg.hubRpc, "list_channels", [{}]);
        const one = (pk) => channels.filter((c) => c.pubkey === pk && c.state.state_name === "ChannelReady");
        const sum = (cs) => cs.reduce((s, c) => s + BigInt(c.local_balance), 0n);
        const pending = (cs) => cs.reduce((s, c) => s + BigInt(c.offered_tlc_balance) + BigInt(c.received_tlc_balance), 0n);
        return { fromBuyer: sum(one(buyer)), toResearcher: sum(one(researcher.pubkey)), pending: pending([...one(buyer), ...one(researcher.pubkey)]) };
      };
      const settledHub = async () => {
        for (let i = 0; i < 50; i++) {
          const s = await hubSide();
          if (s.pending === 0n) return s;
          await new Promise((ok) => setTimeout(ok, 200));
        }
        throw new Error("hub channels still hold in-flight TLCs");
      };
      for (let i = 0; i < 3; i++) {
        const before = await settledHub();
        const amount = 100000000n;
        const p = await routedPaymentOk(amount, maxFee);
        const after = await settledHub();
        const expectedFee = (amount * BigInt(hubPpm) + 999999n) / 1000000n;
        assert.ok(p.fee > 0n, "no routing fee: the payment did not pass through a forwarding node");
        assert.ok(p.fee <= maxFee, `fee ${p.fee} over max ${maxFee}`);
        assert.ok(p.fee === expectedFee || p.fee === (amount * BigInt(hubPpm)) / 1000000n, `fee ${p.fee} is not the hub's ${hubPpm} ppm on ${amount}`);
        assert.equal(after.fromBuyer - before.fromBuyer, amount + p.fee, "hub's channel with the buyer did not gain amount + fee");
        assert.equal(before.toResearcher - after.toResearcher, amount, "hub's channel with the researcher did not lose the amount");
        const inv = await rpc(researcherRpc, "get_invoice", [{ payment_hash: "0x" + p.h }]);
        assert.equal(inv.status, "Paid", `researcher invoice ${inv.status}`);
        out.push(`${i === 0 ? `get_payment keys ${p.replyKeys.join(",")}; ` : ""}${p.ms} ms, fee ${p.fee} (max ${maxFee}), hub +${after.fromBuyer - before.fromBuyer} from buyer / -${before.toResearcher - after.toResearcher} to researcher, invoice Paid`);
      }
      return out.join("; ");
    });
    await step("reply shape of the browser node's dry-run send_payment (recorded)", async () => {
      const k = crypto.randomBytes(32).toString("hex");
      const inv = await rpc(researcherRpc, "new_invoice", [{ amount: "0x5f5e100", currency: "Fibt", payment_preimage: "0x" + k, hash_algorithm: "sha256", expiry: "0xe10" }]);
      const r = await page.evaluate(async (invoice) => {
        const f = window.proofdesk.state.node.fiber;
        const dry = await f.sendPayment({ invoice, dry_run: true });
        return { dry: Object.keys(dry), dryFee: dry.fee, dryRouters: dry.routers ?? dry.router ?? null };
      }, inv.invoice_address);
      await rpc(researcherRpc, "cancel_invoice", [{ payment_hash: inv.invoice.data.payment_hash }]).catch(() => {});
      return `dry-run reply keys ${r.dry.join(",")}; fee ${r.dryFee}; route field ${JSON.stringify(r.dryRouters)}`;
    });
    await step("max_fee_amount is enforced: a 1-shannon limit cannot pay the hub's fee and moves no money", async () => {
      const before = await page.evaluate(async () => (await window.proofdesk.state.node.status()).spendable.toString());
      let r;
      try {
        r = await routedPayment(100000000n, 1n);
      } catch (e) {
        r = { status: "Refused", failed_error: e.message };
      }
      assert.notEqual(r.status, "Success", "paid although the fee limit was below the hub's fee");
      await new Promise((ok) => setTimeout(ok, 2000));
      const after = await page.evaluate(async () => (await window.proofdesk.state.node.status()).spendable.toString());
      assert.equal(after, before);
      return `${r.status}: ${String(r.failed_error ?? "").slice(0, 160)}`;
    });
    await step("hub parse_invoice reply and the settle step on a researcher invoice", async () => {
      const { Hub } = await import("../../server/hub.mjs");
      const { Catalog } = await import("../../server/offers.mjs");
      const k = crypto.randomBytes(32).toString("hex");
      const h = crypto.createHash("sha256").update(Buffer.from(k, "hex")).digest("hex");
      const inv = await rpc(researcherRpc, "new_invoice", [{ amount: "0x5f5e100", currency: "Fibt", payment_preimage: "0x" + k, hash_algorithm: "sha256", expiry: "0xe10" }]);
      const raw = await rpc(cfg.hubRpc, "parse_invoice", [{ invoice: inv.invoice_address }]);
      const hubClient = new Hub(cfg.hubRpc);
      assert.equal(await hubClient.invoiceHash(inv.invoice_address), h, "hub parse_invoice hash != sha256(k)");
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-e2e-settle-"));
      try {
        const offersDir = path.join(tmpRoot, "offers");
        fs.mkdirSync(path.join(offersDir, "settle1"), { recursive: true });
        fs.writeFileSync(path.join(offersDir, "settle1", "invoice.txt"), inv.invoice_address);
        fs.writeFileSync(path.join(offersDir, "settle1", "receipt.bin"), "r");
        fs.writeFileSync(path.join(offersDir, "settle1", "meta.json"), JSON.stringify({ challenge_id: "none", payee: researcher.pubkey }));
        const cat = new Catalog({ challengesDir: path.join(tmpRoot, "challenges"), offersDir, consumedFile: path.join(tmpRoot, "consumed.json"), hub: hubClient, maintainerPubkey: "00" });
        assert.equal((await cat.settle("settle1", crypto.randomBytes(32).toString("hex"))).status, 403, "a wrong preimage settled");
        assert.equal((await cat.settle("settle1", k)).status, 200, "the right preimage did not settle");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
      return `reply keys: ${Object.keys(raw).join(",")}; invoice keys: ${Object.keys(raw.invoice).join(",")}; attrs ${JSON.stringify(raw.invoice.data.attrs)}`;
    });
    await step("route health on the live hub: carries a sale, refuses more than its largest channel as liquidity", async () => {
      const { channels } = await rpc(cfg.hubRpc, "list_channels", [{ pubkey: researcher.pubkey }]);
      const ready = channels.filter((c) => c.state.state_name === "ChannelReady");
      const maxOut = ready.reduce((m, c) => (BigInt(c.local_balance) > m ? BigInt(c.local_balance) : m), 0n);
      // the public answer is keyed by a served offer (no visitor-chosen amounts)
      const offerId = catalog.challengeIds().flatMap((cid) => catalog.offerIds(cid)).find((o) => !catalog.isConsumed(o));
      assert.ok(offerId, "no unpaid offer to ask about");
      const ok = await fetch(`${origin}/api/health?offer=${offerId}`).then((r) => r.json());
      assert.equal(ok.can_carry, true, JSON.stringify(ok));
      assert.equal((await fetch(`${origin}/api/health?payee=${researcher.pubkey}&amount=1`)).status, 400, "arbitrary amounts must be refused");
      // what the server relies on: the hub's dry run refuses an amount above its outbound
      const tooMuch = await rpc(cfg.hubRpc, "send_payment", [{ target_pubkey: researcher.pubkey, amount: "0x" + (maxOut + 100000000n).toString(16), keysend: true, dry_run: true }]).then(() => null, (e) => e.message);
      assert.match(tooMuch ?? "", /insufficient|outbound liquidity/i, `hub dry run above its outbound: ${tooMuch}`);
      return `${ready.length} hub->researcher channel(s), largest ${maxOut / 100000000n} CKB; offer ${offerId} can be carried; last self-payment check: ${JSON.stringify(ok.last_check)}`;
    });
    await step("a real fnn invoice passes the buyer's invoice checks, and altered terms fail", async () => {
      const k = crypto.randomBytes(32).toString("hex");
      const H = crypto.createHash("sha256").update(Buffer.from(k, "hex")).digest("hex");
      const inv = await rpc(researcherRpc, "new_invoice", [{ amount: "0x5f5e100", currency: "Fibt", payment_preimage: "0x" + k, hash_algorithm: "sha256", expiry: "0xe10" }]);
      const blake = await rpc(researcherRpc, "new_invoice", [{ amount: "0x5f5e100", currency: "Fibt", payment_preimage: "0x" + crypto.randomBytes(32).toString("hex"), expiry: "0xe10" }]);
      const r = await page.evaluate(
        async ([invoice, blakeInvoice, H, payee]) => {
          const { checkInvoice, invoiceFields } = await import("/js/checks.js");
          const node = window.proofdesk.state.node;
          const journal = { H, payee };
          const fields = invoiceFields(await node.parseInvoice(invoice));
          const bad = (rows) => rows.filter((x) => !x.ok).map((x) => x.id);
          return {
            fields: JSON.parse(JSON.stringify(fields, (_, v) => (typeof v === "bigint" ? v.toString() : v))),
            genuine: bad(checkInvoice(fields, journal, 100000000)),
            wrongPrice: bad(checkInvoice(fields, journal, 200000000)),
            wrongPayee: bad(checkInvoice(fields, { ...journal, payee: "02" + "00".repeat(32) }, 100000000)),
            wrongHash: bad(checkInvoice(fields, { ...journal, H: "00".repeat(32) }, 100000000)),
            blake: bad(checkInvoice(invoiceFields(await node.parseInvoice(blakeInvoice)), journal, 100000000)),
            later: bad(checkInvoice(fields, journal, 100000000, Date.now() + 2 * 3600 * 1000)),
          };
        },
        [inv.invoice_address, blake.invoice_address, H, researcher.pubkey],
      );
      assert.deepEqual(r.genuine, [], `genuine invoice failed: ${JSON.stringify(r)}`);
      assert.deepEqual(r.wrongPrice, ["amount"]);
      assert.deepEqual(r.wrongPayee, ["payee"]);
      assert.deepEqual(r.wrongHash, ["payment_hash"]);
      assert.ok(r.blake.includes("hash_algorithm"), `ckb_hash invoice not caught: ${r.blake}`);
      assert.deepEqual(r.later, ["expiry"]);
      return `parsed: algo=${JSON.stringify(r.fields.hashAlgorithm)} payee=${r.fields.payee.slice(0, 10)}… expiry=${r.fields.expirySecs}s`;
    });
    await step("the purchase gate refuses a second payment for one offer", async () => {
      const refused = await page.evaluate(() => {
        const { purchases } = window.proofdesk;
        const o = { offer_id: "e2e-gate-" + Date.now(), challenge_id: "e2e", payment_hash: "00".repeat(32), invoice: "x", route: "browser" };
        purchases.begin(localStorage, o);
        try {
          purchases.begin(localStorage, o);
          return false;
        } catch {
          return true;
        } finally {
          localStorage.removeItem("proofdesk.purchase." + o.offer_id);
        }
      });
      assert.ok(refused);
    });
    await step("reload restarts the same node without a second hand-off, and pays", async () => {
      const before = pool.count();
      const pk1 = await page.evaluate(() => window.proofdesk.state.node.info.pubkey);
      await page.reload();
      await page.waitForFunction(() => window.proofdesk?.state.node, null, { timeout: 60000 });
      await waitUsable();
      const pk2 = await page.evaluate(() => window.proofdesk.state.node.info.pubkey);
      assert.equal(pk2, pk1);
      assert.equal(pool.count(), before);
      const p = await routedPaymentOk(100000000n, maxFeeShannons(100000000n, hubPpm));
      return `same node ${pk1.slice(0, 10)}…, paid in ${p.ms} ms`;
    });
    await step("a second tab is refused its own copy of the node", async () => {
      const tab = await ctx.newPage();
      await tab.goto(app + "#/desk");
      await tab.waitForFunction(() => /another tab/.test(document.getElementById("node-status").textContent), null, { timeout: 20000 });
      await tab.close();
    });
  }

  const cfgPage = await page.evaluate(() => fetch("/api/config").then((r) => r.json()));
  const challengeIds = catalog.challengeIds().filter((id) => catalog.summary(id).offers_open > 0);
  if (mode === "payments") {
    console.log("SKIP full purchase: payments only requested");
  } else if (!cfgPage.wasmEntry || challengeIds.length === 0) {
    console.log(`SKIP full purchase: ${!cfgPage.wasmEntry ? "verify-wasm/pkg is not built" : "no challenge has an unpaid offer"}`);
    results.push({ name: "full purchase", ok: null, detail: "skipped" });
  } else {
    const id = challengeIds[0];
    const balance = () => page.evaluate(async () => (await window.proofdesk.state.node.status()).spendable.toString());
    const before = BigInt(await balance());
    await step(`challenges screen lists ${id}`, async () => {
      await page.goto(app + "#/");
      await page.getByRole("link", { name: "Review the sealed report" }).first().waitFor();
    });
    for (const variant of ["altered-invoice", "altered-proof"]) {
      await step(`${variant}: rejected, pay stays off, no money moves`, async () => {
        await page.goto(`${app}#/c/${id}/${variant}`);
        await page.getByText("Rejected. A check failed").waitFor({ timeout: 60000 });
        assert.equal(await page.locator("button.primary").count(), 0, "an altered offer has no pay button");
        assert.equal(BigInt(await balance()), before);
      });
    }
    let offerId;
    await step("genuine offer: every check passes and Pay & open is enabled", async () => {
      await page.goto(`${app}#/c/${id}`);
      const btn = page.getByRole("button", { name: /^Pay .* & open$/ });
      await btn.waitFor({ timeout: 60000 });
      await page.waitForFunction(() => !document.querySelector("button.primary")?.disabled, null, { timeout: 180000 });
      const failed = await page.locator(".checks li.fail").count();
      assert.equal(failed, 0);
      assert.equal(await page.locator(".report-text").count(), 0, "no report content before payment");
      offerId = await page.evaluate(() => document.querySelector(".doc-head").textContent.split("offer ")[1]);
      return `offer ${offerId}`;
    });
    await step("pay once; the report opens; old revision fails on replay", async () => {
      await page.getByRole("button", { name: /^Pay .* & open$/ }).click();
      await page.getByRole("heading", { name: "Report opened" }).waitFor({ timeout: 240000 });
      nodeStarted = true;
      await page.getByText("Failure reproduced").waitFor();
    });
    await step("fixed revision passes on replay", async () => {
      await page.getByRole("button", { name: "Replay on the fixed revision" }).click();
      await page.getByText("Rule holds").waitFor();
    });
    await step("download the regression test", async () => {
      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /Download the input/ }).click()]);
      const file = path.join(downloads, dl.suggestedFilename());
      await dl.saveAs(file);
      return `${dl.suggestedFilename()} ${fs.statSync(file).size} bytes`;
    });
    await step("a random key cannot open the report", async () => {
      await page.getByRole("button", { name: "Try to open with a random key" }).click();
      await page.getByText("Refused").first().waitFor();
    });
    await step("reload shows the opened report and never pays twice", async () => {
      const mid = BigInt(await balance());
      await page.reload();
      await page.waitForFunction(() => window.proofdesk?.state.node, null, { timeout: 60000 });
      await page.getByRole("heading", { name: "Report opened" }).waitFor({ timeout: 60000 });
      await waitUsable();
      const after = BigInt(await balance());
      assert.equal(after, mid, "balance moved after reload");
      const rec = await page.evaluate((o) => window.proofdesk.purchases.get(localStorage, o), offerId);
      assert.equal(rec.state, "settled");
      return `paid ${BigInt(rec.buyer_channel?.balance ?? before) - mid} shannons including fee`;
    });
    await step("write the recorded run from this real purchase (switched on only by PROOFDESK_RECORDED_RUN)", async () => {
      const { buildRecording, validateRecording } = await import("../../server/recording.mjs");
      const rec = await page.evaluate((o) => window.proofdesk.purchases.get(localStorage, o), offerId);
      const offer = catalog.readOffer(offerId);
      const challengeBytes = catalog.challengeBytes(id);
      const challenge = JSON.parse(challengeBytes.toString("utf8"));
      const live = await page.evaluate(
        async ([offer, imageId, k, cid]) => {
          const v = await import("/js/verifier.js");
          const u = await import("/js/util.js");
          const { state } = window.proofdesk;
          const vr = v.verifyReceipt(u.fromBase64(offer.receipt_b64), imageId);
          const opened = v.openReport(vr.journalJson, k, state.maintainer.privkey);
          const channels = (await state.node.fiber.listChannels({})).channels;
          return {
            old: v.replay(cid, opened.x, "old"),
            fixed: v.replay(cid, opened.x, "fixed"),
            reportSha256: await u.sha256Hex(opened.x),
            buyer: state.node.info.pubkey,
            channel: channels[0]?.channel_id ?? null,
          };
        },
        [offer, challenge.image_id, rec.preimage, id],
      );
      const hubInfo = await rpc(cfg.hubRpc, "node_info");
      const recording = validateRecording(
        buildRecording({
          challengeId: id,
          challengeBytes,
          challengeSignature: catalog.signatureHex(id),
          offer,
          maintainerPubkey: challenge.maintainer_pubkey,
          payment: {
            payment_hash: rec.payment_hash,
            preimage: rec.preimage,
            amount: String(challenge.price_shannons),
            fee: rec.fiber?.fee ?? (BigInt(rec.buyer_channel?.balance ?? before) - BigInt(await balance()) - BigInt(String(challenge.price_shannons))).toString(),
            settle_ms: Date.parse(rec.updated_at) - Date.parse(rec.created_at),
            buyer_node: live.buyer,
            hub: hubInfo.pubkey,
            researcher: offer.meta.payee,
            buyer_channel_id: live.channel,
          },
          replay: { old: live.old, fixed: live.fixed },
          reportSha256: live.reportSha256,
        }),
      );
      const out = process.env.PROOFDESK_RECORDING_OUT ?? path.join(cfg.poolDir, "recorded-run.json");
      fs.writeFileSync(out, JSON.stringify(recording, null, 1));
      return `written to ${out}; serve it with PROOFDESK_RECORDED_RUN=${out}`;
    });
  }
  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(" | ")}`);
} finally {
  // Give the channel back: stop the node, export its state into the pool, delete the profile.
  nodeStarted ||= await page.evaluate(() => localStorage.getItem("proofdesk.keys") != null).catch(() => false);
  let returned = !nodeStarted;
  try {
    if (nodeStarted) {
      await page.goto(app + "#/desk");
      await page.waitForFunction(() => window.proofdesk?.state.node, null, { timeout: 60000 });
      const dump = await page.evaluate(async () => {
        const node = window.proofdesk.state.node;
        const pubkey = node.info.pubkey;
        const channels = (await node.fiber.listChannels({})).channels.map((c) => c.channel_id);
        await node.stop();
        const { exportState } = await import("/js/state-transfer.js");
        return { ...(await exportState()), meta: { node_pubkey: pubkey, channel_ids: channels } };
      });
      if (!dump.keys) throw new Error("no node keys in the export");
      await ctx.close();
      const { meta, ...state } = dump;
      pool.add({ recycled_from: "e2e", ...meta, created_at: new Date().toISOString() }, state);
      returned = true;
      console.log(`channel returned to the pool; pool ready: ${pool.count()}`);
    }
  } catch (e) {
    console.log(`could not return the channel to the pool: ${e.message}; profile kept at ${profile}`);
  }
  await ctx.close().catch(() => {});
  if (returned) fs.rmSync(profile, { recursive: true, force: true });
  fs.rmSync(downloads, { recursive: true, force: true });
  server.closeAllConnections();
  server.close();
  const failed = results.filter((r) => r.ok === false).length;
  console.log(`\n${results.filter((r) => r.ok).length} passed, ${failed} failed, ${results.filter((r) => r.ok === null).length} skipped`);
  if (failed) process.exitCode = 1;
}
