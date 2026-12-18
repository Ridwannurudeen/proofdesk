import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after, before } from "node:test";
import { chromium } from "../../node_modules/playwright-core/index.mjs";

// "Fund with my own wallet" on the real review page, app.js and wallet-panel.js. The Fiber node,
// the wallet library and the wallet are inert doubles (the funding logic itself is covered with
// CCC's private-key signer in test/unit/wallet.test.mjs). Nothing is signed, sent or paid.
const origin = "https://proofdesk-ui.invalid";
const review = "/app#/o/report-counter/wording-example";
const price = "100000000";
const key = "test-marker";
const check = `const rows=(...ids)=>ids.map(id=>({id,label:"Sample: "+id,ok:true,detail:"Browser mock only"}));
  export const checkChallenge=()=>rows("challenge_id","challenge_network"), checkSignature=()=>rows("signature");
  export const checkReceipt=()=>rows("receipt"), checkJournal=()=>rows("challenge","maintainer");
  export const checkInvoice=()=>rows("udt","duplicates","hash_algorithm","payment_hash","amount","payee","network","expiry");
  export const allPass=rs=>rs.length>0&&rs.every(r=>r.ok);
  export const invoiceFields=()=>({paymentHash:"fixed-mock-hash",payee:"test-receiver"});
  export const PAY_MARGIN_MS=5*60000;`;
const node = `const f=window.paymentFixture;
  export const hasNodeState=()=>f.prepared, isNotFound=()=>true;
  export class BuyerNode {
    constructor(cfg) {
      this.cfg=cfg;
      this.fiber={
        async openChannelWithExternalFunding(p) {
          f.opens.push({amount:p.funding_amount,lock:p.funding_lock_script,shutdown:p.shutdown_script,deps:p.funding_lock_script_cell_deps??null});
          return {channel_id:"fake-channel",unsigned_funding_tx:{inert:"unsigned"}};
        },
        getDefaultConfig:()=>"inert config",
        async abandonChannel(p) {f.abandoned.push(p.channel_id);},
        async submitSignedFundingTx(p) {
          if (f.submitFails) throw Error("submit refused");
          f.submitted++;return {channel_id:p.channel_id,funding_tx_hash:"0xinert"};},
      };
    }
    async start(opts) {f.starts.push(opts?.prefix?.startsWith("/scratch-") ? "scratch" : "wallet");}
    async stop() {f.stops++;}
    async parseInvoice(placeholder) {
      if (!placeholder.startsWith("TEST-ONLY-")) throw Error("not a fixture");
      return {};
    }
    async connectHub() {}
    async hubConnected() {return true;}
    async waitUsable() {
      if (f.neverOpens) throw Error("the channel is not usable: no ready channel");
      await f.ready.promise; return {spendable:200000000n};
    }
    async status() {return {connected:true,channels:f.neverOpens?0:1,spendable:200000000n};}
    async hubChannels() {return [{enabled:true,state:{state_name:"ChannelReady"},local_balance:"200000000",channel_id:"fake-channel"}];}
    async sendPayment(placeholder) {
      if (!placeholder.startsWith("TEST-ONLY-")) throw Error("not a fixture");
      f.sends++;
      return {payment_hash:"fixed-mock-hash",status:"Failed",failed_error:"Inert transport stub"};
    }
    async getPayment() {return {status:"Failed",failed_error:"Mock terminal status"};}
  }`;
const wallet = `const f=window.paymentFixture;
  export const FUNDING_SHANNONS=20000000000n;
  export const scriptJson=lock=>({inert:lock});
  export const walletFacts=async()=>({lock:"inert-lock",address:f.address,balance:f.balance,needed:26200000000n});
  export const lockCellDeps=async()=>undefined;
  export const signWalletFunding=async(ccc,signer,tx,{fundingCodeHash})=>{
    f.signRequests.push({tx,fundingCodeHash,pending:localStorage.getItem("proofdesk.wallet-keys")});
    await f.signGate.promise;
    if (f.rejectSign) throw Error("User rejected the request");
    f.signed++;
    return {inert:"signed"};
  };`;
const ccc = `const f=window.paymentFixture;
  class SignerDummy {async connect() {f.linksOpened++;}}
  const signer={connect:async()=>{f.connects++;},isConnected:async()=>f.onTestnet};
  export const ccc={SignerDummy,ClientPublicTestnet:class {},SignersController:class {
    async refresh(client,onUpdate) {f.listed++;onUpdate([{name:"JoyID Passkey",signers:[{name:"CKB",signer}]},{name:"Test Wallet",signers:[{name:"CKB",signer}]},{name:"Other Wallet",signers:[{name:"EVM",signer:new SignerDummy()}]}]);}
    disconnect() {}
  }};`;
const stubs = new Map([
  ["/js/checks.js", check],
  ["/js/node.js", node],
  ["/js/wallet.js", wallet],
  ["/vendor/ccc.js", ccc],
  ["/js/keys.js", `export const keyFor=()=>({pubkey:"${key}",held:true,kind:"mock"}), myKey=()=>null, myChallenges=()=>[], isVisitorId=()=>false;`],
  ["/vendor-bundle/yaml.js", 'export const parseDocument=()=>({getIn:()=>({items:[{get:()=>"Other"},{get:()=>"FundingLock",getIn:()=>"inert-code-hash"}]})});'],
  ["/js/state-transfer.js", 'export const KEYS_ITEM="proofdesk.keys", importState=async dump=>{if(dump!=="public UI mock") throw Error("not a fixture");window.paymentFixture.prepared=true;};'],
  ["/js/verifier.js", `export const loadVerifier=async()=>{}, verifyReceipt=()=>({}), verifyChallengeSignature=()=>({});
    const unused=()=>{throw Error("not part of this test");};
    export {unused as openReport,unused as replay,unused as signChallenge};`],
  ["/js/v2.js", 'export const initV2=()=>({maintainerScreen(){}});'],
  ["/js/kit.js", 'export const downloadKit=()=>{throw Error("not part of this test");};'],
  ["/js/regression.js", 'export const regressionTest=()=>{throw Error("not part of this test");};'],
]);
const staticPaths = new Set(["/css/proofdesk.css", "/css/review-desk.css", "/css/landing.css", "/css/fonts/Newsreader-Latin-Regular.woff2", "/js/landing.js", "/js/release-qa.js", "/css/fonts/PublicSans-Regular.woff2", "/css/fonts/PublicSans-SemiBold.woff2", "/js/app.js", "/js/route.js", "/js/util.js", "/js/purchases.js", "/js/rehearsal.js", "/css/rehearsal.css", "/js/wallet-panel.js"]);
const walletFiles = ["/js/wallet-panel.js", "/js/wallet.js", "/vendor/ccc.js"];

let browser;
before(async () => {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PROOFDESK_CHROME ? { executablePath: process.env.PROOFDESK_CHROME } : { channel: "chrome" }),
  });
});
after(async () => browser?.close());

async function fixture(t, { balance = 30000000000n, onTestnet = true, rejectSign = false, neverOpens = false, holdSign = false, submitFails = false } = {}) {
  const ctx = await browser.newContext({ offline: true, serviceWorkers: "block", viewport: { width: 1100, height: 920 } });
  const errors = [];
  const extra = [];
  const loaded = [];
  const stats = { claims: 0 };
  const page = await ctx.newPage();
  t.after(async () => {
    await ctx.close();
    assert.deepEqual(errors, [], "no app errors");
    assert.deepEqual(extra, [], "no requests outside the inert allowlist");
  });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await ctx.addInitScript(({ balance, onTestnet, rejectSign, neverOpens, holdSign, submitFails }) => {
    const gate = () => {
      let release;
      const promise = new Promise(ok => {release=ok;});
      return {promise,release};
    };
    const signGate = gate();
    if (!holdSign) signGate.release();
    window.paymentFixture = {
      gate, ready:gate(), signGate, prepared:false, starts:[], stops:0, opens:[], abandoned:[], signRequests:[], submitted:0, signed:0, sends:0, connects:0, listed:0, linksOpened:0,
      address:"ckt1-inert-address", balance:BigInt(balance), onTestnet, rejectSign, neverOpens, submitFails,
    };
  }, { balance: String(balance), onTestnet, rejectSign, neverOpens, holdSign, submitFails });
  await ctx.route("**/*", async r => {
    const req = r.request();
    const url = new URL(req.url());
    const reqPath = url.pathname;
    const complete = (body, contentType, status = 200, headers = {}) => r.fulfill({ status, body, contentType, headers });
    const json = (body, status) => complete(JSON.stringify(body), "application/json", status);
    if (url.origin === origin && req.method() === "GET") {
      loaded.push(reqPath);
      if (["/app", "/app/", "/app.html"].includes(reqPath)) {
        return complete(await readFile(new URL("../../web/app.html", import.meta.url)), "text/html", 200, {
          "cross-origin-opener-policy": "same-origin",
          "cross-origin-embedder-policy": "require-corp",
        });
      }
      if (stubs.has(reqPath)) return complete(stubs.get(reqPath), "text/javascript");
      if (staticPaths.has(reqPath)) {
        return complete(await readFile(new URL("../../web" + reqPath, import.meta.url)),
          reqPath.endsWith(".woff2") ? "font/woff2" : reqPath.endsWith(".css") ? "text/css" : "text/javascript");
      }
      if (reqPath === "/favicon.ico") return complete("", "text/plain", 204);
      if (reqPath === "/api/config") return json({ hubFeePpm: 0 });
      if (reqPath === "/api/demo-maintainer-key") return json({});
      if (reqPath === "/api/challenges") return json([]);
      if (reqPath === "/api/challenges/report-counter/file") return json({
        title: "Report counter", rule: "Use the singular for one report.", repo: "local-only",
        old_rev: "wording-example", price_shannons: price, maintainer_pubkey: key,
      });
      if (reqPath === "/api/challenges/report-counter/signature") return complete("browser mock only", "text/plain");
      if (reqPath === "/api/offers/wording-example") return json({
        meta: { challenge_id: "report-counter" }, offer_id: "wording-example", receipt_b64: "", invoice: "TEST-ONLY-A",
      });
      if (reqPath === "/api/health") return json({ can_carry: true });
    }
    if (url.origin === origin && reqPath === "/api/handoff" && req.method() === "POST") {
      stats.claims++;
      return json({ dump: "public UI mock" });
    }
    extra.push(req.method() + " " + req.url());
    return r.abort("blockedbyclient");
  });
  const fx = (expr) => page.evaluate(expr);
  const waiting = (expr, arg) => page.waitForFunction(expr, arg, { timeout: 3500 });
  const pay = page.getByRole("button", { name: /^Pay / });
  const setup = page.getByRole("button", { name: "Set up payment channel" });
  const fundButton = page.getByRole("button", { name: "Fund with my own wallet" });
  const progress = page.locator("#payment-progress");
  const status = page.getByRole("status").filter({ hasText: /wallet|Wallet|channel|CKB/ }).first();
  await page.goto(origin + review);
  await page.getByRole("heading", { name: "Review and pay" }).waitFor();
  return { page, stats, loaded, fx, waiting, pay, setup, fundButton, progress, status };
}

const sends = (fx) => fx(() => window.paymentFixture.sends);

test("the wallet option loads nothing until pressed and sits beside channel setup", async t => {
  const { page, loaded, fundButton, setup, pay } = await fixture(t);
  assert.equal(await setup.isEnabled(), true);
  assert.equal(await fundButton.isEnabled(), true);
  assert.equal(await pay.isDisabled(), true);
  assert.deepEqual(loaded.filter(p => walletFiles.includes(p)), [], "no wallet file before the press");
  await fundButton.dispatchEvent("click");
  assert.deepEqual(loaded.filter(p => walletFiles.includes(p)), [], "a synthetic click loads nothing");
  await fundButton.click();
  await page.getByRole("button", { name: "Test Wallet (CKB)" }).waitFor();
  assert.deepEqual(walletFiles.filter(p => !loaded.includes(p)), [], "the press loads the panel, the funding logic and the wallet library");
  assert.ok(await page.getByRole("button", { name: "Get Other Wallet" }).isVisible());
  assert.equal(await page.getByRole("button", { name: /JoyID/ }).count(), 0, "a popup wallet cannot answer a cross-origin isolated page");
  await page.getByRole("button", { name: "Get Other Wallet" }).click();
  await page.getByText("Wallet not ready: Other Wallet is not installed in this browser. Install it, then reload this page. Nothing was signed or paid.").waitFor();
  assert.equal(await page.evaluate(() => window.paymentFixture.linksOpened), 1);
});

test("a wallet-funded channel: amounts first, a separate sign press, Pay off until ready and then its own press", async t => {
  const { page, stats, fx, waiting, pay, setup, fundButton, progress } = await fixture(t, { holdSign: true });
  await fundButton.click();
  await page.getByRole("button", { name: "Test Wallet (CKB)" }).click();
  await page.getByText("Check the amounts. Signing funds a channel; it does not pay for this report.").waitFor();
  for (const text of ["ckt1-inert-address", "300 CKB", "200 CKB", "262 CKB (funding, a change cell and up to 1 CKB fee)"]) assert.ok(await page.getByText(text, { exact: true }).isVisible(), text);
  assert.deepEqual(await fx(() => window.paymentFixture.opens), [], "connecting opens nothing");
  const sign = page.getByRole("button", { name: "Sign and open a 200 CKB channel" });
  await sign.dispatchEvent("click");
  assert.deepEqual(await fx(() => window.paymentFixture.opens), [], "a synthetic click signs nothing");
  await sign.click();
  await page.getByText(/Waiting for your wallet to sign/).waitFor();
  assert.match(await progress.textContent(), /setting up.+no payment/i);
  assert.equal(await pay.isDisabled(), true);
  assert.equal(await setup.isDisabled(), true);
  assert.equal(await fx(() => localStorage.getItem("proofdesk.keys")), null, "no node keys before the wallet signs");
  await fx(() => window.paymentFixture.signGate.release());
  await page.getByText(/Channel opening/).waitFor();
  assert.equal(await pay.isDisabled(), true, "Pay stays off while the channel opens");
  const f = await fx(() => ({ ...window.paymentFixture, keys: localStorage.getItem("proofdesk.keys"), funder: localStorage.getItem("proofdesk.channel-funder"), pending: localStorage.getItem("proofdesk.wallet-keys") }));
  assert.deepEqual({ starts: f.starts, submitted: f.submitted, abandoned: f.abandoned, funder: f.funder, pending: f.pending }, { starts: ["scratch", "wallet"], submitted: 1, abandoned: [], funder: "wallet", pending: null });
  assert.deepEqual(f.opens, [{ amount: "0x4a817c800", lock: { inert: "inert-lock" }, shutdown: { inert: "inert-lock" }, deps: null }], "200 CKB, the wallet's lock funds and receives the close");
  assert.deepEqual(f.signRequests.map(r => [r.tx, r.fundingCodeHash]), [[{ inert: "unsigned" }, "inert-code-hash"]]);
  assert.ok(f.keys && f.keys === f.signRequests[0].pending, "the node keeps the keys it started with");
  await fx(() => window.paymentFixture.ready.release());
  await page.getByText(/^Ready\. Your channel to the Proofdesk hub is funded from your wallet/).waitFor();
  await waiting(() => !!document.querySelector(".pay .primary:enabled"));
  assert.match(await page.locator("#node-status").textContent(), /funded from your wallet/);
  assert.equal(await setup.isVisible(), false);
  assert.equal(stats.claims, 0, "no pool channel was claimed");
  assert.equal(await sends(fx), 0, "the channel being ready does not pay");
  await pay.click();
  await page.getByText(/Inert transport stub/).waitFor();
  assert.equal(await sends(fx), 1);
});

test("too little CKB on testnet: the shortfall is shown and nothing is signed", async t => {
  const { page, fx, pay, fundButton } = await fixture(t, { balance: 10000000000n });
  await fundButton.click();
  await page.getByRole("button", { name: "Test Wallet (CKB)" }).click();
  await page.getByText("Too little CKB: this wallet has 100 CKB on CKB testnet and needs at least 262 CKB. Nothing was signed or paid.").waitFor();
  assert.equal(await page.getByRole("button", { name: /^Sign and open/ }).count(), 0);
  assert.ok(await page.getByRole("link", { name: "Get testnet CKB from the Nervos faucet" }).isVisible());
  assert.deepEqual(await fx(() => window.paymentFixture.opens), []);
  assert.equal(await pay.isDisabled(), true);
  assert.equal(await sends(fx), 0);
});

test("a wallet on the wrong network is refused before anything is read or signed", async t => {
  const { page, fx, pay, fundButton } = await fixture(t, { onTestnet: false });
  await fundButton.click();
  await page.getByRole("button", { name: "Test Wallet (CKB)" }).click();
  await page.getByText("Wallet not ready: Test Wallet is not connected on CKB testnet. Switch it to CKB testnet and try again. Nothing was signed or paid.").waitFor();
  assert.ok(await page.getByRole("button", { name: "Choose a wallet again" }).isVisible());
  assert.deepEqual(await fx(() => window.paymentFixture.opens), []);
  assert.equal(await pay.isDisabled(), true);
});

test("a rejected signature opens nothing, keeps no keys and leaves sponsored setup working", async t => {
  const { page, stats, fx, waiting, pay, setup, fundButton } = await fixture(t, { rejectSign: true });
  await fundButton.click();
  await page.getByRole("button", { name: "Test Wallet (CKB)" }).click();
  await page.getByRole("button", { name: "Sign and open a 200 CKB channel" }).click();
  await page.getByText("No channel was opened: User rejected the request. Nothing was paid.").waitFor();
  await waiting(() => window.paymentFixture.starts.length === 3);
  assert.deepEqual(await fx(() => ({ starts: window.paymentFixture.starts, stops: window.paymentFixture.stops, submitted: window.paymentFixture.submitted, keys: localStorage.getItem("proofdesk.keys"), funder: localStorage.getItem("proofdesk.channel-funder") })),
    { starts: ["scratch", "wallet", "scratch"], stops: 2, submitted: 0, keys: null, funder: null });
  assert.deepEqual(await fx(() => window.paymentFixture.abandoned), ["fake-channel"], "the half-open channel is abandoned");
  assert.equal(await pay.isDisabled(), true);
  await waiting(() => !document.querySelector(".payment-buttons button:not(.primary)").disabled);
  await setup.click();
  await fx(() => window.paymentFixture.ready.release());
  await waiting(() => !!document.querySelector(".pay .primary:enabled"));
  assert.equal(stats.claims, 1);
  assert.match(await page.locator("#node-status").textContent(), /funded by the operator/);
  assert.equal(await sends(fx), 0);
});

test("a channel slow to open keeps Pay off, sends nothing, and the panel says Ready once it opens", async t => {
  const { page, fx, pay, fundButton, progress } = await fixture(t, { neverOpens: true });
  await page.clock.install();
  await fundButton.click();
  await page.getByRole("button", { name: "Test Wallet (CKB)" }).click();
  await page.getByRole("button", { name: "Sign and open a 200 CKB channel" }).click();
  await page.getByText(/^The funding transaction was sent, but the channel is not ready yet \(the channel is not usable: no ready channel\)/).waitFor();
  await page.clock.runFor(15000);
  assert.equal(await pay.isDisabled(), true);
  assert.match(await progress.textContent(), /Waiting for your payment channel to be ready/);
  assert.equal(await sends(fx), 0);
  await fx(() => { window.paymentFixture.neverOpens = false; window.paymentFixture.ready.release(); });
  await page.clock.runFor(7000);
  await page.getByText(/^Ready\. Your channel to the Proofdesk hub is funded from your wallet/).waitFor();
  assert.equal(await pay.isEnabled(), true);
  assert.equal(await sends(fx), 0, "the channel opening does not pay");
});

test("a submit that fails after signing keeps the node keys, says what happened and sends nothing", async t => {
  const { page, stats, fx, pay, setup, fundButton } = await fixture(t, { submitFails: true });
  await fundButton.click();
  await page.getByRole("button", { name: "Test Wallet (CKB)" }).click();
  await page.getByRole("button", { name: "Sign and open a 200 CKB channel" }).click();
  await page.getByText(/^Your wallet signed the funding, but your node could not hand it to the network \(submit refused\)\. This browser keeps the channel's node keys/).waitFor();
  const f = await fx(() => ({ keys: localStorage.getItem("proofdesk.keys"), funder: localStorage.getItem("proofdesk.channel-funder"), pending: window.paymentFixture.signRequests[0].pending, abandoned: window.paymentFixture.abandoned }));
  assert.ok(f.keys && f.keys === f.pending, "the keys that may control the funding are kept");
  assert.deepEqual([f.funder, f.abandoned], ["wallet", []]);
  assert.equal(await page.getByRole("button", { name: /^Sign and open/ }).isVisible(), false, "no second signature is asked for");
  assert.equal(await setup.isVisible(), false);
  assert.equal(await pay.isDisabled(), true);
  assert.equal(stats.claims, 0);
  assert.equal(await sends(fx), 0);
});
