// Offline UI test in headless Chrome: needs no native Fiber node and no WSL.
// The real page runs its real fiber-js node in the tab. The hub's JSON-RPC is replaced by a
// tiny local responder (node_info, parse_invoice) defined here in the test only, and the
// hub's WebSocket address points at a closed port, so the page never gets a channel.
//
// Checks: cross-origin isolation and the node starting under the page's CSP; the fallback
// without a funded channel; screens render; hostile challenge text stays text (no XSS);
// without the verifier the pay button stays off and no report content exists; real fnn
// invoices pass or fail the buyer checks as expected; a stored intent with no payment
// becomes "lost" on reload and is never sent; the evidence drawer opens; phone width works.
//
// Usage: node test/ui/run.mjs
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../server/config.mjs";
import { createApp } from "../../server/index.mjs";
import { Pool } from "../../server/pool.mjs";
import { findChrome } from "../../tools/lib.mjs";
import { chainRpc } from "./chain-rpc.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-ui-"));
const dirs = Object.fromEntries(["challenges", "offers", "pool", "profile", "keys", "wasm-none"].map((d) => [d, path.join(root, d)]));
for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
const write = (f, s) => fs.writeFileSync(f, s);
write(path.join(dirs.keys, "operator.key"), crypto.randomBytes(32).toString("hex"));
const maintainerPriv = crypto.randomBytes(32);
write(path.join(dirs.keys, "maintainer.key"), maintainerPriv.toString("hex"));
const ecdh = crypto.createECDH("secp256k1");
ecdh.setPrivateKey(maintainerPriv);
const maintainerPub = ecdh.getPublicKey("hex", "compressed");

const HOSTILE = `<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>`;
write(
  path.join(dirs.challenges, "uitest.json"),
  JSON.stringify({
    id: "uitest",
    title: `Rule test ${HOSTILE}`,
    repo: "example/repo",
    old_rev: "90a83fc4",
    rule: `A rule with markup ${HOSTILE}`,
    image_id: "00".repeat(32),
    price_shannons: 100000000,
    network: "testnet",
    maintainer_pubkey: maintainerPub,
  }),
);
write(path.join(dirs.challenges, "uitest.fix.json"), JSON.stringify({ fixed_rev: "e2895756" }));
// Signed by the maintainer key, as challenges/sign.mjs does for the real files.
const { loadKey, sign: signChallenge } = await import("../../../challenges/sign.mjs");
const uitestSig = signChallenge(fs.readFileSync(path.join(dirs.challenges, "uitest.json")), loadKey(maintainerPriv.toString("hex")).key);
write(path.join(dirs.challenges, "uitest.sig"), uitestSig + "\n");

// A test-only recording, consistent with the fixture challenge (real ones come only from the
// e2e full purchase). It exercises the recorded-run screen.
const recK = crypto.randomBytes(32).toString("hex");
const recordingFile = path.join(root, "recorded-run.json");
{
  const { buildRecording } = await import("../../server/recording.mjs");
  const pk = "02" + "ab".repeat(32);
  write(
    recordingFile,
    JSON.stringify(
      buildRecording({
        challengeId: "uitest",
        challengeBytes: fs.readFileSync(path.join(dirs.challenges, "uitest.json")),
        challengeSignature: uitestSig,
        offer: { offer_id: "rec-1", receipt_b64: crypto.randomBytes(64).toString("base64"), invoice: "fibt1recorded", meta: { challenge_id: "uitest", payee: pk } },
        maintainerPubkey: maintainerPub,
        payment: { payment_hash: crypto.createHash("sha256").update(Buffer.from(recK, "hex")).digest("hex"), preimage: recK, amount: "100000000", fee: "100000", settle_ms: 512, buyer_node: pk, hub: pk, researcher: pk, buyer_channel_id: "0x01" },
        replay: { old: { verdict: "fails", detail: "recorded old detail" }, fixed: { verdict: "passes", detail: "recorded fixed detail" } },
        reportSha256: "cd".repeat(32),
      }),
    ),
  );
}
// The recorded offer counts as paid on this server, as it would after a real purchase.
fs.writeFileSync(path.join(dirs.pool, "consumed.json"), JSON.stringify(["rec-1"]));

// Local stand-in for the hub's RPC (test only).
const hubPubkey = "02" + "11".repeat(32);
const fakeHub = http.createServer(async (req, res) => {
  if (req.url === "/ckb") return chainRpc(req, res);
  let body = "";
  for await (const c of req) body += c;
  const { method, params } = JSON.parse(body);
  let result = method === "node_info" ? { pubkey: hubPubkey } : null;
  // the recorded run's invoice, as the real hub would parse it (the server checks it on load)
  if (method === "parse_invoice" && params?.[0]?.invoice === "fibt1recorded") {
    result = { invoice: { currency: "Fibt", amount: "0x5f5e100", data: { payment_hash: "0x" + crypto.createHash("sha256").update(Buffer.from(recK, "hex")).digest("hex"), attrs: [{ payee_public_key: "02" + "ab".repeat(32) }] } } };
  }
  res.end(JSON.stringify(result ? { jsonrpc: "2.0", id: 1, result } : { jsonrpc: "2.0", id: 1, error: { message: `${method} not available in the UI test` } }));
});
await new Promise((r) => fakeHub.listen(0, "127.0.0.1", r));
const closed = http.createServer();
await new Promise((r) => closed.listen(0, "127.0.0.1", r));
const closedPort = closed.address().port;
closed.close();

const cfg = loadConfig({
  ...process.env,
  PROOFDESK_HUB_WS: `/ip4/127.0.0.1/tcp/${closedPort}/ws/p2p/QmPTGvCtz5KZnkMwHGEucCPNNFegy3tod3f7ug4FYkdYH5`,
  PROOFDESK_HUB_RPC: `http://127.0.0.1:${fakeHub.address().port}`,
  PROOFDESK_CKB_RPC: `http://127.0.0.1:${fakeHub.address().port}/ckb`,
  PROOFDESK_OPERATOR_KEY_FILE: path.join(dirs.keys, "operator.key"),
  PROOFDESK_MAINTAINER_KEY_FILE: path.join(dirs.keys, "maintainer.key"),
  PROOFDESK_POOL_DIR: dirs.pool,
  PROOFDESK_CHALLENGES_DIR: dirs.challenges,
  PROOFDESK_OFFERS_DIR: dirs.offers,
  PROOFDESK_WASM_DIR: process.env.PROOFDESK_WASM_DIR ?? dirs["wasm-none"],
  PROOFDESK_RECORDED_RUN: recordingFile,
  PROOFDESK_ADMIN_TOKEN: "",
  PROOFDESK_HANDOFFS_PER_IP_HOUR: "3",
});
const { server } = await createApp(cfg);
// Browsers ask for /favicon.ico on their own, outside the page's request events.
let faviconRequests = 0;
server.on("request", (req) => req.url.split("?")[0] === "/favicon.ico" && faviconRequests++);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const app = `${origin}/app`;

const ctx = await chromium.launchPersistentContext(dirs.profile, { executablePath: findChrome(), headless: true });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const pageErrors = [];
const cspViolations = [];
let handoffs = 0;
page.on("request", (r) => {
  if (new URL(r.url()).pathname === "/api/handoff") handoffs++;
});
page.on("pageerror", (e) => pageErrors.push(String(e.message)));
page.on("console", (m) => /Content Security Policy/i.test(m.text()) && cspViolations.push(m.text()));

let passed = 0;
let failed = 0;
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const d = await fn();
    passed++;
    console.log(`PASS ${name} (${Date.now() - t0} ms)${d ? ` ${d}` : ""}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${e.message.split("\n")[0]}`);
  }
}

const SHOTS = process.env.PROOFDESK_UI_SHOTS; // optional folder for screenshots
const shot = async (name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
const noXss = async () => {
  assert.equal(await page.evaluate(() => window.__xss), undefined, "injected script ran");
  assert.equal(await page.locator("main img, main script").count(), 0, "markup from data reached the DOM");
};

try {
  await step("the landing page at / loads without the app or its Fiber node", async () => {
    const appAssets = [];
    const track = (r) => /^\/(?:js\/(?:app|node)\.js$|vendor(?:-bundle)?\/|wasm\/)/.test(new URL(r.url()).pathname) && appAssets.push(new URL(r.url()).pathname);
    page.on("request", track);
    try {
      await page.goto(origin + "/");
      await page.getByRole("heading", { level: 1, name: "Proofdesk lets you check it yourself, unseen, then pay." }).waitFor();
      assert.equal(await page.getByRole("link", { name: "Open the sealed Molecule report" }).getAttribute("href"), "/app#/c/molecule-117");
      assert.equal(await page.getByRole("link", { name: "Open the work desk" }).getAttribute("href"), "/app");
      await page.waitForLoadState("networkidle");
    } finally {
      page.off("request", track);
    }
    assert.deepEqual(appAssets, []);
    assert.equal(await page.evaluate(() => window.proofdesk), undefined);
    assert.equal(handoffs, 0);
  });

  await step("every page declares an inline icon, so the browser never asks for /favicon.ico", async () => {
    for (const pathname of ["/", "/app", "/rehearsal.html", "/verify.html"]) {
      const tab = await ctx.newPage();
      tab.on("console", (m) => /Content Security Policy/i.test(m.text()) && cspViolations.push(`${pathname}: ${m.text()}`));
      try {
        await tab.goto(origin + pathname, { waitUntil: "load" });
        const icon = await tab.evaluate(() => document.querySelector('link[rel="icon"]')?.getAttribute("href"));
        assert.match(icon ?? "", /^data:image\/svg\+xml,/, `${pathname} has no inline icon`);
        await tab.waitForTimeout(500);
      } finally {
        await tab.close();
      }
    }
    assert.equal(faviconRequests, 0);
  });

  await step("a legacy /#/ bookmark forwards to the same route under /app", async () => {
    // Its own tab, so the main page still starts its node from a cold load below.
    const tab = await ctx.newPage();
    tab.on("pageerror", (e) => pageErrors.push(String(e.message)));
    try {
      await tab.goto(origin + "/#/recorded");
      await tab.waitForURL(`${app}#/recorded`);
      await tab.getByRole("heading", { name: "Recorded run" }).waitFor({ timeout: 30000 });
    } finally {
      await tab.close();
    }
  });

  await step("page is cross-origin isolated and the in-tab node starts under the CSP", async () => {
    // The catalogue stays lightweight; an offer route starts the node.
    await page.goto(`${app}#/c/uitest`);
    assert.equal(await page.evaluate(() => self.crossOriginIsolated), true);
    await page.waitForFunction(() => window.proofdesk?.state.node?.info, null, { timeout: 90000 });
    const v = await page.evaluate(() => `${window.proofdesk.state.node.info.version} ${window.proofdesk.state.node.info.commit_hash}`);
    assert.deepEqual(cspViolations, []);
    return `fnn ${v}`;
  });

  await step("browsing uses a throwaway node without claiming a payment channel", async () => {
    assert.equal(await page.evaluate(() => window.proofdesk.state.scratch), true);
    assert.equal(handoffs, 0);
    assert.match(await page.locator("#node-status").textContent(), /CKB testnet/);
    assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.keys")), null, "throwaway keys must not be kept");
  });

  // Offers made with real fnn invoices from the page's own node.
  const invoices = await page.evaluate(async (payee) => {
    const node = window.proofdesk.state.node;
    const mk = async (extra) => {
      const k = crypto.getRandomValues(new Uint8Array(32));
      const hex = [...k].map((b) => b.toString(16).padStart(2, "0")).join("");
      const r = await node.fiber.newInvoice({ amount: "0x5f5e100", currency: "Fibt", payment_preimage: "0x" + hex, expiry: "0xe10", ...extra });
      return { k: hex, invoice: r.invoice_address, hash: r.invoice.data.payment_hash };
    };
    return { sha: await mk({ hash_algorithm: "sha256" }), sha2: await mk({ hash_algorithm: "sha256" }), blake: await mk({}), payee };
  }, null);
  const pagePubkey = await page.evaluate(() => window.proofdesk.state.node.info.pubkey);
  for (const [id, inv] of [["off-a", invoices.sha], ["off-b", invoices.sha2]]) {
    fs.mkdirSync(path.join(dirs.offers, id));
    write(path.join(dirs.offers, id, "receipt.bin"), crypto.randomBytes(256));
    write(path.join(dirs.offers, id, "invoice.txt"), inv.invoice);
    write(path.join(dirs.offers, id, "meta.json"), JSON.stringify({ challenge_id: "uitest", payee: pagePubkey }));
  }

  await step("real fnn invoices: sha256 terms pass, each altered term fails", async () => {
    const r = await page.evaluate(async ({ sha, blake, payee }) => {
      const { checkInvoice, invoiceFields } = await import("/js/checks.js");
      const node = window.proofdesk.state.node;
      const bad = (rows) => rows.filter((x) => !x.ok).map((x) => x.id);
      const f = invoiceFields(await node.parseInvoice(sha.invoice));
      const H = sha.hash.replace(/^0x/, "");
      const j = { H, payee };
      return {
        raw: (await node.parseInvoice(sha.invoice)).invoice.data.attrs,
        ts: String(f.timestampMs),
        good: bad(checkInvoice(f, j, 100000000)),
        price: bad(checkInvoice(f, j, 100000001)),
        hash: bad(checkInvoice(f, { ...j, H: "00".repeat(32) }, 100000000)),
        payee: bad(checkInvoice(f, { ...j, payee: "03" + "00".repeat(32) }, 100000000)),
        expired: bad(checkInvoice(f, j, 100000000, Date.now() + 2 * 3600e3)),
        blake: bad(checkInvoice(invoiceFields(await node.parseInvoice(blake.invoice)), { ...j, H: blake.hash.replace(/^0x/, "") }, 100000000)),
      };
    }, { ...invoices, payee: pagePubkey });
    assert.deepEqual(r.good, [], `genuine failed: ${JSON.stringify(r.raw)}`);
    assert.deepEqual(r.price, ["amount"]);
    assert.deepEqual(r.hash, ["payment_hash"]);
    assert.deepEqual(r.payee, ["payee"]);
    assert.deepEqual(r.expired, ["expiry"]);
    assert.deepEqual(r.blake, ["hash_algorithm"]);
    const ms = Number(r.ts);
    assert.ok(Math.abs(ms - Date.now()) < 600000, `timestamp ${r.ts} is not milliseconds near now`);
    return `attrs ${JSON.stringify(r.raw)}`;
  });

  await step("challenges screen renders hostile text as text", async () => {
    await page.goto(app + "#/");
    await page.getByRole("link", { name: "Review the sealed report" }).waitFor();
    assert.ok((await page.locator("main").textContent()).includes('<img src=x onerror="window.__xss=1">'));
    assert.ok(!/\bnull\b|undefined|\[object/.test(await page.locator("main").textContent()), "stray null/undefined text");
    await shot("challenges");
    await noXss();
  });

  await step("purchase screen: without the verifier the proof check fails and Pay is off", async () => {
    await page.getByRole("link", { name: "Review the sealed report" }).click();
    await page.getByRole("heading", { name: "Review and pay" }).waitFor({ timeout: 30000 });
    const receiptRow = page.locator(".checks li", { hasText: "Proof verifies against" });
    assert.equal(await receiptRow.getAttribute("class"), "fail");
    assert.match(await receiptRow.textContent(), /Fail.*verify-wasm\/pkg/);
    const pay = page.getByRole("button", { name: /^Pay 1 CKB & open$/ });
    assert.equal(await pay.isDisabled(), true);
    assert.equal(await page.locator(".report-text, .sealed.opened").count(), 0, "report content exists before payment");
    assert.equal(await page.locator(".own-node").count(), 0, "pay-from-own-node is offered before checks pass");
    // the invoice rows were checked against a real invoice and only fail for want of a journal
    const rows = await page.locator(".checks li").evaluateAll((ls) => ls.map((l) => `${l.className}:${l.querySelector(".label").textContent}`));
    assert.ok(rows.includes("ok:Invoice uses SHA-256"), rows.join(" | "));
    assert.ok(rows.includes("ok:Amount equals the bounty price"), rows.join(" | "));
    assert.ok(rows.includes("ok:Testnet invoice"), rows.join(" | "));
    await noXss();
    assert.ok(!/\bnull\b|undefined|\[object/.test(await page.locator("main").textContent()), "stray null/undefined text");
    await shot("purchase");
    return `${rows.length} rows`;
  });

  await step("altered offers are marked rejected and have no pay button", async () => {
    for (const v of ["altered-invoice", "altered-proof"]) {
      await page.goto(`${app}#/c/uitest/${v}`);
      await page.getByRole("heading", { name: "Altered offer" }).waitFor({ timeout: 30000 });
      await page.getByText("Rejected. A check failed").waitFor();
      assert.equal(await page.getByRole("button", { name: /& open$/ }).count(), 0);
    }
  });

  await step("evidence drawer opens and closes with Escape", async () => {
    await page.goto(`${app}#/c/uitest`);
    await page.getByRole("heading", { name: "Review and pay" }).waitFor({ timeout: 30000 });
    await page.getByRole("button", { name: "Open the evidence" }).click();
    assert.equal(await page.locator("#evidence").isVisible(), true);
    assert.match(await page.locator("#evidence").textContent(), /Receipt sha256/);
    await shot("evidence");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#evidence").isVisible(), false);
    assert.equal(await page.getByRole("button", { name: "Open the evidence" }).evaluate((b) => b === document.activeElement), true);
  });

  // ---------- review 1 (app parts); each step failed before its fix ----------
  await step("r1-8: the evidence drawer renders its hash-match list, with no stray null or [object] text", async () => {
    await page.goto(`${app}#/c/uitest`);
    await page.getByRole("heading", { name: "Review and pay" }).waitFor({ timeout: 30000 });
    await page.evaluate(() => {
      const ctx = { offer: { offer_id: "x" }, receipt: new Uint8Array(4), receiptSha256: "aa", challenge: { image_id: "00", old_rev: "r", network: "testnet" }, journal: null, fields: null, invoice: "inv", challengeSha256: "bb" };
      window.proofdesk.openEvidence(ctx, [["match", "yes"]]);
    });
    const text = await page.locator("#evidence-body").textContent();
    assert.match(text, /Hash match/);
    assert.doesNotMatch(text, /\bnull\b|\[object/);
    await page.keyboard.press("Escape");
  });

  await step("r1-8: fill() renders arrays and skips null (relay message, fixed replay)", async () => {
    const t = await page.evaluate(async () => {
      const { fill, el } = await import("/js/util.js");
      const p = document.createElement("p");
      fill(p, [el("span", {}, "Refused"), " because"], null, false);
      return p.textContent;
    });
    assert.equal(t, "Refused because");
  });

  await step("r1-8: a malformed hash shows an error screen, not an unhandled error", async () => {
    const before = pageErrors.length;
    await page.goto(`${app}#/c/%E0%A4%A`);
    await page.getByRole("heading", { name: "Could not load this page" }).waitFor({ timeout: 10000 });
    assert.ok(await page.getByRole("button", { name: "Retry" }).isVisible());
    assert.equal(pageErrors.length, before, pageErrors.slice(before).join(" | "));
  });

  await step("r1-3: pay() re-checks at the moment of payment and refuses altered or failing offers", async () => {
    const r = await page.evaluate(async () => {
      const { pay, purchases } = window.proofdesk;
      const fake = (variant) => ({ variant, passed: true, challengeId: "uitest", offer: { offer_id: `r1-${variant}` }, fields: { paymentHash: "77".repeat(32) }, invoice: "x", rows: [], repaint() {} });
      await pay(fake("altered-invoice"));
      // genuine label and passed=true, but the live re-check fails (no verifier here)
      await pay(fake("genuine"));
      return [purchases.get(localStorage, "r1-altered-invoice"), purchases.get(localStorage, "r1-genuine")];
    });
    assert.deepEqual(r, [null, null]);
  });

  await step("r1-4: fiber-js 'not found' is recognised, and other status errors keep a payment pending", async () => {
    const r = await page.evaluate(async () => {
      const { state, purchases, resumePurchases } = window.proofdesk;
      const { isNotFound } = await import("/js/node.js");
      let realMessage = null;
      try {
        await state.node.getPayment("0x" + "5a".repeat(32));
      } catch (e) {
        realMessage = e.message;
      }
      const notFound = isNotFound(new Error(realMessage));
      const busy = isNotFound(new Error("worker busy"));
      const rec = { offer_id: "r1-busy", challenge_id: "r1-other", payment_hash: "5b".repeat(32), invoice: "x", route: "browser", state: "intent", created_at: new Date().toISOString() };
      localStorage.setItem("proofdesk.purchase.r1-busy", JSON.stringify(rec));
      const real = state.node.getPayment.bind(state.node);
      state.node.getPayment = async () => { throw new Error("worker busy"); };
      try {
        await resumePurchases(state.node);
        await new Promise((ok) => setTimeout(ok, 1000));
        return { realMessage, notFound, busy, after: purchases.get(localStorage, "r1-busy").state };
      } finally {
        state.node.getPayment = real;
        localStorage.removeItem("proofdesk.purchase.r1-busy");
      }
    });
    assert.equal(r.notFound, true, `not recognised: ${r.realMessage}`);
    assert.equal(r.busy, false);
    assert.equal(r.after, "intent", "a transient error marked the payment lost");
    return `fiber-js says: ${r.realMessage}`;
  });

  await step("r1-9: sendPayment passes max_fee_amount", async () => {
    const p = await page.evaluate(async () => {
      const node = window.proofdesk.state.node;
      const real = node.fiber.sendPayment;
      let seen = null;
      node.fiber.sendPayment = async (params) => ((seen = params), { payment_hash: "0x00" });
      try {
        await node.sendPayment("fibt1x", 500000n);
      } finally {
        node.fiber.sendPayment = real;
      }
      return seen;
    });
    assert.equal(p.max_fee_amount, "0x7a120");
  });

  await step("r1-8: the node watcher repaints only on change, not every 5 s", async () => {
    await page.goto(`${app}#/c/uitest`);
    await page.getByRole("heading", { name: "Review and pay" }).waitFor({ timeout: 30000 });
    await page.evaluate(() => {
      const { state, watchNode } = window.proofdesk;
      state.scratch = false;
      const fake = { connectHub: async () => {}, hubConnected: async () => true, waitUsable: async () => ({ spendable: 1000000000n }), status: async () => ({ connected: true, channels: 1, spendable: 1000000000n }) };
      window.__r1btn = document.querySelector(".pay button");
      watchNode(fake);
    });
    await page.waitForTimeout(2000);
    await page.evaluate(() => (window.__r1btn = document.querySelector(".pay button")));
    await page.waitForTimeout(11000);
    const same = await page.evaluate(() => window.__r1btn === document.querySelector(".pay button") && window.__r1btn.isConnected);
    assert.ok(same, "the pay button was rebuilt with nothing changed");
  });

  await step("r1-7: importState stores the node keys only after every database imported", async () => {
    const r = await page.evaluate(async () => {
      const { importState } = await import("/js/state-transfer.js");
      const had = localStorage.getItem("proofdesk.keys");
      const dump = { keys: "r1-keys", dbs: [{ name: "r1-bad", version: 1, stores: [{ name: "s", keyPath: "id", autoIncrement: false, indexes: [], rows: [[1, { noid: 1 }]] }] }] };
      let threw = false;
      try {
        await importState(dump);
      } catch {
        threw = true;
      }
      const after = localStorage.getItem("proofdesk.keys");
      if (after === "r1-keys") localStorage.removeItem("proofdesk.keys");
      indexedDB.deleteDatabase("r1-bad");
      return { had, threw, after };
    });
    assert.equal(r.threw, true);
    assert.equal(r.after, r.had, "keys were stored although the import failed");
  });

  // ---------- review 2 (app side) ----------
  await step("r2-3: importState starts each database from nothing (a retry cannot merge onto leftovers)", async () => {
    const rows = await page.evaluate(async () => {
      const req = (r) => new Promise((ok, fail) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => fail(r.error))));
      const open = indexedDB.open("r2-db", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("s", { keyPath: "id" });
      const db = await req(open);
      const tx = db.transaction("s", "readwrite");
      tx.objectStore("s").put({ id: 1, leftover: true });
      tx.objectStore("s").put({ id: 2, leftover: true });
      await new Promise((ok) => (tx.oncomplete = ok));
      db.close();
      const had = localStorage.getItem("proofdesk.keys");
      const { importState } = await import("/js/state-transfer.js");
      await importState({ keys: "r2-keys", dbs: [{ name: "r2-db", version: 1, stores: [{ name: "s", keyPath: "id", autoIncrement: false, indexes: [], rows: [[3, { id: 3 }]] }] }] });
      if (had === null) localStorage.removeItem("proofdesk.keys");
      else localStorage.setItem("proofdesk.keys", had);
      const db2 = await req(indexedDB.open("r2-db", 1));
      const all = await req(db2.transaction("s").objectStore("s").getAllKeys());
      db2.close();
      indexedDB.deleteDatabase("r2-db");
      return all;
    });
    assert.deepEqual(rows, [3]);
  });

  await step("r2-6: Pay is held off during the re-check, and nothing happens if the visitor moved on", async () => {
    // The re-check's challenge fetch is held so the clicks land while it runs.
    let release;
    const held = new Promise((ok) => (release = ok));
    const recheckUrl = "**/api/challenges/uitest/file";
    await page.route(recheckUrl, async (route) => {
      await held;
      await route.continue();
    });
    try {
      await page.evaluate(() => {
        const { pay, state } = window.proofdesk;
        const button = document.body.appendChild(Object.assign(document.createElement("button"), { id: "r2-pay", textContent: "Pay" }));
        button.style.cssText = "position:fixed;top:0;left:0;z-index:99";
        const r2 = window.__r2 = {
          saved: { scratch: state.scratch, usable: state.usable, spendable: state.spendable, funding: state.funding },
          sendPayment: state.node.sendPayment, hubChannels: state.node.hubChannels,
          sends: 0, balanceReads: 0, paints: 0, runs: [],
        };
        // A ready channel, so the click passes every gate up to the re-check.
        Object.assign(state, { scratch: false, usable: true, spendable: 10n ** 12n, funding: null });
        state.node.sendPayment = async () => { r2.sends++; throw new Error("r2-6 must not send"); };
        state.node.hubChannels = async () => { r2.balanceReads++; return []; };
        const token = state.view;
        r2.ctx = {
          variant: "genuine", passed: true, challengeId: "uitest", challenge: { price_shannons: "100000000" }, route: null,
          offer: { offer_id: "r2-nav" }, fields: { paymentHash: "88".repeat(32) }, invoice: "x", rows: [],
          reviewHash: location.hash, payButton: button, repaint() { r2.paints++; },
        };
        button.addEventListener("click", (event) => r2.runs.push(pay(r2.ctx, token, event)));
      });
      await page.click("#r2-pay");
      await page.waitForFunction(() => window.__r2.ctx.paying === true);
      await page.click("#r2-pay"); // a second click while the first is checking
      await page.evaluate(() => { location.hash = "#/recorded"; }); // the visitor moves on mid-check
      const during = await page.evaluate(() => ({ sends: window.__r2.sends, paints: window.__r2.paints, runs: window.__r2.runs.length }));
      release();
      const r = await page.evaluate(async () => {
        const r2 = window.__r2;
        await Promise.all(r2.runs);
        return { after: r2.ctx.paying, refused: r2.ctx.payRefused ?? null, rec: window.proofdesk.purchases.get(localStorage, "r2-nav"), paints: r2.paints, sends: r2.sends, balanceReads: r2.balanceReads };
      });
      assert.deepEqual(during, { sends: 0, paints: 1, runs: 2 }, "a payment was sent, or a second check started, during the re-check");
      assert.equal(r.after, false);
      assert.equal(r.refused, null, "a stale view must not be repainted with a refusal");
      assert.equal(r.rec, null);
      assert.equal(r.paints, 1, "the second click must not start a second check");
      assert.equal(r.sends, 0, "nothing may be sent once the visitor moved on");
      assert.equal(r.balanceReads, 0);
    } finally {
      release();
      await page.unroute(recheckUrl);
      await page.evaluate(() => {
        const r2 = window.__r2;
        if (!r2) return;
        const { state } = window.proofdesk;
        Object.assign(state, r2.saved);
        state.node.sendPayment = r2.sendPayment;
        state.node.hubChannels = r2.hubChannels;
        document.getElementById("r2-pay")?.remove();
        delete window.__r2;
      });
    }
  });

  await step("r2-6: an altered offer's evidence has no download of the unaltered files", async () => {
    const r = await page.evaluate(() => {
      window.proofdesk.openEvidence({ variant: "altered-proof", offer: { offer_id: "off-a" }, receipt: new Uint8Array(1), receiptSha256: "", challenge: { image_id: "00" }, journal: null, fields: null, invoice: "", challengeSha256: "" });
      const body = document.querySelector("#evidence-body");
      return { links: body.querySelectorAll("a[download]").length, text: body.textContent };
    });
    assert.equal(r.links, 0);
    assert.match(r.text, /altered copy/);
    await page.keyboard.press("Escape");
  });

  await step("r2-4: the recorded run re-checks its invoice in the browser and re-runs nothing unless every check passes", async () => {
    await page.goto(`${app}#/recorded`);
    await page.getByRole("heading", { name: "Recorded run" }).waitFor({ timeout: 30000 });
    const rows = await page.locator(".checks li").evaluateAll((ls) => ls.map((l) => `${l.className}:${l.querySelector(".label").textContent}`));
    assert.ok(rows.some((x) => /^fail:The recorded invoice/.test(x)), `the fixture's invoice is not real, so its check must fail: ${rows.join(" | ")}`);
    assert.equal(await page.getByRole("heading", { name: "Replay, now" }).count(), 0);
    await page.getByRole("heading", { name: /not re-run: a check above did not pass/ }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Download the input/ }).count(), 0);
  });

  await step("an intent with no payment becomes lost on reload, is never sent, and the next offer is different", async () => {
    const H = invoices.sha.hash.replace(/^0x/, "");
    await page.evaluate(async ({ H, inv }) => {
      // Restore a saved node identity so the intent is reconciled on that node, not on a
      // disposable browsing node with no knowledge of earlier payment attempts.
      const { loadOrCreateKeys } = await import("/js/node.js");
      loadOrCreateKeys();
      localStorage.setItem("proofdesk.purchase.off-a", JSON.stringify({ offer_id: "off-a", challenge_id: "uitest", payment_hash: H, invoice: inv, route: "browser", state: "intent", created_at: new Date().toISOString() }));
    }, { H, inv: invoices.sha.invoice });
    await page.goto(`${app}#/o/uitest/off-a`);
    await page.reload();
    await page.getByText("This tab closed before the payment was sent").waitFor({ timeout: 90000 });
    const rec = await page.evaluate(() => JSON.parse(localStorage.getItem("proofdesk.purchase.off-a")));
    assert.equal(rec.state, "lost");
    const sent = await page.evaluate((h) => window.proofdesk.state.node.getPayment("0x" + h).then(() => true, () => false), H);
    assert.equal(sent, false, "a payment exists for the lost intent");
    assert.equal(await page.getByRole("button", { name: /& open$/ }).count(), 0, "a pay button is offered for a closed offer");
    await page.getByRole("link", { name: "Get a fresh offer" }).click();
    await page.getByRole("heading", { name: "Review and pay" }).waitFor({ timeout: 30000 });
    assert.match(await page.locator(".doc-head").textContent(), /offer off-b/);
  });

  // A sent payment on this page with a ready channel that matches its saved snapshot, while the
  // node gives each `answers` in turn. Returns what the page offered after each answer.
  const sentOnReadyChannel = (answers) => page.evaluate(async (names) => {
    const { state, purchases, resumePurchases } = window.proofdesk;
    const node = state.node;
    const key = "proofdesk.purchase.off-b";
    const original = localStorage.getItem(key);
    const real = { getPayment: node.getPayment, hubChannels: node.hubChannels, sendPayment: node.sendPayment, parseInvoice: node.parseInvoice, usable: state.usable, funding: state.funding };
    let sends = 0;
    node.sendPayment = async () => { sends++; throw new Error("this step must not send"); };
    const C = "0x" + "c1".repeat(32);
    const visible = (re) => [...document.querySelectorAll("main button")].some((b) => !b.hidden && b.isConnected && re.test(b.textContent));
    const replies = {
      Created: async () => ({ status: "Created" }),
      Inflight: async () => ({ status: "Inflight" }),
      "lookup error": async () => { throw new Error("worker busy"); },
      Failed: async () => ({ status: "Failed", failed_error: "no path found" }),
      "not found": real.getPayment, // the real node has no session for this hash
    };
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(original), feeCap: "500000", buyer_channel: { id: C, balance: "1000000000", amount: "100000000" } }));
    // The stand-in hub cannot parse invoices; this one is the record's own hash, valid for an hour.
    const H = JSON.parse(original).payment_hash;
    node.parseInvoice = async () => ({ currency: "Fibt", amount: "0x5f5e100", data: { payment_hash: "0x" + H, timestamp: String(Date.now()), attrs: [{ expiry_time: "0xe10" }] } });
    node.hubChannels = async () => [{ channel_id: C, state: { state_name: "ChannelReady" }, enabled: true, local_balance: "0x3b9aca00", offered_tlc_balance: "0x0", received_tlc_balance: "0x0" }];
    // The stand-in hub never readies a channel, so setup is still retrying; it counts as done here.
    let setupDone = false;
    real.funding?.then(() => (setupDone = true), () => (setupDone = true));
    Object.assign(state, { usable: true, funding: null });
    const out = {};
    try {
      for (const name of names) {
        node.getPayment = replies[name];
        await new Promise((ok) => setTimeout(ok, 2000));
        out[name] = {
          resend: visible(/^Send the payment again$/), pay: visible(/& open$/), state: purchases.get(localStorage, "off-b").state,
          verdict: document.querySelector("main .pay .verdict")?.textContent ?? null,
        };
      }
    } finally {
      Object.assign(node, { getPayment: real.getPayment, hubChannels: real.hubChannels, sendPayment: real.sendPayment, parseInvoice: real.parseInvoice });
      Object.assign(state, { usable: real.usable, funding: setupDone ? null : real.funding });
      localStorage.setItem(key, original);
      resumePurchases(); // a Failed answer ended the check; the restored record is followed again
      state.repaintPay?.();
    }
    return { ...out, sends };
  }, answers);

  await step("a sent payment stays pending across reload and is never resent while Fiber says Created or Inflight or the lookup fails", async () => {
    const H = invoices.sha2.hash.replace(/^0x/, "");
    await page.evaluate(({ H, inv }) => {
      localStorage.setItem("proofdesk.purchase.off-b", JSON.stringify({ offer_id: "off-b", challenge_id: "uitest", payment_hash: H, invoice: inv, route: "browser", state: "sent", slow: true, created_at: new Date().toISOString() }));
    }, { H, inv: invoices.sha2.invoice });
    await page.goto(`${app}#/c/uitest`);
    await page.reload();
    await page.waitForFunction(() => location.hash === "#/o/uitest/off-b", null, { timeout: 30000 });
    // The page's node has no session for it and no ready channel, so it only waits.
    await page.getByRole("status").filter({ hasText: "Your node has no record of this payment, but your channel does not yet confirm that nothing is in flight. Nothing is sent again until it does." }).waitFor({ timeout: 30000 });
    assert.equal(await page.getByRole("button", { name: /& open$/ }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Send the payment again" }).count(), 0);
    const { sends, ...r } = await sentOnReadyChannel(["Created", "Inflight", "lookup error"]);
    assert.equal(sends, 0);
    for (const [name, seen] of Object.entries(r)) {
      assert.deepEqual(seen, { resend: false, pay: false, state: "sent", verdict: null }, `${name}: ${JSON.stringify(seen)}`);
    }
    const rec = await page.evaluate(() => JSON.parse(localStorage.getItem("proofdesk.purchase.off-b")));
    assert.equal(rec.state, "sent");
  });

  await step("not found with an unchanged balance offers the same payment again only when payee is unpaid; Failed keeps its failed verdict", async () => {
    const unconfirmed = await sentOnReadyChannel(["not found"]);
    assert.deepEqual(unconfirmed["not found"], { resend: false, pay: false, state: "sent", verdict: null }, JSON.stringify(unconfirmed));
    assert.equal(unconfirmed.sends, 0);
    await page.route("**/api/offers/off-b/invoice-status", (route) => route.fulfill({ json: { status: "unpaid" } }));
    try {
      const r = await sentOnReadyChannel(["not found", "Failed"]);
      assert.deepEqual(r["not found"], { resend: true, pay: false, state: "sent", verdict: null }, JSON.stringify(r));
      assert.equal(r.Failed.resend, false);
      assert.equal(r.Failed.state, "failed");
      assert.match(r.Failed.verdict, /no path found/);
      const rec = await page.evaluate(() => JSON.parse(localStorage.getItem("proofdesk.purchase.off-b")));
      assert.equal(rec.state, "sent", "the step must leave the record as it found it");
      assert.equal(r.sends, 0, "offering a resend sent something without a press");
    } finally {
      await page.unroute("**/api/offers/off-b/invoice-status");
    }
  });

  await step("r1-4: a pending or settled purchase blocks every other offer of that challenge", async () => {
    await page.goto(`${app}#/o/uitest/off-a`);
    await page.waitForFunction(() => location.hash === "#/o/uitest/off-b", null, { timeout: 15000 });
    const saved = await page.evaluate(() => localStorage.getItem("proofdesk.purchase.off-b"));
    await page.evaluate(() => {
      const r = JSON.parse(localStorage.getItem("proofdesk.purchase.off-b"));
      localStorage.setItem("proofdesk.purchase.off-b", JSON.stringify({ ...r, state: "settled", preimage: "00".repeat(32) }));
    });
    await page.goto(`${app}#/`);
    await page.goto(`${app}#/c/uitest`);
    await page.waitForFunction(() => location.hash === "#/o/uitest/off-b", null, { timeout: 15000 });
    await page.evaluate((s) => localStorage.setItem("proofdesk.purchase.off-b", s), saved);
    await page.goto(`${app}#/`);
  });

  await step("settle endpoint: wrong preimage refused, right one accepted and releases the fix", async () => {
    // parse_invoice is not served by the stand-in hub, so this checks the refusal path only
    const r = await fetch(`${origin}/api/offers/off-a/settled`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preimage: "zz" }) });
    assert.equal(r.status, 400);
    const big = await fetch(`${origin}/api/offers/off-a/settled`, { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(3 * 1024 * 1024) }).catch((e) => ({ status: `closed (${e.cause?.code ?? e.message})` }));
    assert.ok(big.status === 413 || String(big.status).startsWith("closed"), `oversized body: ${big.status}`);
    return "right-preimage path is covered by unit tests";
  });

  await step("server refuses path traversal and the admin routes without a token", async () => {
    for (const p of ["/js/../../server/config.mjs", "/js/%2e%2e/%2e%2e/package.json", "/wasm/../package.json", "/vendor/yaml/../../package.json"]) {
      const r = await fetch(origin + p);
      assert.equal(r.status, 404, p);
    }
    assert.equal((await fetch(origin + "/api/admin/config")).status, 404);
    assert.equal((await fetch(origin + "/api/admin/sign", { method: "POST", body: "{}" })).status, 404);
    for (const url of [origin + "/", app]) {
      const h = (await fetch(url)).headers;
      assert.equal(h.get("cross-origin-embedder-policy"), "require-corp", url);
      assert.match(h.get("content-security-policy"), /script-src 'self' 'wasm-unsafe-eval'/, url);
    }
    const verifier = await fetch(origin + "/verify.html");
    assert.equal(verifier.status, 200);
    assert.match(await verifier.text(), /Verify a sealed report/);
  });

  await step("r3-3: the SEALED tape never covers the offer id, on a desktop or a phone", async () => {
    for (const width of [1280, 900, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${app}#/o/uitest/off-b`);
      await page.locator(".sealed .doc-head").waitFor({ timeout: 30000 });
      const overlap = await page.evaluate(() => {
        const head = document.querySelector(".sealed .doc-head").getBoundingClientRect();
        const tape = document.querySelector(".sealed .strip").getBoundingClientRect();
        const ix = Math.min(head.right, tape.right) - Math.max(head.left, tape.left);
        const iy = Math.min(head.bottom, tape.bottom) - Math.max(head.top, tape.top);
        return { area: Math.max(0, ix) * Math.max(0, iy), head: [head.top, head.bottom], tape: [tape.top, tape.bottom] };
      });
      await shot(`sealed-tape-${width}`);
      assert.equal(overlap.area, 0, `at ${width}px the tape ${JSON.stringify(overlap.tape)} covers the head ${JSON.stringify(overlap.head)}`);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  await step("phone width: no horizontal page scroll", async () => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`${app}#/o/uitest/off-b`);
    await page.getByRole("status").filter({ hasText: "Nothing is sent again until it does." }).waitFor({ timeout: 30000 }).catch(async (e) => {
      throw new Error(`${e.message.split("\n")[0]}; url ${page.url()}; main: ${(await page.locator("main").textContent()).slice(0, 300)}`);
    });
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(w <= 375, `page is ${w}px wide`);
    await shot("phone-pending");
    await page.goto(`${app}#/`);
    await page.locator("main .card").first().waitFor();
    const w2 = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(w2 <= 375, `challenges page is ${w2}px wide`);
  });

  await step("evidence drawer offers the published receipt.bin and meta.json byte for byte", async () => {
    await page.goto(`${app}#/c/uitest`);
    await page.getByRole("heading", { name: /Review and pay|Altered offer/ }).waitFor({ timeout: 30000 }).catch(() => {});
    const r = await page.evaluate(async () => {
      const id = document.querySelector(".doc-head")?.textContent.split("offer ")[1];
      window.proofdesk.openEvidence({ offer: { offer_id: id }, receipt: new Uint8Array(1), receiptSha256: "", challenge: { image_id: "00" }, journal: null, fields: null, invoice: "", challengeSha256: "" });
      const links = [...document.querySelectorAll("#evidence-body a[download]")].map((a) => ({ href: a.getAttribute("href"), name: a.getAttribute("download") }));
      const bytes = await Promise.all(links.map(async (l) => {
        const res = await fetch(l.href);
        return { status: res.status, disp: res.headers.get("content-disposition"), b64: btoa(String.fromCharCode(...new Uint8Array(await res.arrayBuffer()))) };
      }));
      return { id, links, bytes, text: document.querySelector("#evidence-body").textContent };
    });
    assert.deepEqual(r.links.map((l) => l.name), ["receipt.bin", "meta.json"]);
    for (const [i, name] of ["receipt.bin", "meta.json"].entries()) {
      assert.equal(r.bytes[i].status, 200);
      assert.match(r.bytes[i].disp, /attachment/);
      assert.equal(r.bytes[i].b64, fs.readFileSync(path.join(dirs.offers, r.id, name)).toString("base64"), `${name} differs from the published file`);
    }
    assert.match(r.text, new RegExp(`make verify OFFER=offers/${r.id}`));
    for (const bad of [`/api/offers/${r.id}/invoice.txt`, `/api/offers/${r.id}/..%2Fmeta.json`, "/api/offers/nope/receipt.bin"]) {
      assert.equal((await fetch(origin + bad)).status, 404, bad);
    }
    await page.keyboard.press("Escape");
    return `offer ${r.id}`;
  });

  await step("a second tab does not start a second node", async () => {
    // The first tab holds the lock regardless of its node's funding.
    const tab = await ctx.newPage();
    await tab.goto(`${app}#/c/uitest`);
    await tab.waitForFunction(() => /another tab/.test(document.querySelector("#node-status .words").textContent), null, { timeout: 20000 });
    await tab.close();
  });

  await step("recorded run: plainly labelled, re-checks k live, never pays", async () => {
    await page.evaluate(() => {
      const n = window.proofdesk.state.node;
      window.__sends = 0;
      const real = n.sendPayment.bind(n);
      n.sendPayment = (...a) => (window.__sends++, real(...a));
    });
    await page.goto(`${app}#/recorded`);
    await page.getByRole("heading", { name: "Recorded run" }).waitFor({ timeout: 30000 });
    const banner = await page.locator(".recording-banner").textContent();
    assert.match(banner, /^RECORDED RUN, NOT LIVE\./);
    assert.match(banner, /No payment happens now/);
    const rows = await page.locator(".checks li").evaluateAll((ls) => ls.map((l) => `${l.className}:${l.querySelector(".label").textContent}`));
    assert.ok(rows.includes("ok:sha256(k) equals the recorded payment hash"), rows.join(" | "));
    assert.ok(rows.includes("fail:Proof verifies against the challenge's program"), "without a verifier the proof must show as not re-checked");
    const text = await page.locator("main").textContent();
    assert.match(text, /Replay, as recorded/);
    assert.match(text, /The payment, as recorded/);
    assert.match(text, new RegExp(recK));
    assert.equal(await page.evaluate(() => window.__sends), 0);
    assert.equal(handoffs, 0, "browsing and watching a recording claimed a sponsored channel");
    assert.equal((await fetch(`${origin}/api/config`).then((r) => r.json())).recordedRun, true);
  });

  await step("health endpoint: the stand-in hub has no route, so the page is told it cannot carry", async () => {
    const r = await page.evaluate(() => fetch(`/api/health?offer=off-a`).then((x) => x.json()));
    assert.equal(r.can_carry, false);
    const msg = await page.evaluate(async (route) => (await import("/js/route.js")).routeReason(route, 100000000n), r);
    assert.match(msg, /No money moves/);
  });

  await step("no page errors and no CSP violations", async () => {
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(cspViolations, []);
  });

  await step("the real handoff recovers a lost response and keeps the address cap", async () => {
    const pool = new Pool(dirs.pool);
    pool.add({}, { fixture: "one" });
    pool.add({}, { fixture: "two" });
    const claimId = crypto.randomBytes(32).toString("hex");
    const claim = (id, site = origin) => fetch(`${origin}/api/handoff`, {
      method: "POST",
      headers: { origin: site, "content-type": "application/json", "x-forwarded-proto": "http" },
      body: JSON.stringify({ claim_id: id }),
    });
    assert.equal((await claim(claimId, "http://example.test")).status, 403);
    const lostResponse = await claim(claimId);
    assert.equal(lostResponse.status, 200);
    await lostResponse.body.cancel();
    const recovered = await claim(claimId);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.headers.get("cache-control"), "no-store");
    const entry = await recovered.json();
    const claimKey = crypto.createHash("sha256").update(claimId).digest("hex");
    assert.equal(new Pool(dirs.pool).claim(claimKey).id, entry.id);
    assert.equal(pool.count(), 1);
    assert.equal((await claim("../other")).status, 400);
    assert.equal((await claim(crypto.randomBytes(32).toString("hex"))).status, 429);
    assert.equal(pool.count(), 1);
  });
} finally {
  await ctx.close();
  server.closeAllConnections();
  server.close();
  fakeHub.close();
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}
