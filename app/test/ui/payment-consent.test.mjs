import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after, before } from "node:test";
import { chromium } from "../../node_modules/playwright-core/index.mjs";

// The real review page, buttons, state machine and browser storage. All verification,
// channels and payments are inert doubles. Nothing is signed, decrypted, sent or replayed.
const origin = "https://proofdesk-ui.invalid";
const review = "/#/o/report-counter/wording-example";
const price = "100000000";
const key = "test-marker";
const check = `const row = {id:"test", label:"Sample", ok:true, detail:"Browser mock only"};
  export const checkChallenge=()=>[row], checkSignature=()=>[row], checkReceipt=()=>[row], checkJournal=()=>[row];
  export const checkInvoice=()=>[row], allPass=()=>true;
  export const invoiceFields=()=>({paymentHash:"fixed-mock-hash",payee:"test-receiver"});`;
const node = `const f=window.paymentFixture;
  export const hasNodeState=()=>f.prepared, isNotFound=()=>true;
  export class BuyerNode {
    async start() {}
    async stop() {}
    async parseInvoice(placeholder) {
      if (!placeholder.startsWith("TEST-ONLY-")) throw Error("not a fixture");
      return {};
    }
    async connectHub() {}
    async hubConnected() {return f.connected;}
    async waitUsable() {await f.ready.promise; return {spendable:200000000n};}
    async status() {f.polls++; return {connected:f.connected,channels:f.connected?1:0,spendable:200000000n};}
    async hubChannels() {
      f.reads++;
      if (f.balance) await f.balance.promise;
      if (!f.connected || !f.channelListed) return [];
      return [{enabled:true,state:{state_name:"ChannelReady"},local_balance:"200000000",channel_id:"fake-channel"}];
    }
    async sendPayment(placeholder) {
      if (!placeholder.startsWith("TEST-ONLY-")) throw Error("not a fixture");
      f.sends++;
      f.recordedBeforeSend=localStorage.getItem("proofdesk.purchase.wording-example")!==null;
      return {payment_hash:"fixed-mock-hash",status:"Failed",failed_error:"Inert transport stub"};
    }
    async getPayment() {throw Error("no simulated payment");}
  }`;
const stubs = new Map([
  ["/js/checks.js", check],
  ["/js/node.js", node],
  ["/js/keys.js", `export const keyFor=()=>({pubkey:"${key}",held:true,kind:"mock"}), myKey=()=>null, myChallenges=()=>[], isVisitorId=()=>false;`],
  ["/js/state-transfer.js", 'export const importState=async dump=>{if(dump!=="public UI mock") throw Error("not a fixture");window.paymentFixture.prepared=true;};'],
  ["/js/verifier.js", `export const loadVerifier=async()=>{}, verifyReceipt=()=>({}), verifyChallengeSignature=()=>({});
    const unused=()=>{throw Error("not part of this test");};
    export {unused as openReport,unused as replay,unused as signChallenge};`],
  ["/js/v2.js", 'export const initV2=()=>({maintainerScreen(){const main=document.querySelector("main");main.textContent="Other screen";}});'],
  ["/js/kit.js", 'export const downloadKit=()=>{throw Error("not part of this test");};'],
  ["/js/regression.js", 'export const regressionTest=()=>{throw Error("not part of this test");};'],
]);
const staticPaths = new Set(["/css/proofdesk.css", "/js/app.js", "/js/route.js", "/js/util.js", "/js/purchases.js"]);

let browser;
before(async () => {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PROOFDESK_CHROME ? { executablePath: process.env.PROOFDESK_CHROME } : { channel: "chrome" }),
  });
});
after(async () => browser?.close());

function defer() {
  let resolve;
  const promise = new Promise((ok) => {resolve=ok;});
  return {promise,resolve};
}

async function fixture(t, options = {}) {
  const { mobile = false, ...controls } = options;
  const ctx = await browser.newContext({
    offline: true,
    serviceWorkers: "block",
    viewport: mobile ? {width:375,height:812} : {width:1100,height:850},
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  const errors = [];
  const extra = [];
  const stats = {claims:0, offerReads:0, recheck:null, claimFails:false, changed:false, ...controls};
  const page = await ctx.newPage();
  t.after(async () => {
    await ctx.close();
    assert.deepEqual(errors, [], "no app errors");
    assert.deepEqual(extra, [], "no requests outside the inert allowlist");
  });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await ctx.addInitScript(() => {
    const gate = () => {
      let release;
      const promise = new Promise(ok => {release=ok;});
      return {promise,release};
    };
    window.paymentFixture = {
      gate, ready:gate(), balance:null, prepared:false, connected:true, channelListed:true,
      reads:0, polls:0, sends:0, recordedBeforeSend:false,
    };
  });
  await ctx.route("**/*", async r => {
    const req = r.request();
    const url = new URL(req.url());
    const reqPath = url.pathname;
    const complete = (body, contentType, status = 200, headers = {}) => r.fulfill({ status, body, contentType, headers });
    const json = (body, status) => complete(JSON.stringify(body), "application/json", status);
    if (url.origin === origin && req.method() === "GET") {
      if (reqPath === "/") {
        return complete(await readFile(new URL("../../web/index.html", import.meta.url)), "text/html", 200, {
          "cross-origin-opener-policy": "same-origin",
          "cross-origin-embedder-policy": "require-corp",
        });
      }
      if (stubs.has(reqPath)) return complete(stubs.get(reqPath), "text/javascript");
      if (staticPaths.has(reqPath)) {
        return complete(await readFile(new URL("../../web" + reqPath, import.meta.url)),
          reqPath.startsWith("/css/") ? "text/css" : "text/javascript");
      }
      if (reqPath === "/favicon.ico") return complete("", "text/plain", 204);
      if (reqPath === "/api/config") return json({hubFeePpm:0});
      if (reqPath === "/api/demo-maintainer-key") return json({});
      if (reqPath === "/api/challenges/report-counter/file") return json({
        title:"Report counter", rule:"Use the singular for one report.", repo:"local-only",
        old_rev:"wording-example", price_shannons:price, maintainer_pubkey:key,
      });
      if (reqPath === "/api/challenges/report-counter/signature") return complete("browser mock only", "text/plain");
      if (reqPath === "/api/offers/wording-example") {
        stats.offerReads++;
        if (stats.offerReads > 1 && stats.recheck) await stats.recheck.promise;
        return json({
          meta:{challenge_id:"report-counter"}, offer_id:"wording-example",
          receipt_b64:"", invoice:stats.changed ? "TEST-ONLY-B" : "TEST-ONLY-A",
        });
      }
      if (reqPath === "/api/health") return json({can_carry:true});
    }
    if (url.origin === origin && reqPath === "/api/handoff" && req.method() === "POST") {
      stats.claims++;
      return stats.claimFails ? json({error:"inert test pool is empty"},503) : json({dump:"public UI mock"});
    }
    extra.push(req.method() + " " + req.url());
    return r.abort("blockedbyclient");
  });
  t.after(() => {stats.recheck?.resolve();});
  const waiting = (expr,arg) => page.waitForFunction(expr,arg,{timeout:3500});
  const pay = page.getByRole("button",{name:/^Pay /});
  const setup = page.getByRole("button",{name:"Set up payment channel"});
  const progress = page.locator("#payment-progress");
  const signals = () => page.evaluate(() => ({
    sends:window.paymentFixture.sends,
    records:Object.keys(localStorage).filter(k=>k.startsWith("proofdesk.purchase.")).length,
  }));
  const ready = async () => {
    await page.evaluate(() => window.paymentFixture.ready.release());
    await waiting(() => !!document.querySelector(".pay .primary:enabled"));
  };
  await page.goto(origin+review);
  await page.getByRole("heading",{name:"Review and pay"}).waitFor();
  return {page,stats,waiting,pay,setup,progress,signals,ready};
}

test("the pay control is natively disabled and does not reserve anything until separate setup", async t => {
  const {page,stats,pay,setup,progress,signals,ready}=await fixture(t,{mobile:true});
  assert.equal(await pay.evaluate(el=>el.disabled),true);
  assert.equal(await setup.isEnabled(),true);
  assert.match(await progress.textContent(),/does not pay/i);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  const target=await pay.boundingBox();
  assert.ok(target.height>=44 && target.width>=44);
  await page.touchscreen.tap(target.x+4,target.y+4);
  await page.getByText("Full signed rule",{exact:true}).tap();
  assert.equal(stats.claims,0);
  await setup.tap();
  assert.match(await progress.textContent(),/setting up.+no payment/i);
  assert.equal(await setup.isDisabled(),true);
  assert.equal(await pay.evaluate(el=>el.disabled),true);
  assert.deepEqual(await signals(),{sends:0,records:0});
  assert.equal(stats.claims,1);
  await ready();
  assert.equal(await setup.isVisible(),false);
  assert.deepEqual(await signals(),{sends:0,records:0});
  await pay.tap();
  await page.getByText(/Inert transport stub/).waitFor();
  assert.deepEqual(await signals(),{sends:1,records:1});
  assert.equal(await page.evaluate(() => window.paymentFixture.recordedBeforeSend),true);
});

test("setup is retryable without spending or locking the pay control on an empty pool", async t => {
  const {stats,pay,setup,progress,signals,ready}=await fixture(t,{claimFails:true});
  await setup.click();
  await progress.filter({hasText:/No pre-opened payment channel/}).waitFor();
  assert.equal(await pay.isDisabled(),true);
  assert.equal(await setup.isEnabled(),true);
  stats.claimFails=false;
  await setup.click();
  await ready();
  assert.equal(stats.claims,2);
  assert.deepEqual(await signals(),{sends:0,records:0});
});

test("holding Enter through readiness cannot pay; a fresh key activation can", async t => {
  const {page,pay,setup,signals,ready}=await fixture(t);
  await setup.focus();
  await page.keyboard.down("Enter");
  await ready();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.deepEqual(await signals(),{sends:0,records:0});
  await pay.focus();
  await page.keyboard.press("Space");
  await page.getByText(/Inert transport stub/).waitFor();
  assert.deepEqual(await signals(),{sends:1,records:1});
});

test("only a real activation on the enabled pay button can start a check", async t => {
  const {stats,pay,setup,signals,ready}=await fixture(t);
  await setup.click();
  await ready();
  await pay.dispatchEvent("click");
  assert.equal(stats.offerReads,1);
  assert.deepEqual(await signals(),{sends:0,records:0});
});

test("rapid repeat activations during a check create exactly one intent and one call", async t => {
  const {page,stats,pay,setup,signals,ready}=await fixture(t);
  await setup.click();
  await ready();
  const gate = stats.recheck = defer();
  await pay.scrollIntoViewIfNeeded();
  const p = await pay.boundingBox();
  const checking = page.waitForRequest(origin+"/api/offers/wording-example");
  await page.mouse.click(p.x+5,p.y+5);
  await checking;
  assert.equal(await pay.isDisabled(),true);
  await page.mouse.dblclick(p.x+5,p.y+5);
  assert.deepEqual(await signals(),{sends:0,records:0});
  gate.resolve();
  await page.getByText(/Inert transport stub/).waitFor();
  assert.equal(stats.offerReads,2);
  assert.deepEqual(await signals(),{sends:1,records:1});
});

test("navigating away while an offer is rechecked abandons that click", async t => {
  const {page,stats,pay,setup,signals,ready}=await fixture(t);
  await setup.click();
  await ready();
  const gate = stats.recheck = defer();
  const checking = page.waitForRequest(origin+"/api/offers/wording-example");
  await pay.click();
  await checking;
  await page.evaluate(() => {location.hash="#/maintainer";});
  await page.getByText("Other screen",{exact:true}).waitFor();
  const finished = page.waitForResponse(origin+"/api/offers/wording-example");
  gate.resolve();
  await finished;
  // Wait for that asynchronous check to return before asserting that it did not send.
  await page.waitForFunction(() => window.proofdesk.state.view > 1 && performance.getEntriesByName("proofdesk-checksRepeated").length > 0);
  assert.deepEqual(await signals(),{sends:0,records:0});
});

test("losing a ready channel during confirmation requires fresh review, even if it recovers", async t => {
  const {page,stats,pay,setup,waiting,signals,ready,progress}=await fixture(t);
  await page.clock.install();
  await setup.click();
  await ready();
  const gate = stats.recheck = defer();
  const checking = page.waitForRequest(origin+"/api/offers/wording-example");
  await pay.click();
  await checking;
  await page.evaluate(() => {window.paymentFixture.connected=false;});
  await page.clock.runFor(5000);
  await waiting(() => !window.proofdesk.state.usable);
  await page.evaluate(() => {window.paymentFixture.connected=true;});
  await page.clock.runFor(5000);
  await waiting(() => window.proofdesk.state.usable);
  gate.resolve();
  await progress.filter({hasText:/channel changed/i}).waitFor();
  assert.deepEqual(await signals(),{sends:0,records:0});
});

test("declines the send when a fresh channel lookup finds no eligible balance", async t => {
  const {page,pay,setup,signals,ready,progress}=await fixture(t);
  await setup.click();
  await ready();
  await page.evaluate(() => {window.paymentFixture.channelListed=false;});
  await pay.click();
  await progress.filter({hasText:/ready channel.*confirmed/i}).waitFor();
  assert.deepEqual(await signals(),{sends:0,records:0});
});

test("declines a change to the terms during confirmation", async t => {
  const {stats,pay,setup,signals,ready,progress}=await fixture(t);
  await setup.click();
  await ready();
  stats.changed=true;
  await pay.click();
  await progress.filter({hasText:/offer changed since you checked it/i}).waitFor();
  assert.deepEqual(await signals(),{sends:0,records:0});
});


test("a click cannot survive navigation during the last balance check", async t => {
  const {page,pay,setup,signals,ready,waiting}=await fixture(t);
  await setup.click();
  await ready();
  await page.evaluate(() => {window.paymentFixture.balance=window.paymentFixture.gate();});
  await pay.click();
  await waiting(() => window.paymentFixture.reads===1);
  await page.evaluate(() => {location.hash="#/maintainer";});
  await page.getByText("Other screen",{exact:true}).waitFor();
  await page.evaluate(() => window.paymentFixture.balance.release());
  await waiting(() => performance.getEntriesByName("proofdesk-buyerBalanceRead").length>0);
  assert.deepEqual(await signals(),{sends:0,records:0});
});
