// Version 2 full journey on CKB testnet, as a judge would do it in one browser:
//   maintainer screen: make a key, write and sign a challenge, publish;
//   researcher's desk: use the known example, try it, prove and send (the real prover
//     worker, prover/worker/, proves it with the CLI and the researcher's node makes the
//     invoice);
//   buy page: every buyer check passes with the visitor's own key, pay once over the pooled
//     channel, the report opens in the browser, old revision fails, fixed passes.
//
// The server runs here against the real hub (PROOFDESK_HUB_RPC) with a fresh worker token;
// offers go to a temporary folder outside the repository. The worker is started as a child
// process and stopped at the end. The pooled channel goes back to the pool.
//
// Env: as for the server (PROOFDESK_*), plus PROOFDESK_RESEARCHER_RPC (default 8227).
// Usage: node test/e2e/v2-journey.mjs [chrono-1705|molecule-117]
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../server/config.mjs";
import { createApp } from "../../server/index.mjs";
import { Pool } from "../../server/pool.mjs";
import { findChrome } from "../../tools/lib.mjs";

const program = process.argv[2] ?? "chrono-1705";
const repo = path.resolve(import.meta.dirname, "..", "..", "..");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-v2e2e-"));
const token = crypto.randomBytes(24).toString("hex");
const cfg = loadConfig({ ...process.env, PROOFDESK_WORKER_TOKEN: token, PROOFDESK_OFFERS_DIR: path.join(scratch, "offers"), PROOFDESK_VISITOR_DIR: path.join(scratch, "visitors"), PROOFDESK_RECORDED_RUN: "" });
const { server } = await createApp(cfg);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const app = `${origin}/app`;
const pool = new Pool(cfg.poolDir);
const log = path.join(cfg.poolDir, `v2-worker-${Date.now()}.log`);
const workerOut = fs.openSync(log, "a");
const worker = spawn(process.execPath, [path.join(repo, "prover", "worker", "worker.mjs")], {
  env: { ...process.env, PROOFDESK_SERVER_URL: origin, PROOFDESK_WORKER_TOKEN: token, FIBER_RPC: process.env.PROOFDESK_RESEARCHER_RPC ?? "http://127.0.0.1:8227" },
  stdio: ["ignore", workerOut, workerOut],
  windowsHide: true,
});

const profile = path.join(scratch, "profile");
const ctx = await chromium.launchPersistentContext(profile, { executablePath: findChrome(), headless: true });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e.message)));
let passed = 0;
let failed = 0;
const t00 = Date.now();
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const d = await fn();
    passed++;
    console.log(`PASS ${name} (${Date.now() - t0} ms)${d ? ` ${d}` : ""}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${String(e.message).split("\n")[0]}`);
    throw e;
  }
}

let challengeId;
const poolBefore = pool.count();
try {
  await step("the page starts without consuming a pooled channel", async () => {
    assert.ok(poolBefore > 0, "the pool is empty");
    await page.goto(app + "#/desk"); // the catalogue alone does not start the node
    await page.waitForFunction(() => window.proofdesk?.state.node, null, { timeout: 60000 });
    assert.equal(pool.count(), poolBefore);
    await page.goto(app + "#/");
  });

  await step("maintainer: make a key, write and sign a 1 CKB challenge, publish", async () => {
    await page.getByRole("link", { name: "Write a challenge" }).click();
    await page.getByRole("button", { name: "Make my key" }).click();
    await page.getByText("New key made").waitFor();
    await page.selectOption("#nc-program", program);
    await page.selectOption("#nc-price", "1");
    await page.fill("#nc-days", "2");
    await page.fill("#nc-name", "Judge's first challenge");
    await page.getByRole("button", { name: "Sign and publish" }).click();
    await page.getByText("Signed with your key and published").waitFor({ timeout: 15000 });
    challengeId = (await page.locator("dd").filter({ hasText: new RegExp(`^${program}-u[0-9a-f]{16}$`) }).first().textContent()).trim();
    return challengeId;
  });

  await step("researcher: the challenge checks pass; the example breaks the rule; send it", async () => {
    await page.getByRole("link", { name: "Next: prove it at the researcher's desk" }).click();
    await page.getByRole("heading", { name: "Researcher's desk" }).waitFor({ timeout: 30000 });
    const rows = await page.locator(".checks li").evaluateAll((ls) => ls.map((l) => l.className));
    assert.ok(rows.length >= 5 && rows.every((c) => c === "ok"), rows.join(","));
    await page.getByText(/Prover online/).waitFor({ timeout: 30000 });
    await page.getByRole("button", { name: "Use the known public example" }).click();
    await page.getByRole("button", { name: "Try it" }).click();
    await page.getByText("Rule broken").waitFor();
    await page.getByRole("button", { name: "Prove and send sealed offer" }).click();
    await page.locator(".pay").getByText(/Queued|Proving/).first().waitFor({ timeout: 15000 });
  });

  await step("researcher: the real worker proves it and posts the sealed offer", async () => {
    const seen = new Set();
    const end = Date.now() + 11 * 60000;
    for (;;) {
      const s = (await page.locator(".pay [role=status]").last().textContent()) ?? "";
      const word = /Offer ready|Failed|Proving|Queued/.exec(s)?.[0];
      if (word && !seen.has(word)) {
        seen.add(word);
        console.log(`  ${Math.round((Date.now() - t00) / 1000)} s: ${s.trim().slice(0, 160)}`);
      }
      if (word === "Offer ready") break;
      if (word === "Failed") throw new Error(`the job failed: ${s.trim()} (worker log: ${log})`);
      if (Date.now() > end) throw new Error(`no offer after 11 minutes (worker log: ${log})`);
      await page.waitForTimeout(2000);
    }
    return [...seen].join(" -> ");
  });

  await step("maintainer: every buyer check passes with the visitor's own key; pay once", async () => {
    await page.getByRole("link", { name: "Next: buy it as the maintainer" }).click();
    await page.getByRole("heading", { name: "Review and pay" }).waitFor({ timeout: 60000 });
    await page.getByText("Your browser checks this offer against your maintainer key.").waitFor();
    const pay = page.getByRole("button", { name: /^Pay 1 CKB & open$/ });
    await page.waitForFunction(() => !document.querySelector("button.primary")?.disabled, null, { timeout: 120000 }).catch(() => {});
    const rows = await page.locator(".checks li").evaluateAll((ls) => ls.map((l) => `${l.className}:${l.querySelector(".label").textContent}`));
    assert.deepEqual(rows.filter((r) => !r.startsWith("ok:")), [], rows.join(" | "));
    assert.equal(await pay.isDisabled(), false, await page.locator(".pay").textContent());
    assert.equal(pool.count(), poolBefore);
    await pay.click();
    await page.getByRole("heading", { name: "Report opened" }).waitFor({ timeout: 240000 });
    assert.equal(pool.count(), poolBefore - 1);
    return `${rows.length} checks passed`;
  });

  await step("the report opens with the visitor's key; old revision fails, fixed passes", async () => {
    await page.getByText("Failure reproduced").waitFor();
    await page.getByRole("button", { name: "Replay on the fixed revision" }).click();
    await page.getByText("Rule holds").waitFor();
    const t0 = Date.now();
    let s;
    do {
      s = await (await fetch(`${origin}/api/challenges/${challengeId}`)).json();
      if (!s.fulfilled) await new Promise((r) => setTimeout(r, 300));
    } while (!s.fulfilled && Date.now() - t0 < 10000);
    assert.equal(s.fulfilled, true, "the maintainer's signed statement marks it fulfilled");
  });

  await step("no page errors", async () => assert.deepEqual(pageErrors, []));
} finally {
  try {
    if (await page.evaluate(() => localStorage.getItem("proofdesk.keys") != null).catch(() => false)) {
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
      await ctx.close();
      const { meta, ...st } = dump;
      if (!st.keys) throw new Error("no node keys in the export");
      pool.add({ recycled_from: "v2-journey", ...meta, created_at: new Date().toISOString() }, st);
      fs.rmSync(profile, { recursive: true, force: true });
      console.log(`channel returned to the pool; pool ready: ${pool.count()}`);
    }
  } catch (e) {
    console.log(`could not return the channel to the pool: ${e.message}; profile kept at ${profile}`);
  }
  await ctx.close().catch(() => {});
  worker.kill();
  fs.closeSync(workerOut);
  server.closeAllConnections();
  server.close();
  console.log(`worker log: ${log}`);
  console.log(`\n${passed} passed, ${failed} failed (${Math.round((Date.now() - t00) / 1000)} s)`);
  if (failed) process.exitCode = 1;
  // the temporary offers folder; the profile was removed above once its channel went back
  if (!fs.existsSync(profile)) fs.rmSync(scratch, { recursive: true, force: true });
  else console.log(`scratch kept at ${scratch}`);
}
