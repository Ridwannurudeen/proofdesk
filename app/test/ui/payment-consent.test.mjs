import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { chromium } from "../../node_modules/playwright-core/index.mjs";

// The real review page, buttons, state machine and browser storage. All verification,
// channels and payments are inert doubles. Nothing is signed, decrypted, sent or replayed.
const origin = "https://proofdesk-ui.invalid";
const review = "/app#/o/report-counter/wording-example";
const price = "100000000";
const key = "test-marker";
const check = `const rows=(...ids)=>ids.filter(id=>id!==window.paymentFixture.omitCheck).map(id=>({
  id,label:"Sample: "+id,ok:true,detail:"Browser mock only"}));
  export const checkChallenge=()=>rows("challenge_id","challenge_network"), checkSignature=()=>rows("signature");
  export const checkReceipt=()=>rows("receipt"), checkJournal=()=>rows("challenge","maintainer");
  export const checkInvoice=()=>rows("udt","duplicates","hash_algorithm","payment_hash","amount","payee","network","expiry");
  export const allPass=rs=>rs.length>0&&rs.every(r=>r.ok);
  export const invoiceFields=()=>({paymentHash:"fixed-mock-hash",payee:"test-receiver"});
  export const PAY_MARGIN_MS=5*60000;`;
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
    async getPayment() {f.statusReads++;return {status:"Failed",failed_error:"Mock terminal status"};}
  }`;
const stubs = new Map([
  ["/js/checks.js", check],
  ["/js/node.js", node],
  ["/js/keys.js", `export const keyFor=()=>({pubkey:"${key}",held:true,kind:"mock"}), myKey=()=>null, myChallenges=()=>[], isVisitorId=()=>false;`],
  ["/js/state-transfer.js", 'export const importState=async dump=>{if(dump!=="public UI mock") throw Error("not a fixture");window.paymentFixture.prepared=true;};'],
  ["/js/verifier.js", `export const loadVerifier=async()=>{window.paymentFixture.verifying=(window.paymentFixture.verifying??0)+1;}, verifyReceipt=()=>({}), verifyChallengeSignature=()=>({});
    const unused=()=>{throw Error("not part of this test");};
    export {unused as openReport,unused as replay,unused as signChallenge};`],
  ["/js/v2.js", 'export const initV2=()=>({maintainerScreen(){const main=document.querySelector("main");main.textContent="Other screen";}});'],
  ["/js/kit.js", 'export const downloadKit=()=>{throw Error("not part of this test");};'],
  ["/js/regression.js", 'export const regressionTest=()=>{throw Error("not part of this test");};'],
]);
const staticPaths = new Set(["/css/proofdesk.css", "/css/review-desk.css", "/css/landing.css", "/css/fonts/Newsreader-Latin-Regular.woff2", "/js/landing.js", "/js/release-qa.js", "/css/fonts/PublicSans-Regular.woff2", "/css/fonts/PublicSans-SemiBold.woff2", "/js/app.js", "/js/route.js", "/js/util.js", "/js/purchases.js", "/js/rehearsal.js", "/css/rehearsal.css"]);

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
  const { mobile = false, width = mobile ? 375 : 1100, homepage = false, entry = null, omitCheck = null, previousIntent = false, blockSampleCrypto = false, reducedMotion = "reduce", badSampleSignature = false, holdSampleVerify = false, ...controls } = options;
  const ctx = await browser.newContext({
    offline: true,
    serviceWorkers: "block",
    viewport: {width,height:mobile ? 812 : 920},
    hasTouch: mobile,
    reducedMotion,
  });
  const errors = [];
  const extra = [];
  const stats = {claims:0, offerReads:0, nodeLoads:0, apiReads:0, appLoads:0, recheck:null, claimFails:false, changed:false, ...controls};
  const page = await ctx.newPage();
  t.after(async () => {
    await ctx.close();
    assert.deepEqual(errors, [], "no app errors");
    assert.deepEqual(extra, [], "no requests outside the inert allowlist");
  });
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await ctx.addInitScript(({omitted,existing,blockCrypto,badSignature,holdVerify}) => {
    if (blockCrypto) crypto.subtle.importKey=async()=>{throw Error("sample algorithm unavailable");};
    const gate = () => {
      let release;
      const promise = new Promise(ok => {release=ok;});
      return {promise,release};
    };
    if (badSignature || holdVerify) {
      const verify = crypto.subtle.verify.bind(crypto.subtle);
      window.sampleVerifyGate = gate();
      crypto.subtle.verify = async (algorithm, key, signature, data) => {
        if (holdVerify) await window.sampleVerifyGate.promise;
        const bytes = new Uint8Array(signature);
        if (badSignature) bytes[0] ^= 1;
        return verify(algorithm, key, bytes, data);
      };
    }
    window.paymentFixture = {
      gate, ready:gate(), balance:null, prepared:existing, connected:true, channelListed:true,
      reads:0, statusReads:0, polls:0, sends:0, recordedBeforeSend:false, omitCheck:omitted,
    };
    if (existing) localStorage.setItem("proofdesk.purchase.previous-wording-example",JSON.stringify({
      offer_id:"previous-wording-example",challenge_id:"report-counter",
      payment_hash:"prior-inert-hash",state:"intent",created_at:"2026-01-01T12:00:00.000Z",
    }));
  },{omitted:omitCheck,existing:previousIntent,blockCrypto:blockSampleCrypto,badSignature:badSampleSignature,holdVerify:holdSampleVerify});
  await ctx.route("**/*", async r => {
    const req = r.request();
    const url = new URL(req.url());
    const reqPath = url.pathname;
    const complete = (body, contentType, status = 200, headers = {}) => r.fulfill({ status, body, contentType, headers });
    const json = (body, status) => complete(JSON.stringify(body), "application/json", status);
    if (url.origin === origin && req.method() === "GET") {
      if (["/","/index.html","/app","/app/","/app.html","/rehearsal.html"].includes(reqPath)) {
        const name = reqPath.startsWith("/app") ? "app.html" : reqPath === "/rehearsal.html" ? "rehearsal.html" : "index.html";
        return complete(await readFile(new URL("../../web/" + name, import.meta.url)), "text/html", 200, {
          "cross-origin-opener-policy": "same-origin",
          "cross-origin-embedder-policy": "require-corp",
        });
      }
      if (reqPath === "/js/node.js") stats.nodeLoads++;
      if (reqPath === "/js/app.js") stats.appLoads++;
      if (reqPath.startsWith("/api/")) stats.apiReads++;
      if (stubs.has(reqPath)) return complete(stubs.get(reqPath), "text/javascript");
      if (staticPaths.has(reqPath)) {
        return complete(await readFile(new URL("../../web" + reqPath, import.meta.url)),
          reqPath.endsWith(".woff2") ? "font/woff2" : reqPath.endsWith(".css") ? "text/css" : "text/javascript");
      }
      if (reqPath === "/favicon.ico") return complete("", "text/plain", 204);
      if (reqPath === "/api/config") return json({hubFeePpm:0});
      if (reqPath === "/api/demo-maintainer-key") return json({});
      if (reqPath === "/api/challenges") return json([]);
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
  await page.goto(origin+(entry??(homepage?"/app":review)));
  if (!homepage && !entry) await page.getByRole("heading",{name:"Review and pay"}).waitFor();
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
  assert.equal(await page.locator(".node-status .dot").evaluate(el => getComputedStyle(el).animationName),"none");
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
  const checking = page.waitForRequest(origin+"/api/offers/wording-example?fresh=1");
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
  const checking = page.waitForRequest(origin+"/api/offers/wording-example?fresh=1");
  await pay.click();
  await checking;
  await page.evaluate(() => {location.hash="#/maintainer";});
  await page.getByText("Other screen",{exact:true}).waitFor();
  const finished = page.waitForResponse(origin+"/api/offers/wording-example?fresh=1");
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
  const checking = page.waitForRequest(origin+"/api/offers/wording-example?fresh=1");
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

async function reviewLayout(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  for (const el of await page.locator(".work-desk button:visible, .payment-buttons button:visible").all()) {
    const rect = await el.boundingBox();
    assert.ok(rect && rect.height >= 44 && rect.width >= 44);
  }
}
async function snap(page, name) {
  if (process.env.PROOFDESK_REVIEW_DIR) {
    // The local screenshots never stand in for hosted evidence.
    await page.evaluate(() => {
      const mark = document.createElement("p");
      mark.id = "preview-capture-only";
      mark.textContent = "Local UI preview · simulated data";
      mark.style.cssText = "margin:0;padding:4px 8px;text-align:center;background:#234b32;color:#fff;font:600 12px/1.35 system-ui";
      document.body.prepend(mark);
    });
    try {
      if (name === "review-375") await page.setViewportSize({width:375,height:1024});
      await page.screenshot({path:path.join(process.env.PROOFDESK_REVIEW_DIR,name+".png"),fullPage:false});
    } finally {
      if (name === "review-375") await page.setViewportSize({width:375,height:812});
      await page.locator("#preview-capture-only").evaluate(mark => mark.remove());
    }
  }
}

test("the work desk checks actual sample evidence without a channel, at all three widths", async t => {
  for (const width of [320,375,1440]) {
    const {page,stats,signals} = await fixture(t,{width,mobile:width<500,homepage:true});
    const desk = page.getByRole("region",{name:"Release summary counter"});
    await desk.getByText("Practice case · simulated issue",{exact:true}).waitFor();
    await desk.getByText("Use the singular only for one report.",{exact:true}).waitFor();
    await page.getByRole("region",{name:"Testnet catalogue"}).getByText(/No new sealed report/).waitFor();
    const action = desk.getByRole("button",{name:"Check sample evidence"});
    const standalone = desk.getByRole("link",{name:"Open standalone practice"});
    const status = page.locator("#qa-check-status");
    const table = desk.getByRole("table",{name:"Release counter comparison"});
    assert.equal(await standalone.getAttribute("href"),"/rehearsal.html");
    assert.equal(await action.isEnabled(),true);
    assert.equal(await table.getByText("Not run",{exact:true}).count(),6);
    assert.equal(await table.locator("[data-match]").count(),0);
    const rect = await action.boundingBox();
    assert.ok(rect && rect.y+rect.height<=(width<500?812:920), "primary action in the first viewport");
    await reviewLayout(page);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => [...document.fonts].some(f=>f.family==="Public Sans" && f.status==="loaded")),true);
    assert.equal(stats.nodeLoads,0,"no Fiber node module on a fresh catalogue");
    assert.equal(await page.evaluate(() => window.paymentFixture.verifying??0),0,"no offer verifier initialization");
    if (width!==320) await snap(page,"desk-start-"+width);
    if (width<500) await action.tap();
    else {
      await action.focus();
      assert.equal(await action.evaluate(e=>document.activeElement===e),true);
      await page.keyboard.press("Enter");
    }
    await status.filter({hasText:"Sample signature verified. Original 2/3, revised 3/3."}).waitFor();
    await desk.getByText("Original 2/3 · Revised 3/3",{exact:true}).waitFor();
    if (width===1440) assert.equal(await desk.getByRole("button",{name:"Check sample again"}).evaluate(el=>document.activeElement===el),true);
    assert.equal(await table.locator("[data-match=false]").innerText(),"1 reports");
    assert.equal(await table.locator("[data-match=true]").count(),5);
    await reviewLayout(page);
    if (width!==320) await snap(page,"desk-verified-"+width);
    await standalone.click();
    await page.getByRole("heading",{name:/Check a one-letter fix/}).waitFor();
    assert.equal(stats.claims,0);
    assert.deepEqual(await signals(),{sends:0,records:0});
  }
});

test("the work desk never displays a verified result if the signature cannot be checked", async t => {
  const {page,signals} = await fixture(t,{homepage:true,blockSampleCrypto:true});
  const desk = page.getByRole("region",{name:"Release summary counter"});
  await desk.getByRole("button",{name:"Check sample evidence"}).click();
  await desk.getByText("The signature could not be checked in this browser.",{exact:true}).waitFor();
  assert.equal(await desk.getByText("Sample signature verified",{exact:true}).count(),0);
  assert.equal(await desk.locator("[data-match]").count(),0);
  assert.deepEqual(await signals(),{sends:0,records:0});
});
test("the payment review shows the bounty, fee cap and maximum together on phone and desktop", async t => {
  for (const width of [320,375,1440]) {
    const {page,setup,pay,ready,signals} = await fixture(t,{width,mobile:width<500});
    const evidence = page.getByRole("region",{name:"Evidence review"});
    assert.equal(await evidence.locator(".review-rule").innerText(),"Use the singular for one report.");
    await evidence.getByRole("list",{name:"Verification summary"}).waitFor();
    const payment = page.getByRole("region",{name:"Payment review"});
    const terms=payment.getByRole("region",{name:"Payment terms"});
    assert.match(await terms.innerText(),/Report bounty\s+1 CKB/);
    assert.match(await terms.innerText(),/Routing fee cap\s+0\.005 CKB/);
    assert.match(await terms.innerText(),/Maximum payment\s+1\.005 CKB/);
    assert.match(await terms.innerText(),/Sponsored testnet CKB/);
    assert.equal(await pay.isDisabled(),true);
    await reviewLayout(page);
    if(width!==320)await snap(page,"review-"+width);
    await setup.click();
    await ready();
    assert.deepEqual(await signals(),{sends:0,records:0});
    assert.equal(await pay.isEnabled(),true);
    await reviewLayout(page);
  }
});

test("a missing required check does not get a verified badge, setup or payment", async t => {
  const {page,pay,setup,signals,stats} = await fixture(t,{omitCheck:"payee"});
  const section = page.getByRole("list",{name:"Verification summary"});
  const incomplete=section.locator("li").filter({hasText:"Invoice terms"});
  assert.match(await incomplete.innerText(),/Not verified/i);
  assert.equal(await pay.isDisabled(),true);
  assert.equal(await setup.isVisible(),false);
  assert.equal(stats.claims,0);
  assert.deepEqual(await signals(),{sends:0,records:0});
});

test("the lightweight home still resumes an existing intent without resending", async t => {
  const {waiting,stats,signals} = await fixture(t,{homepage:true,previousIntent:true});
  await waiting(() => JSON.parse(localStorage.getItem("proofdesk.purchase.previous-wording-example")).state==="failed");
  assert.equal(stats.nodeLoads,1);
  assert.equal(stats.claims,0);
  assert.deepEqual(await signals(),{sends:0,records:1});
});

test("the public landing page explains the product and checks the public sample without app startup", async t => {
  for (const width of [320,375,1440]) {
    const {page,stats,signals} = await fixture(t,{width,mobile:width<500,entry:"/"});
    await page.getByText("Fiber's tutorials let you pay blind for a file, or pay after a middleman checks it.",{exact:true}).waitFor();
    await page.getByRole("heading",{level:1,name:"Proofdesk lets you check it yourself, unseen, then pay."}).waitFor();
    await page.getByText(/On 18 December 2026 an automated check bought reports on the hosted testnet site/).waitFor();
    await page.getByText("A payment interrupted by closing the tab can stay in flight. Keep the tab open until the report opens.",{exact:true}).waitFor({state:"attached"});
    assert.equal(await page.getByText(/A separate lab run used two native Fiber nodes/).count(),0);
    assert.equal(await page.getByText(/a successful Fiber payment supplies the key/i).count(),0);
    assert.equal(await page.getByText(/release leads?|\bfund(?:ing)?\b|regression/i).count(),0);
    const reportCta = page.getByRole("link",{name:"Open the sealed Molecule report"});
    assert.equal(await reportCta.getAttribute("href"),"/app#/c/molecule-117");
    const reportBox = await reportCta.boundingBox();
    assert.ok(reportBox && reportBox.height>=44 && reportBox.y+reportBox.height<=(width<500?812:920));
    const headlineFont = await page.evaluate(async () => (await document.fonts.load('400 40px "Newsreader"')).some(font => font.status === "loaded"));
    assert.equal(headlineFont,true);
    const mainCta = page.getByRole("link",{name:"Open the work desk"});
    assert.equal(await mainCta.getAttribute("href"),"/app");
    const cta = await mainCta.boundingBox();
    assert.ok(cta && cta.height>=44 && cta.y+cta.height<=(width<500?812:920));
    const sample = page.getByRole("region",{name:"Inventory export undercounts stock"});
    await sample.getByText("Preview outputs. The fixture has not been checked.").waitFor();
    assert.equal(await sample.locator("#exhibit-results").isVisible(),false);
    assert.equal(await sample.getByText("9 units missing",{exact:true}).isVisible(),true);
    assert.equal(await sample.locator("[data-match]").count(),0);
    const verify = sample.getByRole("button",{name:"Verify the sample"});
    // The offline sample now sits below the real purchase flow, so only its target size is pinned here.
    await verify.scrollIntoViewIfNeeded();
    const verifyBox = await verify.boundingBox();
    assert.ok(verifyBox && verifyBox.height>=44);
    await page.waitForLoadState("networkidle");
    assert.equal(stats.nodeLoads,0); assert.equal(stats.appLoads,0); assert.equal(stats.apiReads,0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if (width!==320) await snap(page,"landing-"+width);
    if(width<500) await verify.tap(); else { await verify.focus(); await page.keyboard.press("Enter"); }
    await sample.getByText("Sample signature verified against the included public key.",{exact:true}).waitFor();
    await sample.getByText("Old export misses 9 units and passes 1 of 3 checks. Fixed export passes 3 of 3.",{exact:true}).waitFor();
    assert.equal(await sample.locator("#exhibit-results").isVisible(),true);
    assert.deepEqual(await sample.locator("[data-match=false]").allTextContents(),["2","19"]);
    assert.deepEqual(await sample.getByRole("row",{name:/^Units exported/}).getByRole("cell").allTextContents(),["28","19","28"]);
    assert.equal(stats.claims,0); assert.equal(stats.nodeLoads,0); assert.equal(stats.appLoads,0); assert.equal(stats.apiReads,0);
    assert.deepEqual(await signals(),{sends:0,records:0});
    if (width===1440) {
      assert.equal(await sample.getByRole("button",{name:"Verify again"}).evaluate(el=>el===document.activeElement),true);
      await snap(page,"landing-checked-1440");
    }
    if (width===375) await snap(page,"landing-checked-375");
    await mainCta.click();
    await page.getByRole("heading",{name:"Release summary counter",level:1}).waitFor();
    assert.equal(new URL(page.url()).pathname,"/app");
    assert.equal(stats.nodeLoads,0);
  }
});

test("legacy offer and maintainer bookmarks reach the work desk; editorial anchors do not", async t => {
  const {page,stats,pay} = await fixture(t,{entry:"/#how"});
  await page.getByRole("heading",{name:/Check one claim/}).waitFor();
  assert.equal(new URL(page.url()).hash,"#how");
  assert.equal(stats.appLoads,0);
  await page.goto(origin+"/#/maintainer");
  await page.getByText("Other screen",{exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,"/app");
  assert.equal(new URL(page.url()).hash,"#/maintainer");
  await page.goto(origin+"/index.html#/o/report-counter/wording-example");
  await page.getByRole("heading",{name:"Review and pay",level:1}).waitFor();
  assert.equal(new URL(page.url()).pathname,"/app");
  assert.equal(new URL(page.url()).hash,"#/o/report-counter/wording-example");
  assert.equal(await pay.isDisabled(),true);
});

test("the public sample never claims success when signature verification is unavailable", async t => {
  const {page,stats,signals} = await fixture(t,{entry:"/",blockSampleCrypto:true});
  const sample = page.getByRole("region",{name:"Inventory export undercounts stock"});
  await sample.getByRole("button",{name:"Verify the sample"}).click();
  await sample.getByText(/comparison remains unverified/i).waitFor();
    assert.equal(await sample.locator("#exhibit-results").isVisible(),false);
  assert.equal(await sample.locator("[data-match]").count(),0);
  assert.equal(stats.nodeLoads+stats.appLoads+stats.apiReads+stats.claims,0);
  assert.deepEqual(await signals(),{sends:0,records:0});
});


test("release evidence reveals the omitted depot then corrected total after real signature verification", async t => {
  for (const width of [320,390,1440]) {
    const {page,stats,signals} = await fixture(t,{width,mobile:width<500,entry:"/",reducedMotion:"no-preference",holdSampleVerify:true});
    const sample = page.getByRole("region",{name:"Inventory export undercounts stock"});
    await page.evaluate(() => {
      window.sampleMotion = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function(frames, options) {
        const animation = animate.call(this, frames, options);
        window.sampleMotion.push({target:this.dataset.evidenceStep, duration:animation.effect.getTiming().duration, delay:animation.effect.getTiming().delay});
        return animation;
      };
    });
    const check = sample.getByRole("button",{name:"Verify the sample"});
    if (width<500) await check.tap(); else { await check.focus(); await page.keyboard.press("Enter"); }
    await sample.getByRole("status").filter({hasText:"Checking the fixture signature"}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.sampleMotion),[]);
    assert.equal(await sample.locator("#exhibit-results").isVisible(),false);
    await page.evaluate(()=>window.sampleVerifyGate.release());
    await sample.getByText("Sample signature verified against the included public key.",{exact:true}).waitFor();
    await sample.getByText("South depot: 9 units omitted",{exact:true}).waitFor();
    const motions = await page.evaluate(()=>window.sampleMotion);
    assert.deepEqual(motions.map(a=>a.target),["missing","corrected"]);
    assert.equal(motions[0].delay,0);
    assert.equal(motions[1].delay,motions[0].duration);
    assert.ok(motions[1].delay+motions[1].duration<500);
    assert.equal(await sample.locator("[data-evidence-step=corrected]").innerText(),"28");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if (width===1440) {
      assert.equal(await sample.getByRole("button",{name:"Verify again"}).evaluate(el=>el===document.activeElement),true);
      await page.keyboard.press("Enter");
      await page.waitForFunction(()=>window.sampleMotion.length===4);
      assert.deepEqual(await page.evaluate(()=>window.sampleMotion.map(a=>a.target)),["missing","corrected","missing","corrected"]);
    }
    assert.equal(stats.nodeLoads+stats.appLoads+stats.apiReads+stats.claims,0);
    assert.deepEqual(await signals(),{sends:0,records:0});
  }
});

test("reduced motion shows the verified result with no animation", async t => {
  const {page} = await fixture(t,{width:390,mobile:true,entry:"/",holdSampleVerify:true});
  await page.evaluate(()=>{
    window.sampleAnimationCount=0;
    const animate=Element.prototype.animate;
    Element.prototype.animate=function(...args) {window.sampleAnimationCount++;return animate.apply(this,args);};
  });
  const sample = page.getByRole("region",{name:"Inventory export undercounts stock"});
  await sample.getByRole("button",{name:"Verify the sample"}).tap();
  await page.evaluate(()=>window.sampleVerifyGate.release());
  await sample.getByText("South depot: 9 units omitted",{exact:true}).waitFor();
  assert.equal(await sample.locator("[data-evidence-step=corrected]").innerText(),"28");
  assert.equal(await page.evaluate(()=>window.sampleAnimationCount),0);
});

test("a real signature mismatch does not show or animate any results", async t => {
  const {page,stats,signals}=await fixture(t,{entry:"/",reducedMotion:"no-preference",badSampleSignature:true});
  await page.evaluate(()=>{
    window.sampleAnimationCount=0;
    const animate=Element.prototype.animate;
    Element.prototype.animate=function(...args) {window.sampleAnimationCount++;return animate.apply(this,args);};
  });
  const sample=page.getByRole("region",{name:"Inventory export undercounts stock"});
  await sample.getByRole("button",{name:"Verify the sample"}).click();
  await sample.getByText("The fixture signature did not match. Comparison not verified.",{exact:true}).waitFor();
  assert.equal(await sample.locator("#exhibit-results").isVisible(),false);
  assert.equal(await page.evaluate(()=>window.sampleAnimationCount),0);
  assert.equal(stats.nodeLoads+stats.appLoads+stats.apiReads+stats.claims,0);
  assert.deepEqual(await signals(),{sends:0,records:0});
});
