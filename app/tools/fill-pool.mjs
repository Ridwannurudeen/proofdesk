// Fill the channel pool: for each entry, a fresh headless Chrome profile starts a buyer
// node, the operator funds a channel to the hub, and once the channel is usable the node's
// state is exported into the pool and the profile is deleted.
//
// The operator's signature is served only by this process, on 127.0.0.1, with a random
// one-run token; the public server has no signing route and never reads the operator key.
// Signing enforces the checks in server/operator.mjs, the per-channel cap
// (PROOFDESK_MAX_SPONSOR_CKB), a total cap (PROOFDESK_SPONSOR_TOTAL_CKB) and a rate limit
// (PROOFDESK_SPONSOR_PER_HOUR), recorded in <pool dir>/sponsor-ledger.json.
//
// Usage (PROOFDESK_* env as for the server, plus PROOFDESK_OPERATOR_KEY_FILE):
//   node tools/fill-pool.mjs <count> [channel_ckb=300] [slot=0]
//   node tools/fill-pool.mjs resume <profile-dir>
// Opens run one after another so they never choose the same operator cell. If anything
// fails after the funding transaction is sent, the profile is kept (it holds the channel's
// keys) and its path is printed; `resume` finishes it later.
import { chromium } from "playwright-core";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, operatorConfig } from "../server/config.mjs";
import { Operator, SponsorLedger } from "../server/operator.mjs";
import { createApp } from "../server/index.mjs";
import { Pool } from "../server/pool.mjs";
import { findChrome } from "./lib.mjs";

const args = process.argv.slice(2);
const resumeDir = args[0] === "resume" ? args[1] : null;
const count = resumeDir ? 1 : Number(args[0]);
const ckb = Number(args[1] ?? 300);
const slot = Number(args[2] ?? 0);
if (resumeDir ? !fs.existsSync(resumeDir) : !(count > 0) || !(ckb >= 200)) {
  throw new Error("usage: node tools/fill-pool.mjs <count> [channel_ckb>=200] [slot] | resume <profile-dir>");
}

const cfg = loadConfig();
const op = operatorConfig();
const ledger = new SponsorLedger({ file: path.join(cfg.poolDir, "sponsor-ledger.json"), totalCap: op.totalCapCkb * 100000000n, perHour: op.perHour });
const operator = new Operator({ keyFile: op.keyFile, ckbRpc: cfg.ckbRpc, maxSlot: op.maxSlot, maxSponsorCkb: op.maxSponsorCkb, ledger });
const token = crypto.randomBytes(24).toString("hex");
const { server } = await createApp(cfg, { admin: { operator, token } });
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const pool = new Pool(cfg.poolDir);
let added = 0;

async function fillOne(i, profile, fresh) {
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: findChrome(), headless: true });
  let funded = null;
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.on("pageerror", (e) => console.error(`page error: ${String(e.message).slice(0, 300)}`));
    await page.goto(`${origin}/admin/filler.html`);
    await page.waitForFunction(() => window.filler);
    const pubkey = await page.evaluate(() => window.filler.start());
    const t0 = Date.now();
    if (fresh) {
      funded = await page.evaluate(([c, s, t]) => window.filler.openSponsored(c, s, t), [ckb, slot, token]);
      console.log(`entry ${i}: funding tx ${funded.funding_tx_hash} submitted after ${Date.now() - t0} ms`);
    }
    const usable = await page.evaluate(() => window.filler.waitUsable(900000));
    console.log(`entry ${i}: usable after ${Date.now() - t0} ms, spendable ${BigInt(usable.spendable) / 100000000n} CKB`);
    const dump = await page.evaluate(() => window.filler.stopAndExport());
    await ctx.close();
    const id = pool.add({ node_pubkey: pubkey, channel_id: funded?.channel_id ?? null, funding_tx_hash: funded?.funding_tx_hash ?? null, created_at: new Date().toISOString() }, dump);
    // The exported state now lives only in the pool; this copy must never run again.
    fs.rmSync(profile, { recursive: true, force: true });
    console.log(`entry ${i}: pooled as ${id}`);
    added++;
  } catch (e) {
    await ctx.close().catch(() => {});
    if (fresh && !funded) fs.rmSync(profile, { recursive: true, force: true });
    else console.error(`entry ${i}: failed after funding; profile kept at ${profile}. Finish with: node tools/fill-pool.mjs resume "${profile}"`);
    throw e;
  }
}

try {
  if (resumeDir) await fillOne("resume", resumeDir, false);
  else for (let i = 1; i <= count; i++) await fillOne(`${i}/${count}`, fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-fill-")), true);
} finally {
  server.closeAllConnections();
  server.close();
  console.log(`added ${added}; pool ready: ${pool.count()}`);
}
