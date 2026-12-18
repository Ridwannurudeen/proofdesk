// The buyer's Fiber node, running in this tab (fiber-js, WASM). It talks to the Proofdesk
// hub over WebSocket; payments to the researcher are routed through the hub.
import { Fiber, randomSecretKey } from "/vendor/fiber-js.js";
import { parseDocument } from "/vendor-bundle/yaml.js";
import { KEYS_ITEM } from "./state-transfer.js";
import { hex, unhex, sleep, strip0x, maxFeeShannons } from "./util.js";

const DB_PREFIX = "/wasm";
const ONE_CKB = "0x5f5e100";

export function loadOrCreateKeys() {
  if (!localStorage.getItem(KEYS_ITEM)) {
    localStorage.setItem(KEYS_ITEM, JSON.stringify({ fiber: hex(randomSecretKey()), ckb: hex(randomSecretKey()) }));
  }
  return JSON.parse(localStorage.getItem(KEYS_ITEM));
}

export const hasNodeState = () => localStorage.getItem(KEYS_ITEM) !== null;

// getPayment for a hash the node never saw fails with "Payment session not found: <hash>"
// (checked against fiber-js 0.10.1 in test/ui). Any other error says nothing about the
// payment, so callers keep it pending.
export const isNotFound = (e) => /payment session not found/i.test(e?.message ?? String(e));

// Match diagnostic phrases only. RPC errors can also contain identifiers and request data.
function dryRunError(error) {
  const message = String(error?.message ?? error);
  return message.match(/does not support trampoline routing|requirednodefeaturemissing|trampoline(?: routing)? (?:is )?unsupported/i)?.[0]
    ?? message.match(/failed to build (?:a |the )?(?:payment )?route|no (?:available |valid )?(?:path|route)(?: found)?|route not found|insufficient (?:capacity|balance|liquidity)|channel not (?:found|ready)|node not found|(?:timed out|timeout)|disconnected/i)?.[0]
    ?? "Fiber dry-run error (details omitted)";
}

function isNoRoute(error) {
  const raw = String(error?.message ?? error).trim();
  const rpcMessage = raw.match(/^ErrorObject \{ code: [^,]+, message: "([^"]*)", data: /)?.[1];
  const message = (rpcMessage ?? raw).replace(/^send payment error:\s*/i, "");
  if (/^failed to build route[.]?$/i.test(message)) return true;
  const reason = message.replace(/^failed to build route,\s*(?:pathfind error:\s*)?/i, "");
  return /^(?:no (?:available |valid )?(?:path|route)(?: found)?|route not found)[.]?$/i.test(reason);
}

// Payments go one at a time: Fiber answers concurrent payments with HTTP 429 (issue 1742).
class Queue {
  tail = Promise.resolve();
  run(fn) {
    const result = this.tail.then(fn, fn);
    this.tail = result.catch(() => {});
    return result;
  }
}

export class BuyerNode {
  constructor(cfg) {
    this.cfg = cfg;
    this.fiber = null;
    this.queue = new Queue();
    this.info = null;
    this.paymentRoute = null;
  }

  // `keys` and `prefix` are given only for a throwaway node whose state is never kept.
  async start({ keys = null, prefix = DB_PREFIX } = {}) {
    keys = keys ?? loadOrCreateKeys();
    this.fiber = new Fiber();
    const doc = parseDocument(this.fiber.getDefaultConfig("testnet", this.cfg.ckbRpc), { schema: "failsafe" });
    doc.setIn(["fiber", "listening_addr"], "/ip4/127.0.0.1/tcp/8228");
    doc.setIn(["fiber", "bootnode_addrs"], []);
    doc.setIn(["fiber", "announce_listening_addr"], "false");
    await this.fiber.start(doc.toString({ lineWidth: 0 }), unhex(keys.fiber), unhex(keys.ckb), undefined, "info", prefix);
    this.info = await this.fiber.nodeInfo();
    return this.info;
  }

  async stop() {
    await this.fiber.stop();
  }

  async hubConnected(readiness) {
    const connected = (await this.fiber.listPeers()).peers.some((p) => p.pubkey === this.cfg.hubPubkey);
    if (connected && readiness) readiness.peerConnected ??= performance.now();
    return connected;
  }

  async connectHub(timeoutMs = 60000, readiness) {
    if (!(await this.hubConnected(readiness))) await this.fiber.connectPeer({ address: this.cfg.hubWs });
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await this.hubConnected(readiness)) return;
      await sleep(100);
    }
    throw new Error("the hub did not connect");
  }

  async hubChannels() {
    return (await this.fiber.listChannels({ pubkey: this.cfg.hubPubkey })).channels;
  }

  // Summary for the status line: connected, a ready channel, and how much can be spent.
  async status(readiness) {
    const connected = await this.hubConnected(readiness);
    const channels = await this.hubChannels();
    const ready = channels.filter((c) => c.state.state_name === "ChannelReady" && c.enabled);
    if (readiness) {
      const now = performance.now();
      for (const { state: { state_name } } of channels) {
        if (/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(state_name)) readiness.channelStates[state_name] ??= now;
      }
      if (ready.length > 0) readiness.firstEnabledChannel ??= now;
    }
    const spendable = ready.reduce((s, c) => s + BigInt(c.local_balance), 0n);
    return { connected, channels: ready.length, spendable };
  }

  async dryRun(leg, target_pubkey, readiness, path) {
    const observations = readiness && (readiness.dryRuns[leg] ??= {});
    const at = performance.now();
    const first = observations && !observations.first ? (observations.first = { at, path }) : null;
    const params = { target_pubkey, amount: ONE_CKB, keysend: true, dry_run: true };
    if (path === "trampoline") {
      params.trampoline_hops = [this.cfg.hubPubkey];
      params.max_fee_amount = "0x" + maxFeeShannons(ONE_CKB, this.cfg.hubFeePpm).toString(16);
    }
    try {
      await this.fiber.sendPayment(params);
      const completed = performance.now();
      if (observations) observations.success ??= { at: completed, duration: completed - at, path };
    } catch (e) {
      if (first) first.error = dryRunError(e);
      throw e;
    } finally {
      if (first) first.duration = performance.now() - at;
    }
  }

  // The trampoline probe checks the browser's route to the hub. The hub finds
  // its route to the researcher when a real payment arrives.
  async routeCheck(readiness) {
    const { hubPubkey, researcherPubkey } = this.cfg;
    await this.dryRun("hub", hubPubkey, readiness);
    if (!researcherPubkey) return;
    if (this.paymentRoute !== "full route" && strip0x(researcherPubkey) !== strip0x(hubPubkey)) {
      try {
        await this.dryRun("researcher", researcherPubkey, readiness, "trampoline");
        this.paymentRoute = "trampoline";
        return;
      } catch (e) {
        if (isNoRoute(e)) throw e;
        this.paymentRoute = "full route";
      }
    }
    await this.dryRun("researcher", researcherPubkey, readiness, "full route");
  }

  // `hubClosed` (optional, async) is asked after a failed route check: when it answers true the
  // hub has closed the channel, so no dry run can pass and the checks stop.
  async waitUsable(timeoutMs = 120000, readiness, hubClosed) {
    const end = Date.now() + timeoutMs;
    let last = "channel not ready";
    while (Date.now() < end) {
      try {
        const s = await this.status(readiness);
        if (s.connected && s.channels > 0) {
          try {
            await this.routeCheck(readiness);
          } catch (e) {
            if (hubClosed && await hubClosed().catch(() => false)) return { ...s, hubClosed: true };
            throw e;
          }
          return s;
        }
        last = s.connected ? "no ready channel" : "hub not connected";
        if (!s.connected) await this.connectHub(10000, readiness).catch(() => {});
      } catch (e) {
        last = e.message;
      }
      await sleep(500);
    }
    throw new Error(`the channel is not usable: ${last}`);
  }

  parseInvoice(invoice) {
    return this.fiber.parseInvoice({ invoice });
  }

  // The caller stores its purchase intent first and calls this once in pay(). Only resend()
  // may call it at most once more for the same offer and invoice, when both the browser node
  // and the server's payee check confirm nothing was paid. `maxFee` (shannons) replaces
  // Fiber's 0.5% default when the hub charges more.
  sendPayment(invoice, maxFee, path = "full route") {
    const params = { invoice };
    if (maxFee != null) params.max_fee_amount = "0x" + BigInt(maxFee).toString(16);
    if (path === "trampoline") params.trampoline_hops = [this.cfg.hubPubkey];
    return this.queue.run(() => this.fiber.sendPayment(params));
  }

  async getPayment(paymentHash) {
    const p = await this.fiber.getPayment({ payment_hash: paymentHash });
    return { ...p, payment_preimage: p.payment_preimage ? strip0x(p.payment_preimage) : null };
  }

  // Operator-funded channel, used by the pool fill tool: the operator's cells fund it and
  // the server signs only the operator's inputs. The shutdown script is the operator's, so
  // an honest close returns the funds; it is not a control, since a visitor runs this node
  // and can change it. The signing side's caps are what bound the loss.
  async openSponsored(ckb, slot, adminToken) {
    const auth = { authorization: `Bearer ${adminToken}`, "content-type": "application/json" };
    const { operatorLock } = await (await fetch(`/api/admin/config?slot=${slot}`, { headers: auth })).json();
    const r = await this.fiber.openChannelWithExternalFunding({
      pubkey: this.cfg.hubPubkey,
      funding_amount: "0x" + (BigInt(ckb) * 100000000n).toString(16),
      public: false,
      shutdown_script: operatorLock,
      funding_lock_script: operatorLock,
    });
    const res = await fetch("/api/admin/sign", { method: "POST", headers: auth, body: JSON.stringify({ tx: r.unsigned_funding_tx, slot }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    const s = await this.fiber.submitSignedFundingTx({ channel_id: r.channel_id, signed_funding_tx: body.tx });
    return { channel_id: s.channel_id, funding_tx_hash: strip0x(s.funding_tx_hash) };
  }
}
