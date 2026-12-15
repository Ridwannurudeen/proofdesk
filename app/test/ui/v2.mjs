// Version 2 screens in headless Chrome, with the real verify-wasm/pkg: the maintainer screen
// (key, sign and publish, your challenges) and the researcher's desk (checks, try, prove,
// job states), and the buy page of a visitor challenge. No native Fiber node is needed: the
// hub's RPC is a stand-in defined here, and this test plays the prover worker over the worker
// routes (the real worker is exercised by the full journey in test/e2e/v2-journey.mjs).
//
// Usage: node test/ui/v2.mjs
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../server/config.mjs";
import { createApp } from "../../server/index.mjs";
import { canonicalBytes } from "../../server/visitor.mjs";
import { findChrome } from "../../tools/lib.mjs";
import { loadKey, sign } from "../../../challenges/sign.mjs";
import { chainRpc } from "./chain-rpc.mjs";

const repo = path.resolve(import.meta.dirname, "..", "..", "..");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-v2ui-"));
const dirs = Object.fromEntries(["challenges", "offers", "pool", "profile", "keys"].map((d) => [d, path.join(root, d)]));
for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
const demoHex = crypto.randomBytes(32).toString("hex");
const demo = loadKey(demoHex);
fs.writeFileSync(path.join(dirs.keys, "maintainer.key"), demoHex);
for (const id of ["molecule-117", "chrono-1705"]) {
  const c = { ...JSON.parse(fs.readFileSync(path.join(repo, "challenges", `${id}.json`), "utf8")), maintainer_pubkey: demo.pubkey };
  const bytes = canonicalBytes(c);
  fs.writeFileSync(path.join(dirs.challenges, `${id}.json`), bytes);
  fs.writeFileSync(path.join(dirs.challenges, `${id}.sig`), sign(bytes, demo.key) + "\n");
  fs.copyFileSync(path.join(repo, "challenges", `${id}.fix.json`), path.join(dirs.challenges, `${id}.fix.json`));
}

// Stand-in for the hub's RPC (test only): node_info, and parse_invoice for invoices the test
// registers (the real hub parses them in the full journey).
const invoices = new Map();
const hub = http.createServer(async (req, res) => {
  if (req.url === "/ckb") return chainRpc(req, res);
  let b = "";
  for await (const c of req) b += c;
  const { method, params } = JSON.parse(b);
  if (method === "node_info") return res.end(JSON.stringify({ result: { pubkey: "02" + "11".repeat(32), tlc_fee_proportional_millionths: "0x3e8" } }));
  if (method === "parse_invoice" && invoices.has(params?.[0]?.invoice)) return res.end(JSON.stringify({ result: { invoice: invoices.get(params[0].invoice) } }));
  res.end(JSON.stringify({ error: { message: `${method} not available in this test` } }));
});
await new Promise((r) => hub.listen(0, "127.0.0.1", r));
const token = crypto.randomBytes(24).toString("hex");
const cfg = loadConfig({
  ...process.env,
  PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/9/ws/p2p/QmPTGvCtz5KZnkMwHGEucCPNNFegy3tod3f7ug4FYkdYH5",
  PROOFDESK_HUB_RPC: `http://127.0.0.1:${hub.address().port}`,
  PROOFDESK_CKB_RPC: `http://127.0.0.1:${hub.address().port}/ckb`,
  PROOFDESK_MAINTAINER_KEY_FILE: path.join(dirs.keys, "maintainer.key"),
  PROOFDESK_POOL_DIR: dirs.pool,
  PROOFDESK_CHALLENGES_DIR: dirs.challenges,
  PROOFDESK_OFFERS_DIR: dirs.offers,
  PROOFDESK_WORKER_TOKEN: token,
  PROOFDESK_RECORDED_RUN: "",
});
const { server } = await createApp(cfg);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const worker = {
  next: () => fetch(`${origin}/api/worker/next`, { headers: { authorization: `Bearer ${token}` } }),
  post: (id, what, body) => fetch(`${origin}/api/worker/jobs/${id}/${what}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }),
};

const ctx = await chromium.launchPersistentContext(dirs.profile, { executablePath: findChrome(), headless: true, acceptDownloads: true });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const pageErrors = [];
const requests = [];
page.on("pageerror", (e) => pageErrors.push(String(e.message)));
page.on("console", (m) => /Content Security Policy/i.test(m.text()) && pageErrors.push(m.text()));
page.on("request", (r) => requests.push({ url: r.url(), body: r.postData() ?? "" }));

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
    console.log(`FAIL ${name}: ${String(e.message).split("\n")[0]}`);
  }
}
const SHOTS = process.env.PROOFDESK_UI_SHOTS;
const shot = async (name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `v2-${name}.png`), fullPage: true });
const mainText = () => page.locator("main").textContent();
const HOSTILE = `<img src=x onerror="window.__xss=1">`;
let challengeId;
let myPub;

try {
  await step("the challenges page has a way in for each side and shows the role", async () => {
    await page.goto(origin + "/#/");
    await page.getByRole("link", { name: "Write a challenge" }).waitFor({ timeout: 60000 });
    await page.getByRole("link", { name: "Open the researcher's desk" }).waitFor();
    assert.match(await page.locator("#role").textContent(), /Visitor/);
    assert.ok((await page.getByRole("link", { name: "Prove it (researcher)" }).count()) >= 2);
    await shot("challenges");
  });

  await step("maintainer: make a key in the browser; the public key is shown, the private key never leaves", async () => {
    await page.getByRole("link", { name: "Write a challenge" }).click();
    await page.getByRole("heading", { name: "Write a challenge" }).waitFor({ timeout: 30000 });
    assert.match(await page.locator("#role").textContent(), /Maintainer.*writing a challenge/);
    assert.equal(await page.getByRole("button", { name: "Sign and publish" }).isDisabled(), true, "no key yet");
    await page.getByRole("button", { name: "Make my key" }).click();
    await page.getByText("New key made").waitFor();
    myPub = (await page.locator("section[aria-labelledby=key-h] dd").first().textContent()).trim();
    assert.match(myPub, /^0[23][0-9a-f]{64}$/);
    const priv = await page.evaluate(() => localStorage.getItem("proofdesk.maintainerKey"));
    assert.match(priv, /^[0-9a-f]{64}$/);
    assert.notEqual(myPub, demo.pubkey);
  });

  await step("maintainer: save and reload the key as a file", async () => {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save key file" }).click()]);
    const file = path.join(root, "key.txt");
    await dl.saveAs(file);
    const priv = await page.evaluate(() => localStorage.getItem("proofdesk.maintainerKey"));
    assert.equal(fs.readFileSync(file, "utf8").trim(), priv);
    const bad = path.join(root, "bad.txt");
    fs.writeFileSync(bad, "not a key\n");
    await page.setInputFiles("#key-file", bad);
    await page.getByText(/Not loaded: a key file holds exactly 64 hex/).waitFor();
    await page.setInputFiles("#key-file", file);
    await page.getByText("Key loaded from the file").waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("proofdesk.maintainerKey")), priv);
  });

  await step("maintainer: the exact file is shown before signing; publish a challenge with a hostile name", async () => {
    await page.selectOption("#nc-program", "chrono-1705");
    await page.selectOption("#nc-price", "2");
    await page.fill("#nc-days", "31");
    assert.equal(await page.getByRole("button", { name: "Sign and publish" }).isDisabled(), true, "31 days is refused in the browser too");
    await page.fill("#nc-days", "3");
    await page.fill("#nc-name", HOSTILE);
    const preview = await page.locator("pre[aria-label='The file you will sign']").textContent();
    const parsed = JSON.parse(preview);
    assert.deepEqual(Object.keys(parsed), ["id", "title", "repo", "old_rev", "rule", "image_id", "price_shannons", "network", "maintainer_pubkey", "expires_at"]);
    assert.equal(parsed.price_shannons, 200000000);
    assert.equal(parsed.maintainer_pubkey, myPub);
    await page.getByRole("button", { name: "Sign and publish" }).click();
    await page.getByText("Signed with your key and published").waitFor({ timeout: 15000 });
    challengeId = (await page.locator("dd").filter({ hasText: /^chrono-1705-u[0-9a-f]{16}$/ }).first().textContent()).trim();
    assert.match(challengeId, /^chrono-1705-u[0-9a-f]{16}$/);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.equal(await page.locator("main img").count(), 0);
    await page.getByRole("heading", { name: "Your challenges" }).waitFor();
    await page.locator("section[aria-labelledby=mine-h]").getByText(HOSTILE).waitFor();
    await shot("maintainer");
    return challengeId;
  });

  await step("r4-3: the published message names the two keys needed to decrypt an offer", async () => {
    const t = await mainText();
    assert.match(t, /Decrypting a purchased offer requires your private maintainer key and the payment key/);
    assert.doesNotMatch(t, /only you can pay/);
  });

  await step("r4-8: the file shown is the file signed, and it stays on screen after publishing", async () => {
    await page.fill("#nc-name", "Second one");
    const shown = await page.locator("pre[aria-label='The file you will sign']").textContent();
    await page.waitForTimeout(1200); // a rebuild on click would give a new expires_at
    const before = requests.length;
    await page.getByRole("button", { name: "Sign and publish" }).click();
    await page.getByText("Signed with your key and published").waitFor({ timeout: 15000 });
    const sent = requests.slice(before).find((r) => r.url.endsWith("/api/challenges") && r.body);
    const signed = Buffer.from(JSON.parse(sent.body).challenge_b64, "base64").toString("utf8");
    assert.equal(signed, shown, "the signed bytes differ from the preview");
    assert.equal(await page.locator("pre[aria-label='The file you will sign']").textContent(), shown, "the preview changed after publishing");
    assert.match(await page.locator("pre[aria-label='The file you will sign']").evaluate((e) => e.previousElementSibling?.textContent ?? ""), /signed and published/i);
    await page.fill("#nc-name", "Third");
    assert.notEqual(await page.locator("pre[aria-label='The file you will sign']").textContent(), shown, "a form change makes a new draft");
  });

  await step("the private key was never sent: no request URL or body contains it", async () => {
    const priv = await page.evaluate(() => localStorage.getItem("proofdesk.maintainerKey"));
    const leaks = requests.filter((r) => r.url.includes(priv) || r.body.includes(priv));
    assert.deepEqual(leaks.map((r) => r.url), []);
    const pub = requests.find((r) => r.url.endsWith("/api/challenges") && r.body);
    assert.ok(pub, "the publish request was seen");
    assert.deepEqual(Object.keys(JSON.parse(pub.body)).sort(), ["challenge_b64", "signature"]);
  });

  await step("the visitor challenge is unlisted but served by id", async () => {
    const list = await (await fetch(`${origin}/api/challenges`)).json();
    assert.ok(!list.some((c) => c.id === challengeId));
    const one = await (await fetch(`${origin}/api/challenges/${challengeId}`)).json();
    assert.equal(one.challenge.title, HOSTILE);
    assert.equal(one.fulfilled, false);
  });

  await step("desk: the challenge is checked in the browser; the prover state is shown honestly", async () => {
    await page.goto(`${origin}/#/desk/${challengeId}`);
    await page.getByRole("heading", { name: "Researcher's desk" }).waitFor({ timeout: 30000 });
    assert.match(await page.locator("#role").textContent(), /Researcher/);
    const rows = await page.locator(".checks li").evaluateAll((ls) => ls.map((l) => `${l.className}:${l.querySelector(".label").textContent}`));
    assert.deepEqual(rows.filter((r) => !r.startsWith("ok:")), [], rows.join(" | "));
    assert.ok(rows.includes("ok:Signed by the maintainer key it names"));
    assert.ok(rows.includes("ok:Challenge is still open"));
    await page.getByText(/Prover offline/).waitFor({ timeout: 15000 });
    await page.getByText("What happens to your input in this demo").waitFor();
    assert.match(await mainText(), /money goes to the demo researcher's Fiber node/);
    assert.match(await mainText(), /prove --challenge chrono-1705-u[0-9a-f]{16}\.json --input input.json/);
    assert.ok((await mainText()).includes(HOSTILE));
    assert.equal(await page.evaluate(() => window.__xss), undefined);
  });

  await step("r4-9: the desk says exactly who sees the input", async () => {
    const t = await mainText();
    assert.doesNotMatch(t, /Nobody else sees the input/);
    assert.match(t, /Our server and the demo prover both see the input you submit/);
    assert.match(t, /If the buyer pays, the money goes to the demo researcher's Fiber node/);
  });

  await step("r4-7: the desk's commands fetch the file and its signature under the challenge's own name", async () => {
    const t = await mainText();
    assert.ok(t.includes(`curl -o ${challengeId}.json`), "challenge file named <id>.json");
    assert.ok(t.includes(`curl -o ${challengeId}.sig`), "signature fetched");
    assert.ok(t.includes(`/api/challenges/${challengeId}/signature`));
    assert.ok(t.includes(`--challenge ${challengeId}.json`));
  });

  await step("r4-10: the two columns of the desk start at the same height", async () => {
    const ys = await page.locator("main .split > *").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    assert.equal(ys.length, 2);
    assert.equal(ys[0], ys[1], `tops ${ys.join(" vs ")}`);
  });

  await step("desk: prove stays off until a try breaks the rule; a good input and an edit turn it off", async () => {
    const prove = page.getByRole("button", { name: "Prove and send sealed offer" });
    assert.equal(await prove.isDisabled(), true);
    await page.getByRole("button", { name: "Use the known public example" }).click();
    assert.equal(await prove.isDisabled(), true, "not before trying");
    await page.getByRole("button", { name: "Try it" }).click();
    await page.getByText("Rule broken").waitFor();
    assert.equal(await prove.isDisabled(), false);
    await page.fill("#in-text", "2025-06-03T13:48:36.123Z");
    assert.equal(await prove.isDisabled(), true, "an edited input must be tried again");
    await page.getByRole("button", { name: "Try it" }).click();
    await page.getByText("Rule holds").waitFor();
    assert.equal(await prove.isDisabled(), true, "an input that does not break the rule is never sent");
    await page.fill("#in-format", "");
    await page.getByRole("button", { name: "Try it" }).click();
    await page.getByText("Not an input").waitFor();
    await page.getByRole("button", { name: "Use the known public example" }).click();
    await page.getByRole("button", { name: "Try it" }).click();
    await page.getByText("Rule broken").waitFor();
    assert.equal(await prove.isDisabled(), false);
    await shot("desk-broken");
  });

  let job1;
  await step("desk: send; queued with its position while the prover is offline, then failed with the worker's reason", async () => {
    await page.getByRole("button", { name: "Prove and send sealed offer" }).click();
    await page.locator(".pay").getByText(/Position 1 in the queue/).waitFor({ timeout: 15000 });
    assert.match(await mainText(), /The prover is offline right now/);
    job1 = await page.evaluate(() => JSON.parse(localStorage.getItem("proofdesk.myJobs"))[0].job_id);
    const taken = await (await worker.next()).json();
    assert.equal(taken.job_id, job1);
    assert.equal(taken.challenge_id, challengeId);
    assert.deepEqual(taken.input, { format: "%Y-%m-%dT%H:%M:%S%.3fZ", text: "2025-06-03T13:48:36.1234Z" });
    await page.locator(".pay").getByText(/The prover is working on it/).waitFor({ timeout: 10000 });
    assert.equal((await worker.post(job1, "fail", { error: `the CLI refused: ${HOSTILE}` })).status, 200);
    await page.locator("[role=status]").getByText(/Failed/).first().waitFor({ timeout: 10000 });
    assert.ok((await mainText()).includes(`the CLI refused: ${HOSTILE}`));
    assert.equal(await page.evaluate(() => window.__xss), undefined);
  });

  let offerId;
  await step("desk: send again; the worker posts an offer; the desk links to it and lists the submission", async () => {
    await page.getByRole("button", { name: "Try it" }).click();
    await page.getByText("Rule broken").waitFor();
    await page.getByRole("button", { name: "Prove and send sealed offer" }).click();
    await page.locator(".pay").getByText(/Position 1 in the queue/).waitFor({ timeout: 15000 });
    const taken = await (await worker.next()).json();
    // a real fnn invoice made by the page's own node, so the buyer's invoice checks have
    // something real to parse; the stand-in hub answers the server's parse of it
    const inv = await page.evaluate(async () => {
      const node = await window.proofdesk.state.nodeStarted;
      const k = crypto.getRandomValues(new Uint8Array(32));
      const r = await node.fiber.newInvoice({ amount: "0xbebc200", currency: "Fibt", payment_preimage: "0x" + [...k].map((b) => b.toString(16).padStart(2, "0")).join(""), expiry: "0xe10", hash_algorithm: "sha256" });
      return { invoice: r.invoice_address, hash: r.invoice.data.payment_hash, payee: node.info.pubkey };
    });
    invoices.set(inv.invoice, { currency: "Fibt", amount: "0xbebc200", data: { payment_hash: inv.hash, attrs: [{ hash_algorithm: "sha256" }, { payee_public_key: inv.payee }] } });
    offerId = `${challengeId}-${crypto.randomBytes(8).toString("hex")}`;
    const r = await worker.post(taken.job_id, "done", { offer_id: offerId, receipt_b64: crypto.randomBytes(300).toString("base64"), invoice: inv.invoice, meta: { challenge_id: challengeId, payee: inv.payee } });
    assert.equal(r.status, 200, await r.text());
    await page.getByRole("link", { name: "Next: buy it as the maintainer" }).waitFor({ timeout: 15000 });
    await page.locator("section[aria-labelledby=subs-h]").getByText(/Offer ready/).waitFor({ timeout: 15000 });
    const subs = await page.locator("section[aria-labelledby=subs-h] li").count();
    assert.equal(subs, 2, "both submissions are listed");
    await shot("desk-ready");
  });

  await step("buy page of the visitor challenge: every buyer check runs, with the visitor's own key", async () => {
    await page.getByRole("link", { name: "Next: buy it as the maintainer" }).click();
    await page.getByRole("heading", { name: "Review and pay" }).waitFor({ timeout: 30000 });
    assert.match(await page.locator("#role").textContent(), /Maintainer.*buying/);
    await page.getByText("Your browser checks this offer against your maintainer key.").waitFor();
    const rows = await page.locator(".checks li").evaluateAll((ls) => ls.map((l) => `${l.className}:${l.querySelector(".label").textContent}`));
    for (const want of ["ok:Challenge file is the one you opened", "ok:Challenge is for testnet", "ok:Challenge has not expired", "ok:Challenge file is signed by your key", "fail:Proof verifies against the challenge's program", "ok:Invoice uses SHA-256", "ok:Amount equals the bounty price"]) {
      assert.ok(rows.includes(want), `missing ${want}: ${rows.join(" | ")}`);
    }
    assert.equal(await page.getByRole("button", { name: /& open$/ }).isDisabled(), true, "a garbage receipt must not be payable");
    await shot("buy-visitor");
  });

  await step("r4-7: a visitor offer's evidence gives the challenge file and signature for proofdesk verify", async () => {
    await page.getByRole("button", { name: "Open the evidence" }).click();
    const links = await page.locator("#evidence-body a[download]").evaluateAll((as) => as.map((a) => [a.getAttribute("download"), a.getAttribute("href")]));
    const names = links.map((l) => l[0]);
    for (const n of ["receipt.bin", "meta.json", `${challengeId}.json`, `${challengeId}.sig`]) assert.ok(names.includes(n), `missing ${n}: ${names.join(", ")}`);
    const text = await page.locator("#evidence-body").textContent();
    assert.ok(text.includes(`--challenge ${challengeId}.json`), "the verify command names the challenge file");
    for (const [, href] of links) assert.equal((await fetch(origin + href)).status, 200, href);
    await page.keyboard.press("Escape");
  });

  await step("r4-2: a paid report still opens after the challenge has expired on the server", async () => {
    const snapOffer = offerId;
    const rec = await page.evaluate(async ([cid, oid]) => {
      const file = await (await fetch(`/api/challenges/${cid}/file`)).arrayBuffer();
      const sig = (await (await fetch(`/api/challenges/${cid}/signature`)).text()).trim();
      const offer = await (await fetch(`/api/offers/${oid}`)).json();
      let b = "";
      for (const x of new Uint8Array(file)) b += String.fromCharCode(x);
      const r = { offer_id: oid, challenge_id: cid, payment_hash: "11".repeat(32), invoice: offer.invoice, route: "browser", state: "settled", preimage: "22".repeat(32), created_at: new Date().toISOString(), snapshot: { challenge_b64: btoa(b), signature: sig, offer } };
      localStorage.setItem(`proofdesk.purchase.${oid}`, JSON.stringify(r));
      return r.offer_id;
    }, [challengeId, snapOffer]);
    // the server forgets the challenge, as when it expires and is swept
    const vfile = path.join(cfg.visitorDir, `${challengeId}.json`);
    const keep = fs.readFileSync(vfile);
    fs.rmSync(vfile);
    try {
      await page.goto(`${origin}/#/`);
      await page.goto(`${origin}/#/o/${challengeId}/${rec}`);
      await page.getByRole("heading", { name: /Report opened|The report did not open/ }).waitFor({ timeout: 30000 });
      assert.equal(await page.getByRole("heading", { name: "No offer to buy yet" }).count(), 0);
    } finally {
      fs.writeFileSync(vfile, keep);
      await page.evaluate((oid) => localStorage.removeItem(`proofdesk.purchase.${oid}`), rec);
    }
  });

  await step("r4-1: a visitor id served with a file sealed to the demo key fails the checks, whatever the file says", async () => {
    // A compromised server (simulated here by answering in the browser) swaps in a file for a
    // visitor id, signed with the public demo key, with a raised price.
    const fid = `chrono-1705-u${"f0".repeat(8)}`;
    const s = JSON.parse(fs.readFileSync(path.join(dirs.challenges, "chrono-1705.json"), "utf8"));
    const forged = { id: fid, title: "forged", repo: s.repo, old_rev: s.old_rev, rule: s.rule, image_id: s.image_id, price_shannons: 500000000, network: "testnet", maintainer_pubkey: demo.pubkey, expires_at: new Date(Date.now() + 5 * 86400000).toISOString() };
    const bytes = canonicalBytes(forged);
    const oid = `${fid}-${"0a".repeat(8)}`;
    const offer = { offer_id: oid, meta: { challenge_id: fid, payee: "02" + "11".repeat(32) }, receipt_b64: crypto.randomBytes(64).toString("base64"), invoice: "fibt1forged" };
    await page.route(`**/api/challenges/${fid}/file`, (r) => r.fulfill({ status: 200, contentType: "application/json", body: bytes }));
    await page.route(`**/api/challenges/${fid}/signature`, (r) => r.fulfill({ status: 200, contentType: "text/plain", body: sign(bytes, demo.key) + "\n" }));
    await page.route(`**/api/offers/next?challenge=${fid}*`, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ offer, decoy_invoice: null }) }));
    try {
      await page.goto(`${origin}/#/`);
      await page.goto(`${origin}/#/c/${fid}`);
      await page.getByRole("heading", { name: "Review and pay" }).waitFor({ timeout: 30000 });
      const sigRow = page.locator(".checks li", { hasText: "Challenge file is signed by your key" });
      assert.equal(await sigRow.getAttribute("class"), "fail", "the demo key was used for a visitor id");
      assert.doesNotMatch(await page.locator(".checks").textContent(), new RegExp(`your key is ${demo.pubkey}`));
    } finally {
      await page.unrouteAll();
    }
  });

  await step("a browser without the key sees that it cannot buy, and the checks fail", async () => {
    const saved = await page.evaluate(() => localStorage.getItem("proofdesk.maintainerKey"));
    await page.evaluate(() => localStorage.removeItem("proofdesk.maintainerKey"));
    await page.goto(`${origin}/#/`);
    await page.goto(`${origin}/#/c/${challengeId}`);
    await page.getByRole("heading", { name: "Review and pay" }).waitFor({ timeout: 30000 });
    await page.getByText(/This browser holds no key for it/).waitFor();
    const sigRow = await page.locator(".checks li", { hasText: "Challenge file is signed by your key" }).getAttribute("class");
    assert.equal(sigRow, "fail");
    await page.evaluate((k) => localStorage.setItem("proofdesk.maintainerKey", k), saved);
  });

  await step("phone width, keyboard labels and reduced motion on both new screens", async () => {
    // r4-10: on a wide screen the maintainer screen's two columns start at the same height
    await page.goto(`${origin}/#/`);
    await page.goto(`${origin}/#/maintainer`);
    await page.locator("#nc-program").waitFor();
    const ys = await page.locator("main .split > *").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    assert.equal(ys[0], ys[1], `maintainer columns start at ${ys.join(" vs ")}`);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const hash of ["#/maintainer", `#/desk/${challengeId}`]) {
      await page.goto(`${origin}/#/`);
      await page.goto(`${origin}/${hash}`);
      await page.locator("h1").first().waitFor({ timeout: 30000 });
      await page.waitForTimeout(500);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(w <= 375, `${hash} is ${w}px wide`);
      const unlabelled = await page.evaluate(() => [...document.querySelectorAll("main input:not([type=file]), main select, main textarea")].filter((i) => !i.labels?.length && !i.getAttribute("aria-label")).map((i) => i.id || i.outerHTML.slice(0, 60)));
      assert.deepEqual(unlabelled, [], `${hash} has unlabelled fields`);
      const anim = await page.evaluate(() => getComputedStyle(document.querySelector(".node-status .dot")).animationName);
      assert.equal(anim, "none");
    }
    await page.goto(`${origin}/#/`);
    await page.goto(`${origin}/#/maintainer`);
    await page.locator("#nc-program").waitFor();
    await page.focus("#nc-program");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "nc-price", "keyboard order follows the form");
    await shot("phone-maintainer");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
  });

  await step("no page errors and no CSP violations", async () => assert.deepEqual(pageErrors, []));
} finally {
  await ctx.close();
  server.closeAllConnections();
  server.close();
  hub.close();
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}
