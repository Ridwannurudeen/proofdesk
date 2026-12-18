// One real testnet check of "Fund with my own wallet": a throwaway CKB testnet wallet funds a
// channel from a headless Chrome buyer node to the hub, through the same code the page runs
// (openWalletFunded in web/js/wallet-panel.js; walletFacts, lockCellDeps and
// signWalletFunding in web/js/wallet.js). The wallet is CCC's private-key signer, here in Node,
// as a stand-in for a browser wallet. Prints the channel id, the funding tx and the state.
//
// Usage (PROOFDESK_* env as for the server; the key is a throwaway testnet key, never a real one):
//   PROOFDESK_WALLET_KEY=<64 hex> node tools/wallet-fund-check.mjs
// The key is read from the environment only and never printed. The Chrome profile holds the
// channel's node keys; it is kept and its path printed, like a pool fill that stopped midway.
import { chromium } from "playwright-core";
import { ccc } from "@ckb-ccc/core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../server/config.mjs";
import { createApp } from "../server/index.mjs";
import { FUNDING_SHANNONS, walletFacts, lockCellDeps, scriptJson, signWalletFunding } from "../web/js/wallet.js";
import { findChrome } from "./lib.mjs";

const key = String(process.env.PROOFDESK_WALLET_KEY ?? "").replace(/^0x/, "");
if (!/^[0-9a-fA-F]{64}$/.test(key)) throw new Error("set PROOFDESK_WALLET_KEY to a throwaway CKB testnet private key (64 hex characters)");

const cfg = loadConfig();
const signer = new ccc.SignerCkbPrivateKey(new ccc.ClientPublicTestnet({ url: cfg.ckbRpc }), "0x" + key);
const facts = await walletFacts(ccc, signer);
const ckb = (shannons) => `${ccc.fixedPointToString(shannons)} CKB`;
console.log(`wallet ${facts.address}: balance ${ckb(facts.balance)}, needs ${ckb(facts.needed)} for a ${ckb(FUNDING_SHANNONS)} channel`);
if (facts.balance < facts.needed) throw new Error("too little testnet CKB in this wallet; nothing was signed");
const cellDeps = await lockCellDeps(ccc, signer, facts.lock);

const { server } = await createApp(cfg);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-wallet-check-"));
const ctx = await chromium.launchPersistentContext(profile, { executablePath: findChrome(), headless: true });
let funded = null;
try {
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on("pageerror", (e) => console.error(`page error: ${String(e.message).slice(0, 300)}`));
  await page.exposeFunction("walletSign", (tx, fundingCodeHash) => signWalletFunding(ccc, signer, tx, { lock: facts.lock, amount: FUNDING_SHANNONS, fundingCodeHash }));
  // Any same-origin page will do; the filler page is plain and loads nothing else.
  await page.goto(`${origin}/admin/filler.html`);
  const pubkey = await page.evaluate(async () => {
    const { BuyerNode } = await import("/js/node.js");
    window.checkNode = new BuyerNode(await (await fetch("/api/config")).json());
    const info = await window.checkNode.start();
    await window.checkNode.connectHub();
    return info.pubkey;
  });
  console.log(`buyer node ${pubkey} connected to the hub`);
  const t0 = Date.now();
  funded = await page.evaluate(async ([amount, lock, deps]) => {
    const { openWalletFunded } = await import("/js/wallet-panel.js");
    return openWalletFunded(window.checkNode, BigInt(amount), lock, deps, (tx, h) => window.walletSign(tx, h));
  }, [FUNDING_SHANNONS.toString(), scriptJson(facts.lock), cellDeps]);
  console.log(`channel ${funded.channel_id}: funding tx ${funded.funding_tx_hash} submitted after ${Date.now() - t0} ms`);
  const usable = await page.evaluate(async () => {
    const s = await window.checkNode.waitUsable(900000);
    return { spendable: s.spendable.toString(), states: (await window.checkNode.hubChannels()).map((c) => [c.channel_id, c.state.state_name]) };
  });
  for (const [id, state] of usable.states) console.log(`channel ${id}: state ${state}`);
  console.log(`usable after ${Date.now() - t0} ms, spendable ${ckb(BigInt(usable.spendable))}`);
} finally {
  await ctx.close();
  server.closeAllConnections();
  server.close();
  if (funded) console.log(`the node's keys and channel stay in the Chrome profile ${profile}`);
  else fs.rmSync(profile, { recursive: true, force: true });
}
