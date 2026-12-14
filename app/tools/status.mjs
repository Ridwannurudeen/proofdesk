// Operator status: hub and researcher nodes, the hub's channels, the operator's on-chain
// balance per sponsor slot, the pool and the sponsorship ledger. Prints no keys.
// Usage: PROOFDESK_* env as for the filler, then node tools/status.mjs [slots=4]
import { ccc } from "@ckb-ccc/core";
import fs from "node:fs";
import path from "node:path";
import { loadConfig, operatorConfig } from "../server/config.mjs";
import { Operator, SponsorLedger } from "../server/operator.mjs";
import { Pool } from "../server/pool.mjs";
import { rpc } from "./lib.mjs";

const slots = Number(process.argv[2] ?? 4);
const cfg = loadConfig();
const researcherRpc = process.env.PROOFDESK_RESEARCHER_RPC ?? "http://127.0.0.1:8227";
const ckb = (hex) => `${(Number(BigInt(hex)) / 1e8).toFixed(2)} CKB`;

for (const [name, url] of [["hub", cfg.hubRpc], ["researcher", researcherRpc]]) {
  try {
    const i = await rpc(url, "node_info");
    console.log(`${name}: ${i.pubkey} fnn ${i.version} peers ${Number(i.peers_count)} channels ${Number(i.channel_count)} fee ${Number(i.tlc_fee_proportional_millionths)} ppm`);
  } catch (e) {
    console.log(`${name}: NOT ANSWERING (${e.message})`);
  }
}
try {
  const { channels } = await rpc(cfg.hubRpc, "list_channels", [{}]);
  for (const c of channels) {
    console.log(`  hub channel ${c.channel_id} ${c.state.state_name} ${c.is_public ? "public" : "private"} enabled=${c.enabled} peer ${c.pubkey.slice(0, 12)}… local ${ckb(c.local_balance)} remote ${ckb(c.remote_balance)}`);
  }
} catch (e) {
  console.log(`hub channels: ${e.message}`);
}

try {
  const i = await rpc(cfg.hubRpc, "node_info");
  const client = new ccc.ClientPublicTestnet({ url: cfg.ckbRpc });
  const lock = ccc.Script.from({ codeHash: i.default_funding_lock_script.code_hash, hashType: i.default_funding_lock_script.hash_type, args: i.default_funding_lock_script.args });
  const cells = [];
  for await (const cell of client.findCellsByLock(lock, null, true)) if (!cell.cellOutput.type && cell.outputData === "0x") cells.push(cell.cellOutput.capacity);
  console.log(`hub on-chain: ${ccc.fixedPointToString(cells.reduce((a, b) => a + b, 0n))} CKB in ${cells.length} plain cells (each channel it accepts locks one cell of 100+ CKB)`);
} catch (e) {
  console.log(`hub on-chain: ${e.message}`);
}

const op = operatorConfig();
const operator = new Operator({ keyFile: op.keyFile, ckbRpc: cfg.ckbRpc, maxSlot: op.maxSlot, maxSponsorCkb: op.maxSponsorCkb, ledger: null });
for (let s = 0; s < slots; s++) {
  const { signer } = await operator.slot(s);
  const balance = await signer.getBalance();
  const cells = [];
  for await (const cell of signer.findCells({ scriptLenRange: [0, 1], outputDataLenRange: [0, 1] }, true)) cells.push(cell.cellOutput.capacity);
  console.log(`operator slot ${s}: ${ccc.fixedPointToString(balance)} CKB in ${cells.length} plain cells [${cells.map((c) => ccc.fixedPointToString(c)).join(", ")}]`);
}
console.log(`pool ready: ${new Pool(cfg.poolDir).count()}`);
const ledgerFile = path.join(cfg.poolDir, "sponsor-ledger.json");
if (fs.existsSync(ledgerFile)) {
  const l = new SponsorLedger({ file: ledgerFile, totalCap: 0n, perHour: 0 }).read();
  console.log(`sponsored so far: ${ccc.fixedPointToString(l.total)} CKB in ${l.times.length} signature(s) this hour window`);
}
