// Liquidity on the hub -> researcher leg. Pure helpers shared by the operator tool
// (tools/hub-ops.mjs) and the public server's read-only health answer.

export const toBig = (hex) => BigInt(hex ?? "0x0");

// The hub's ready channels with one peer, most outbound first. Only public, plain-CKB
// channels count: buyers route by the public graph, and a UDT channel cannot carry CKB.
export function pairChannels(channels, peer) {
  return channels
    .filter((c) => c.pubkey === peer && c.state.state_name === "ChannelReady" && c.enabled && c.is_public && !c.funding_udt_type_script)
    .map((c) => ({ id: c.channel_id, outpoint: c.channel_outpoint, isPublic: c.is_public, out: toBig(c.local_balance), in: toBig(c.remote_balance), inflight: toBig(c.offered_tlc_balance) + toBig(c.received_tlc_balance) + BigInt((c.pending_tlcs ?? []).length) }))
    .sort((a, b) => (a.out === b.out ? 0 : a.out > b.out ? -1 : 1));
}

// The circle for the self-payment: back over the channel where the researcher holds the
// most (it must hold at least `amount`), out over a different channel that can carry it.
// Null when no such pair exists.
export function pickLoop(pair, amount) {
  const a = BigInt(amount);
  const back = [...pair].filter((c) => c.in >= a).sort((x, y) => (x.in === y.in ? 0 : x.in > y.in ? -1 : 1))[0];
  if (!back) return null;
  const out = pair.filter((c) => c.id !== back.id && c.out >= a)[0];
  return out ? { out, back } : null;
}

// How many more sales of `price` the leg can carry. One payment goes over one channel (no
// multi-part payments), so each channel carries floor(out / (price)) on its own.
export function forecast(pair, price, minSales) {
  const p = BigInt(price);
  const salesLeft = pair.reduce((n, c) => n + (p > 0n ? c.out / p : 0n), 0n);
  const maxOut = pair.reduce((m, c) => (c.out > m ? c.out : m), 0n);
  const totalOut = pair.reduce((s, c) => s + c.out, 0n);
  const problems = [];
  if (pair.length < 2) problems.push(`only ${pair.length} ready channel(s) to the researcher; the SPEC asks for two, so one force-close (issue 1791) stops sales`);
  if (maxOut < p) problems.push(`no channel can carry one sale of ${p} shannons`);
  else if (salesLeft < BigInt(minSales)) problems.push(`about ${salesLeft} sale(s) left before liquidity runs out (warning below ${minSales})`);
  return { channels: pair.length, maxOut, totalOut, salesLeft, ok: maxOut >= p, warn: problems.length > 0, problems };
}

// Rebalance plan: for each channel below `target` outbound, how much the researcher should
// send back over it. Never more than the researcher can spend on that channel minus `keep`.
export function rebalancePlan(pair, target, keep) {
  const t = BigInt(target);
  const k = BigInt(keep);
  if (k < 0n) throw new Error("keep must not be negative");
  if (t <= 0n) throw new Error("target must be positive");
  return pair
    .filter((c) => c.out < t)
    .map((c) => {
      const want = t - c.out;
      const can = c.in > k ? c.in - k : 0n;
      return { ...c, send: want < can ? want : can };
    })
    .filter((c) => c.send > 0n);
}

// Payee-side invoice status derived from the receiver node's get_invoice RPC.
// "unpaid" only when the invoice clearly has not been paid and cannot still receive a
// payment (Open, Expired, Cancelled). Errors, timeouts, missing invoices, mismatched
// hashes, and unexpected shapes all map to "unknown", never "unpaid".
export function classifyInvoiceStatus(result, expectedHash = null) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return "unknown";
  if (expectedHash && result.invoice?.data?.payment_hash != null) {
    const got = String(result.invoice.data.payment_hash).replace(/^0x/i, "").toLowerCase();
    if (got !== expectedHash.toLowerCase()) return "unknown";
  }
  switch (result.status) {
    case "Open":
    case "Expired":
    case "Cancelled":
      return "unpaid";
    case "Received":
    case "Paid":
      return "paid";
    default:
      return "unknown";
  }
}

export class PayeeStatus {
  constructor({ receiver, researcherPubkey = "", lookup, isSettled = () => false, ttlMs = 0, timeoutMs = 2000, now = () => Date.now() }) {
    this.receiver = receiver;
    this.researcherPubkey = researcherPubkey.toLowerCase();
    this.lookup = lookup;
    this.isSettled = isSettled;
    this.ttlMs = Math.max(0, Math.min(ttlMs, 2000));
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.cache = new Map();
    this.inflight = new Map();
  }

  async check(offerId, { fresh = false } = {}) {
    if (this.isSettled(offerId)) return { status: "paid", checked_at: new Date(this.now()).toISOString() };
    if (fresh) return this.ask(offerId);
    const hit = this.cache.get(offerId);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;
    if (this.inflight.has(offerId)) return this.inflight.get(offerId);
    const p = this.ask(offerId).finally(() => this.inflight.delete(offerId));
    this.inflight.set(offerId, p);
    return p;
  }

  async ask(offerId) {
    const startedAt = this.now();
    let target;
    try {
      target = await this.lookup(offerId);
    } catch {
      return { status: "unknown", checked_at: new Date(this.now()).toISOString() };
    }
    if (!target) throw Object.assign(new Error("unknown offer"), { status: 404 });
    let status = "unknown";
    if (this.receiver && target.hash && (!this.researcherPubkey || target.payee?.toLowerCase() === this.researcherPubkey)) {
      let timer;
      try {
        const r = await Promise.race([
          this.receiver.call("get_invoice", [{ payment_hash: "0x" + target.hash }]),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), this.timeoutMs); }),
        ]);
        status = classifyInvoiceStatus(r, target.hash);
      } catch {
        status = "unknown";
      } finally {
        clearTimeout(timer);
      }
    }
    const value = { status, checked_at: new Date(this.now()).toISOString() };
    if ((status === "unpaid" || status === "paid") && this.ttlMs > 0) {
      const prev = this.cache.get(offerId);
      if (!prev || prev.at <= startedAt) this.cache.set(offerId, { at: startedAt, value });
    } else {
      this.cache.delete(offerId);
    }
    return value;
  }
}

export const CHANNEL_ID = /^0x[0-9a-f]{64}$/;
const QUANTITY = /^0x[0-9a-f]+$/i;

// What the hub's own list_channels says about one buyer channel. "idle" only when exactly that
// channel is listed, ChannelReady, with zero offered and received TLC balances and, when the
// field is present, no pending TLCs; "busy" when it is listed with any of those non-zero;
// "unknown" for everything else, including a missing or malformed quantity or a malformed
// pending_tlcs field. A missing pending_tlcs is not required for idle. Never "idle" on doubt.
export function classifyHubChannel(result, channelId) {
  if (!result || typeof result !== "object" || !Array.isArray(result.channels)) return "unknown";
  const found = result.channels.filter((c) => c && typeof c === "object" && typeof c.channel_id === "string" && c.channel_id.toLowerCase() === channelId);
  if (found.length !== 1) return "unknown";
  const [c] = found;
  if (!QUANTITY.test(c.offered_tlc_balance ?? "") || !QUANTITY.test(c.received_tlc_balance ?? "")) return "unknown";
  if (c.pending_tlcs != null && !Array.isArray(c.pending_tlcs)) return "unknown";
  if (BigInt(c.offered_tlc_balance) > 0n || BigInt(c.received_tlc_balance) > 0n || (c.pending_tlcs?.length ?? 0) > 0) return "busy";
  return c.state?.state_name === "ChannelReady" ? "idle" : "unknown";
}

export class HubChannelStatus {
  constructor({ hub, ttlMs = 0, timeoutMs = 2000, now = () => Date.now() }) {
    this.hub = hub;
    this.ttlMs = Math.max(0, Math.min(ttlMs, 2000));
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.cache = new Map();
    this.inflight = new Map();
  }

  // `fresh` starts its own hub call; plain calls share one already in flight.
  async check(channelId, { fresh = false } = {}) {
    if (fresh) return this.ask(channelId);
    const hit = this.cache.get(channelId);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;
    if (this.inflight.has(channelId)) return this.inflight.get(channelId);
    const p = this.ask(channelId).finally(() => this.inflight.delete(channelId));
    this.inflight.set(channelId, p);
    return p;
  }

  async ask(channelId) {
    const startedAt = this.now();
    let status = "unknown";
    let timer;
    try {
      const r = await Promise.race([
        this.hub.call("list_channels", [{}]),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), this.timeoutMs); }),
      ]);
      status = classifyHubChannel(r, channelId);
    } catch {
      status = "unknown";
    } finally {
      clearTimeout(timer);
    }
    const value = { status, checked_at: new Date(this.now()).toISOString() };
    if (status !== "unknown" && this.ttlMs > 0) {
      const prev = this.cache.get(channelId);
      if (!prev || prev.at <= startedAt) this.cache.set(channelId, { at: startedAt, value });
    } else {
      this.cache.delete(channelId);
    }
    return value;
  }
}
