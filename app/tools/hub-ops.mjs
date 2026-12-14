// Operator tool for the hub -> researcher leg. It talks to the hub and researcher nodes over
// their RPC, which only this machine can reach. The public server never imports it.
//
//   node tools/hub-ops.mjs status [--price <shannons>]
//   node tools/hub-ops.mjs open <ckb>            open another public hub -> researcher channel
//   node tools/hub-ops.mjs health [--price <shannons>] [--min-sales 20] [--amount <shannons>]
//   node tools/hub-ops.mjs rebalance <target_ckb> [--keep-ckb 50] [--yes]
//
// health: a real self-payment from the hub around the two channel pairs
// (hub -> researcher on one channel, researcher -> hub on the other), so both hops and
// both directions are proven with a settled HTLC, plus a liquidity forecast. The result
// goes to <pool dir>/health.json, which the public server reads. Exit code 0 healthy,
// 2 warning (liquidity running low, or only one channel), 1 self-payment failed.
//
// rebalance: every sale moves CKB to the researcher's side. In this demo the researcher
// node is ours, so it sends CKB back to the hub with keysend over the channel that needs it.
// (With an independent researcher this would instead be a new hub channel or a swap.)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../server/config.mjs";
import { Catalog } from "../server/offers.mjs";
import { Hub } from "../server/hub.mjs";
import { forecast, pairChannels, pickLoop, rebalancePlan } from "../server/routes.mjs";
import { rpc } from "./lib.mjs";

const cfg = loadConfig();
const researcherRpc = process.env.PROOFDESK_RESEARCHER_RPC ?? "http://127.0.0.1:8227";
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name, def) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : def;
};
const ckb = (s) => `${(Number(s) / 1e8).toFixed(4)} CKB`;
const hex = (n) => "0x" + BigInt(n).toString(16);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const hubInfo = await rpc(cfg.hubRpc, "node_info");
const researcher = await rpc(researcherRpc, "node_info");
const pair = async () => pairChannels((await rpc(cfg.hubRpc, "list_channels", [{ pubkey: researcher.pubkey }])).channels, researcher.pubkey);

// The highest price among served challenges, else 1 CKB.
function salePrice() {
  if (flag("price")) return BigInt(flag("price"));
  const m = crypto.createECDH("secp256k1");
  m.setPrivateKey(Buffer.from(fs.readFileSync(cfg.maintainerKeyFile, "utf8").trim(), "hex"));
  const cat = new Catalog({ challengesDir: cfg.challengesDir, offersDir: cfg.offersDir, consumedFile: path.join(cfg.poolDir, "consumed.json"), hub: new Hub(cfg.hubRpc), maintainerPubkey: m.getPublicKey("hex", "compressed") });
  const prices = cat.challengeIds().map((id) => BigInt(String(cat.challenge(id).price_shannons)));
  return prices.length ? prices.reduce((a, b) => (a > b ? a : b)) : 100000000n;
}

function printPair(p) {
  for (const c of p) console.log(`  ${c.id} ${c.isPublic ? "public" : "private"} hub out ${ckb(c.out)} / in ${ckb(c.in)}`);
}

async function waitPayment(url, hash, ms = 60000) {
  const t0 = Date.now();
  for (;;) {
    const p = await rpc(url, "get_payment", [{ payment_hash: hash }]);
    if (p.status === "Success" || p.status === "Failed") return { ...p, ms: Date.now() - t0 };
    if (Date.now() - t0 > ms) return { ...p, ms: Date.now() - t0 };
    await sleep(200);
  }
}

if (cmd === "status") {
  const p = await pair();
  const price = salePrice();
  console.log(`hub ${hubInfo.pubkey} -> researcher ${researcher.pubkey}`);
  printPair(p);
  const f = forecast(p, price, Number(flag("min-sales", 20)));
  console.log(`price ${ckb(price)}: about ${f.salesLeft} sale(s) left; largest channel ${ckb(f.maxOut)}`);
  for (const x of f.problems) console.log(`WARN ${x}`);
} else if (cmd === "open") {
  const amount = BigInt(Math.round(Number(rest[0]) * 1e8));
  if (!(amount >= 20000000000n)) throw new Error("usage: hub-ops.mjs open <ckb >= 200>");
  const before = await pair();
  if (before.length >= 2 && !rest.includes("--force")) throw new Error(`already ${before.length} ready channels to the researcher; add --force to open another`);
  const all = (await rpc(cfg.hubRpc, "list_channels", [{ pubkey: researcher.pubkey }])).channels;
  const pendingOpen = all.filter((c) => !["ChannelReady", "Closed", "ShuttingDown"].includes(c.state.state_name));
  if (pendingOpen.length) throw new Error(`a pending channel to the researcher is still opening (${pendingOpen.map((c) => `${c.channel_id.slice(0, 12)} ${c.state.state_name}`).join(", ")}); wait for it instead of opening another`);
  const peers = (await rpc(cfg.hubRpc, "list_peers")).peers.map((x) => x.pubkey);
  if (!peers.includes(researcher.pubkey)) throw new Error("the researcher is not a connected peer of the hub");
  const r = await rpc(cfg.hubRpc, "open_channel", [{ pubkey: researcher.pubkey, funding_amount: hex(amount), public: true }]);
  console.log(`open_channel sent, temporary id ${r.temporary_channel_id}; waiting for ChannelReady (about 2 min)`);
  const t0 = Date.now();
  for (;;) {
    await sleep(10000);
    const now = await pair();
    const fresh = now.find((c) => !before.some((b) => b.id === c.id));
    if (fresh) {
      console.log(`ready after ${Math.round((Date.now() - t0) / 1000)} s: ${fresh.id} outpoint ${fresh.outpoint}`);
      printPair(now);
      break;
    }
    const { channels } = await rpc(cfg.hubRpc, "list_channels", [{ pubkey: researcher.pubkey }]);
    const pending = channels.filter((c) => c.state.state_name !== "ChannelReady").map((c) => `${c.channel_id.slice(0, 12)} ${c.state.state_name}`);
    console.log(`  ${Math.round((Date.now() - t0) / 1000)} s: ${pending.join(", ") || "no pending channel yet"}`);
    if (Date.now() - t0 > 15 * 60000) throw new Error("not ready after 15 min; check the hub's channels");
  }
} else if (cmd === "health") {
  const p = await pair();
  const price = salePrice();
  const minSales = Number(flag("min-sales", 20));
  const f = forecast(p, price, minSales);
  const result = { checked_at: new Date().toISOString(), hub: hubInfo.pubkey, researcher: researcher.pubkey, price: price.toString(), forecast: { ...f, maxOut: f.maxOut.toString(), totalOut: f.totalOut.toString(), salesLeft: f.salesLeft.toString() }, self_payment: null };
  if (p.length < 2) {
    result.self_payment = { ok: false, skipped: true, reason: "a self-payment needs two channels between the hub and the researcher" };
  } else {
    // Out over one channel, back over another where the researcher holds enough to return
    // it; the check also evens out the pair a little.
    const amount = BigInt(flag("amount", "1000000")); // 0.01 CKB
    const loop = pickLoop(p, amount);
    if (!loop) {
      result.self_payment = { ok: false, reason: `no channel pair can carry ${amount} shannons out and back (the researcher holds less than that on every channel)` };
    } else {
      const { out, back } = loop;
      try {
        const { router_hops } = await rpc(cfg.hubRpc, "build_router", [{ amount: hex(amount), hops_info: [{ pubkey: researcher.pubkey, channel_outpoint: out.outpoint }, { pubkey: hubInfo.pubkey, channel_outpoint: back.outpoint }] }]);
        const sp = await rpc(cfg.hubRpc, "send_payment_with_router", [{ router: router_hops, keysend: true }]);
        const done = await waitPayment(cfg.hubRpc, sp.payment_hash);
        result.self_payment = { ok: done.status === "Success", status: done.status, ms: done.ms, fee: String(BigInt(done.fee ?? "0x0")), amount: amount.toString(), out: out.id, back: back.id, payment_hash: sp.payment_hash, error: done.failed_error ?? null };
      } catch (e) {
        result.self_payment = { ok: false, error: e.message, out: out.id, back: back.id };
      }
    }
  }
  fs.writeFileSync(path.join(cfg.poolDir, "health.json.tmp"), JSON.stringify(result, null, 1));
  fs.renameSync(path.join(cfg.poolDir, "health.json.tmp"), path.join(cfg.poolDir, "health.json"));
  printPair(p);
  const s = result.self_payment;
  console.log(s.ok ? `self-payment OK: ${ckb(s.amount)} hub -> researcher -> hub in ${s.ms} ms, fee ${s.fee} shannons` : `self-payment ${s.skipped ? "SKIPPED" : "FAILED"}: ${s.reason ?? s.error ?? s.status}`);
  console.log(`price ${ckb(price)}: about ${f.salesLeft} sale(s) left; largest channel ${ckb(f.maxOut)}`);
  for (const x of f.problems) console.log(`WARN ${x}`);
  if (f.warn && p.length > 0) {
    // What would get back above the warning line: each channel's share of minSales sales,
    // which a channel can hold only up to its capacity (out + in) minus what the researcher keeps.
    const need = (price * BigInt(minSales) + BigInt(p.length) - 1n) / BigInt(p.length);
    const keep = 50n * 100000000n;
    const cap = p.reduce((m, c) => (c.out + c.in - keep < m ? c.out + c.in - keep : m), p[0].out + p[0].in - keep);
    if (need <= cap) console.log(`hint: node tools/hub-ops.mjs rebalance ${Math.ceil(Number(need) / 1e8)} --yes`);
    else console.log(`hint: the channels hold at most about ${(cap * BigInt(p.length)) / price} sales at this price; open a larger one: node tools/hub-ops.mjs open <ckb> --force`);
  }
  process.exitCode = s.ok || s.skipped ? (f.warn ? 2 : 0) : 1;
} else if (cmd === "rebalance") {
  const target = BigInt(Math.round(Number(rest[0]) * 1e8));
  const keepCkb = Number(flag("keep-ckb", 50));
  if (!(target > 0n) || !(keepCkb >= 0)) throw new Error("usage: hub-ops.mjs rebalance <target_ckb > 0> [--keep-ckb >= 0, default 50] [--yes]");
  const keep = BigInt(Math.round(keepCkb * 1e8));
  // One rebalance at a time: a second run started before the first finished would read the
  // same balances and send the same amounts again.
  const lockFile = path.join(cfg.poolDir, "rebalance.lock");
  let lockFd;
  try {
    lockFd = fs.openSync(lockFile, "wx");
  } catch (e) {
    throw new Error(e.code === "EEXIST" ? `another rebalance is running (${lockFile}); if none is, remove that file` : e.message);
  }
  try {
    const before = await pair();
    printPair(before);
    const busy = before.filter((c) => c.inflight > 0n);
    if (busy.length) throw new Error(`in-flight TLCs on ${busy.map((c) => c.id.slice(0, 12)).join(", ")}; balances are moving, try again when they settle`);
    const plan = rebalancePlan(before, target, keep);
    if (plan.length === 0) {
      console.log(`nothing to do: every channel has at least ${ckb(target)} hub outbound, or the researcher has nothing above ${ckb(keep)} to send`);
    } else {
      for (const c of plan) console.log(`plan: researcher sends ${ckb(c.send)} to the hub over ${c.id}`);
      if (!rest.includes("--yes")) {
        console.log("dry plan only; run again with --yes to send");
      } else {
        let failed = 0;
        for (const c of plan) {
          try {
            const { router_hops } = await rpc(researcherRpc, "build_router", [{ amount: hex(c.send), hops_info: [{ pubkey: hubInfo.pubkey, channel_outpoint: c.outpoint }] }]);
            const sp = await rpc(researcherRpc, "send_payment_with_router", [{ router: router_hops, keysend: true }]);
            const done = await waitPayment(researcherRpc, sp.payment_hash);
            if (done.status !== "Success") failed++;
            console.log(`  ${c.id.slice(0, 12)}…: ${done.status} in ${done.ms} ms${done.failed_error ? ` (${done.failed_error})` : ""}`);
          } catch (e) {
            failed++;
            console.log(`  ${c.id.slice(0, 12)}…: FAILED ${e.message}`);
          }
        }
        printPair(await pair());
        if (failed) {
          console.log(`${failed} of ${plan.length} transfers did not succeed; check the channels before running again (a payment still Inflight may yet complete)`);
          process.exitCode = 1;
        }
      }
    }
  } finally {
    fs.closeSync(lockFd);
    fs.rmSync(lockFile, { force: true });
  }
} else {
  throw new Error("usage: node tools/hub-ops.mjs status|open <ckb>|health|rebalance <target_ckb>");
}
