// Read-only: show one hub channel and its funding transaction on chain (inputs with their
// locks, outputs, whether the funding cell is still unspent). Prints no keys.
// Usage: node tools/inspect-channel.mjs <channel_id prefix>
import { ccc } from "@ckb-ccc/core";
import { loadConfig } from "../server/config.mjs";
import { rpc } from "./lib.mjs";

const prefix = (process.argv[2] ?? "").toLowerCase();
if (!/^0x[0-9a-f]{4,64}$/.test(prefix)) throw new Error("usage: node tools/inspect-channel.mjs 0x<channel id prefix>");
const cfg = loadConfig();
const client = new ccc.ClientPublicTestnet({ url: cfg.ckbRpc });
const { channels } = await rpc(cfg.hubRpc, "list_channels", [{ include_closed: true }]);
const c = channels.find((x) => x.channel_id.startsWith(prefix));
if (!c) throw new Error(`no hub channel starts with ${prefix}`);
const { local_balance, remote_balance, offered_tlc_balance, received_tlc_balance, ...rest } = c;
console.log(JSON.stringify({ ...rest, local_balance, remote_balance, offered_tlc_balance, received_tlc_balance }, null, 1));

const outpoint = c.channel_outpoint;
if (!outpoint) {
  console.log("no channel_outpoint: the funding transaction was never built or recorded");
  process.exit(0);
}
// channel_outpoint is tx_hash (32 bytes) || index (u32 LE)
const txHash = outpoint.slice(0, 66);
const index = Number(BigInt("0x" + Buffer.from(outpoint.slice(66), "hex").reverse().toString("hex")));
console.log(`funding tx ${txHash} output ${index}`);
const res = await client.getTransaction(txHash);
if (!res) {
  console.log("funding tx: NOT on chain (not found by the CKB RPC)");
  process.exit(0);
}
console.log(`funding tx status: ${res.status}${res.blockNumber != null ? ` in block ${res.blockNumber}` : ""}`);
for (const [i, input] of res.transaction.inputs.entries()) {
  const cell = await client.getCell(input.previousOutput).catch(() => null);
  const lock = cell?.cellOutput.lock;
  console.log(`  input ${i}: ${cell ? ccc.fixedPointToString(cell.cellOutput.capacity) : "?"} CKB lock args ${lock?.args ?? "?"}`);
}
for (const [i, out] of res.transaction.outputs.entries()) {
  console.log(`  output ${i}: ${ccc.fixedPointToString(out.capacity)} CKB lock code ${out.lock.codeHash.slice(0, 12)}… args ${out.lock.args.slice(0, 22)}…`);
}
const live = await client.getCellLive({ txHash, index }, false).catch(() => null);
console.log(`funding cell: ${live ? "LIVE (still locked in the 2-of-2 funding lock)" : "spent or missing"}`);
