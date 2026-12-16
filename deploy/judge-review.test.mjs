import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { after, before } from "node:test";
import { chromium } from "../app/node_modules/playwright-core/index.mjs";
import { buildJudgeReview } from "./build-judge-review.mjs";

const names = ["README.txt","SHA256SUMS.txt","index.html","proofdesk-offline.html"];
let browser;
before(async () => {
  browser = await chromium.launch({
    ...(process.env.PROOFDESK_CHROME ? { executablePath: process.env.PROOFDESK_CHROME } : { channel: "chrome" }),
    headless: true,
  });
});
after(async () => browser?.close());

async function workspace(t) {
  const temp = path.resolve(os.tmpdir());
  const root = await mkdtemp(path.join(temp, "proofdesk-judge-tests-"));
  t.after(() => {
    assert.equal(path.dirname(root), temp);
    assert.ok(path.basename(root).startsWith("proofdesk-judge-tests-"));
    return rm(root, { recursive: true, force: true });
  });
  return root;
}

async function startLocal(t, dir) {
  const server = http.createServer(async (req, res) => {
    const key = req.url === "/" ? "index.html" : req.url === "/proofdesk-offline.html" ? "proofdesk-offline.html" : null;
    if (req.method !== "GET" || !key || req.socket.remoteAddress !== "127.0.0.1") {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff",
    }).end(await readFile(path.join(dir,key)));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  return "http://127.0.0.1:"+server.address().port;
}

async function checkFacts(page, tap) {
  assert.equal(await page.locator("#result").isVisible(),false);
  assert.equal(await page.locator("#download-evidence").getAttribute("href"),null);
  const verify = page.getByRole("button",{name:"Verify the sample"});
  const rect = await verify.boundingBox();
  assert.ok(rect && rect.height>=44 && rect.y+rect.height<=(await page.evaluate(()=>innerHeight)));
  if (tap) await verify.tap();
  else {
    await verify.focus();
    await page.keyboard.press("Enter");
  }
  await page.getByRole("status").filter({hasText:"Sample signature verified."}).waitFor();
  await page.getByRole("link",{name:"Download this sample check"}).waitFor();
  await page.getByText("South depot: 9 units omitted. Old export passes 1 of 3 checks. Fixed export passes 3 of 3.",{exact:true}).waitFor();
  assert.deepEqual(await page.getByRole("row",{name:/^Units exported/}).getByRole("cell").allTextContents(),["28","19","28"]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if (!tap) assert.equal(await page.getByRole("button",{name:"Verify again"}).evaluate(el=>el===document.activeElement),true);
}

test("read-only judge package has a reproducible four-file allowlist", async t => {
  const root=await workspace(t);
  const a=buildJudgeReview(path.join(root,"a")),b=buildJudgeReview(path.join(root,"b"));
  assert.deepEqual((await readdir(a)).sort(),names);
  assert.throws(()=>buildJudgeReview(a),{code:"EEXIST"});
  for(const name of names) {
    assert.deepEqual(await readFile(path.join(a,name)),await readFile(path.join(b,name)));
    if(name==="SHA256SUMS.txt") continue;
    const listed=await readFile(path.join(a,"SHA256SUMS.txt"),"utf8");
    const sha=createHash("sha256").update(await readFile(path.join(a,name))).digest("hex");
    assert.ok(listed.includes(sha+"  "+name+"\n"));
  }
  for(const name of ["index.html","proofdesk-offline.html"]) {
    const html=await readFile(path.join(a,name),"utf8");
    assert.match(html,/default-src 'none'; script-src 'sha256-/);
    assert.doesNotMatch(html, /<iframe\b|<form\b|\/api\/|fetch\s*\(|https?:\/\//i);
  }
});

test("signed-out loopback judge review works on desktop and phone without a service", async t => {
  const root=await workspace(t),dir=buildJudgeReview(path.join(root,"sample"));
  const origin=await startLocal(t,dir);
  for(const width of [320,390,1440]) {
    const phone=width<500;
    const ctx=await browser.newContext({viewport:{width,height:phone?820:920},hasTouch:phone,serviceWorkers:"block"});
    const p=await ctx.newPage(), requests=[], errors=[];
    try {
      await ctx.route("**/*",route=>{
        const url=new URL(route.request().url()); requests.push(url.href);
        if (url.origin!==origin) return route.abort();
        return route.continue();
      });
      p.on("pageerror",error=>errors.push(error.message));
      await p.goto(origin);
      assert.equal((await ctx.cookies()).length,0);
      await checkFacts(p,phone);
      if (width===1440) {
        const [record]=await Promise.all([
          p.waitForEvent("download"),p.getByRole("link",{name:"Download this sample check"}).click(),
        ]);
        assert.equal(record.suggestedFilename(),"proofdesk-public-sample-check.json");
        const result=JSON.parse(await readFile(await record.path(),"utf8"));
        assert.deepEqual(Object.keys(result),["kind","scope","signature","fixtureSha256","fixture","comparison","limits"]);
        assert.equal(result.kind,"proofdesk.fixed-inventory-sample-check.v1");
        assert.equal(result.scope,"synthetic public inventory sample only");
        assert.equal(result.signature,"verified against the bundled sample key");
        assert.deepEqual(result.comparison.omitted,[{depot:"South",units:9}]);
        assert.deepEqual(result.comparison.controls[1],{id:"unitTotal",label:"Units exported",unit:"units",expected:28,original:19,revised:28});
        assert.equal(result.fixtureSha256,createHash("sha256").update(JSON.stringify(result.fixture)).digest("hex"));
        assert.equal(result.fixtureSha256,"a420ba3b36a154f6920885286a24412e49797d7b1574dfcd94555b9adf0a3d5e");
        assert.match(result.limits,/not a payment receipt/);
        const [download]=await Promise.all([
          p.waitForEvent("download"),p.getByRole("link",{name:"Download the offline copy"}).click(),
        ]);
        assert.equal(download.suggestedFilename(),"proofdesk-offline.html");
        assert.deepEqual(await readFile(await download.path()),await readFile(path.join(dir,"proofdesk-offline.html")));
      }
      assert.equal(requests.filter(url=>!url.startsWith(origin+"/")).length,0);
      assert.deepEqual(errors,[]);
    } finally {await ctx.close();}
  }
});

test("fallback verifies from file mode with no requests or backend", async t => {
  const root=await workspace(t),dir=buildJudgeReview(path.join(root,"sample"));
  const ctx=await browser.newContext({offline:true,serviceWorkers:"block",viewport:{width:390,height:820},hasTouch:true});
  const p=await ctx.newPage(),requests=[],errors=[];
  try {
    p.on("request",r=>requests.push(r.url()));
    p.on("pageerror",e=>errors.push(e.message));
    await p.goto(pathToFileURL(path.join(dir,"proofdesk-offline.html")).href);
    assert.equal(await p.locator("html").getAttribute("data-review-mode"),"offline");
    const ratio=await p.locator(".boundary .quiet").evaluate(el=>{
      const l=value=>{const [r,g,b]=value.match(/\d+/g).map(n=>Number(n)/255).map(n=>n<=.04045?n/12.92:Math.pow((n+.055)/1.055,2.4));return .2126*r+.7152*g+.0722*b;};
      const [fg,bg]=[l(getComputedStyle(el).color),l(getComputedStyle(document.body).backgroundColor)].sort((a,b)=>b-a);
      return (fg+.05)/(bg+.05);
    });
    assert.ok(ratio>=4.5,"offline notice must be readable against its background");
    await checkFacts(p,true);
    assert.deepEqual(requests.filter(url=>!url.startsWith("file:///")),[]);
    assert.deepEqual(errors,[]);
  } finally {await ctx.close();}
});

test("unsupported signature verification fails closed without suggesting payment", async t => {
  const root=await workspace(t),dir=buildJudgeReview(path.join(root,"sample"));
  const origin=await startLocal(t,dir);
  const ctx=await browser.newContext({serviceWorkers:"block"});
  try {
    await ctx.addInitScript(()=>{crypto.subtle.importKey=async()=>{throw Error("Unavailable");};});
    const p=await ctx.newPage(); await p.goto(origin);
    await p.getByRole("button",{name:"Verify the sample"}).click();
    await p.getByRole("status").filter({hasText:"No result was verified."}).waitFor();
    assert.equal(await p.locator("#result").isVisible(),false);
    assert.equal(await p.getByRole("button",{name:/pay|deposit|wallet/i}).count(),0);
    assert.equal(await p.locator("#download-evidence").getAttribute("href"),null);
  } finally {await ctx.close();}
});

test("a genuine signature mismatch clears an earlier sample record and blocks stale downloads", async t => {
  const root=await workspace(t),dir=buildJudgeReview(path.join(root,"sample"));
  const origin=await startLocal(t,dir);
  const ctx=await browser.newContext({serviceWorkers:"block"});
  try {
    await ctx.addInitScript(()=>{
      let times=0;
      const actual=crypto.subtle.verify.bind(crypto.subtle);
      crypto.subtle.verify=async (algorithm,key,signature,data)=>{
        const candidate=new Uint8Array(signature);
        if (++times===2) candidate[0]^=1;
        return actual(algorithm,key,candidate,data);
      };
    });
    const p=await ctx.newPage(); await p.goto(origin);
    await p.getByRole("button",{name:"Verify the sample"}).click();
    await p.getByRole("link",{name:"Download this sample check"}).waitFor();
    await p.getByRole("button",{name:"Verify again"}).click();
    await p.getByRole("status").filter({hasText:"Signature mismatch."}).waitFor();
    assert.equal(await p.locator("#result").isVisible(),false);
    assert.equal(await p.getByRole("link",{name:"Download this sample check"}).count(),0);
    assert.equal(await p.locator("#download-evidence").getAttribute("href"),null);
  } finally {await ctx.close();}
});
