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
// "closed" when exactly that channel is listed, Closed, with a pending_tlcs array that is either
// empty with zero offered and received TLC balances, or non-empty with every status exactly
// {"Inbound":"AnnounceWaitAck"} and every payment_hash equal to `paymentHash` (the offer's own,
// with or without 0x). A Closed channel is "busy" with any other pending TLC, with
// balances but no pending TLCs, or with no pending_tlcs field and a non-zero balance, and
// "unknown" with no pending_tlcs field and zero balances. "unknown" for everything else,
// including a missing or malformed quantity or a malformed pending_tlcs field. A missing
// pending_tlcs is not required for idle, but always is for closed. Never "idle" or "closed" on
// doubt.
export function classifyHubChannel(result, channelId, paymentHash) {
  if (!result || typeof result !== "object" || !Array.isArray(result.channels)) return "unknown";
  const found = result.channels.filter((c) => c && typeof c === "object" && typeof c.channel_id === "string" && c.channel_id.toLowerCase() === channelId);
  if (found.length !== 1) return "unknown";
  const [c] = found;
  if (!QUANTITY.test(c.offered_tlc_balance ?? "") || !QUANTITY.test(c.received_tlc_balance ?? "")) return "unknown";
  if (c.pending_tlcs != null && !Array.isArray(c.pending_tlcs)) return "unknown";
  const balances = BigInt(c.offered_tlc_balance) > 0n || BigInt(c.received_tlc_balance) > 0n;
  const inFlight = balances || (c.pending_tlcs?.length ?? 0) > 0;
  if (c.state?.state_name === "Closed") {
    if (!Array.isArray(c.pending_tlcs)) return balances ? "busy" : "unknown";
    if (c.pending_tlcs.length === 0) return balances ? "busy" : "closed";
    const own = hashKey(paymentHash);
    return own != null && c.pending_tlcs.every((tlc) => announceWaitAck(tlc) && hashKey(tlc.payment_hash) === own) ? "closed" : "busy";
  }
  if (inFlight) return "busy";
  return c.state?.state_name === "ChannelReady" ? "idle" : "unknown";
}

// A payment hash as 64 lowercase hex characters without 0x, or null.
function hashKey(h) {
  return typeof h === "string" && /^(0x)?[0-9a-f]{64}$/i.test(h) ? h.replace(/^0x/i, "").toLowerCase() : null;
}

// The payment hashes of pending TLCs on the hub's channels that `keep` selects, or null when
// the answer has no channel list. A malformed channel or TLC is skipped and every hash that does
// parse is kept, so one odd entry never hides another.
function listedHashes(result, keep) {
  if (!result || typeof result !== "object" || !Array.isArray(result.channels)) return null;
  const out = new Set();
  for (const c of result.channels) {
    if (!c || typeof c !== "object" || !keep(c) || !Array.isArray(c.pending_tlcs)) continue;
    for (const tlc of c.pending_tlcs) {
      const h = hashKey(tlc?.payment_hash);
      if (h != null) out.add(h);
    }
  }
  return out;
}

// The payment hashes held by pending TLCs on every channel the hub lists that is not
// ChannelReady (Closed, closing, shutting down, or any other state), or null when the answer has
// no channel list. When the hub closes a channel on chain, the commitment it broadcasts can still
// hold such a TLC (Fiber builds it with AnnounceWaitAck TLCs too); if anyone later pays the same
// hash through the hub, the hub learns the preimage and can claim that old TLC on chain as well.
// So these hashes must never be paid again.
export function taintedHashes(result) {
  return listedHashes(result, (c) => c.state?.state_name !== "ChannelReady");
}

// The payment hashes of pending TLCs on any channel the hub lists, ready or not, or null when the
// answer has no channel list. A payment to one of these is in flight through the hub.
export function pendingHashes(result) {
  return listedHashes(result, () => true);
}

// Whether any channel that is not ChannelReady lists pending TLCs (well formed or not).
function nonReadyPending(result) {
  return result.channels.some((c) => c && typeof c === "object" && c.state?.state_name !== "ChannelReady" &&
    c.pending_tlcs != null && (!Array.isArray(c.pending_tlcs) || c.pending_tlcs.length > 0));
}

// The ids among `ids` (unpaid, unretired offers) that are held off sale for now: a pending TLC on
// any hub channel carries the offer's payment hash, so a payment to it is in flight, and selling
// it again could pay the same hash twice. An offer whose invoice the hub cannot parse within
// `parseMs` is held too while any channel that is not ready lists pending TLCs. Recomputed from
// `list` (a list_channels result) on every call and never stored; with no list (the hub could
// not be read) nothing is held, so serving goes on.
export async function heldOffers({ catalog, ids, list, parseMs = 1000 }) {
  const held = new Set();
  const pending = pendingHashes(list);
  if (pending == null || (pending.size === 0 && !nonReadyPending(list))) return held;
  await Promise.all(ids.map(async (id) => {
    const invoice = catalog.invoiceText(id);
    if (invoice == null) return;
    let timer;
    try {
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("parse timed out")), parseMs); });
      if (pending.has(await Promise.race([catalog.hashOf(id, invoice), late]))) held.add(id);
    } catch {
      if (nonReadyPending(list)) held.add(id);
    } finally {
      clearTimeout(timer);
    }
  }));
  return held;
}

// The hub's list_channels {include_closed: true}, shared by the hold, the quarantine sweep and the
// hub-status answers (seen()), reused for `ttlMs` unless read with `fresh`. Concurrent reads share
// one hub call. read() answers null when the hub cannot be read, and that answer is reused for
// `ttlMs` too, so a hub that hangs delays one request at most every `ttlMs`; it logs once until a
// read succeeds again.
export class HubChannelList {
  constructor({ hub, ttlMs = 5000, now = () => Date.now(), log = console.warn }) {
    this.hub = hub;
    this.ttlMs = ttlMs;
    this.now = now;
    this.log = log;
    this.last = null;
    this.inflight = null;
    this.failing = false;
  }

  seen(result) {
    if (Array.isArray(result?.channels)) this.last = { at: this.now(), result };
  }

  async read({ fresh = false } = {}) {
    if (!fresh && this.last && this.now() - this.last.at < this.ttlMs) return this.last.result;
    this.inflight ??= this.hub.call("list_channels", [{ include_closed: true }]).then((result) => {
      if (!Array.isArray(result?.channels)) throw new Error("malformed channel list");
      this.seen(result);
      this.failing = false;
      return result;
    }).catch((e) => {
      if (!this.failing) this.log(`hub channel list unavailable, nothing held: ${e.message}`);
      this.failing = true;
      // A failed fresh read keeps a list still within its reuse window.
      if (this.last?.result && this.now() - this.last.at < this.ttlMs) return this.last.result;
      this.last = { at: this.now(), result: null };
      return null;
    }).finally(() => { this.inflight = null; });
    return this.inflight;
  }
}

// The quarantine sweep: asks the hub for every channel, closed ones included (or reads
// `answer`, a list_channels result already fetched for a hub-status request), and retires every
// unpaid, unretired offer whose payment hash taintedHashes() returns. Never touches a paid offer
// or a hash seen only on a ChannelReady channel. With no channel list (a hub error) it retires
// nothing; malformed entries in a list are skipped and every hash that parses still counts. An
// offer whose invoice the hub cannot parse is skipped here (heldOffers() keeps it off sale). Logs at most one line per run,
// with offer ids and counts only. Never throws. Returns the ids it retired.
export async function quarantineTainted({ hub, catalog, answer, log = console.warn }) {
  try {
    let tainted = null;
    try {
      tainted = taintedHashes(answer !== undefined ? answer : await hub.call("list_channels", [{ include_closed: true }]));
    } catch {
      tainted = null;
    }
    if (tainted == null) {
      log("quarantine sweep: the hub's channel list could not be read; nothing retired");
      return [];
    }
    if (tainted.size === 0) return [];
    const retired = [];
    let unread = 0;
    for (const id of catalog.allOfferIds()) {
      if (!catalog.isOpen(id)) continue;
      const invoice = catalog.invoiceText(id);
      if (invoice == null) continue;
      let hash;
      try {
        hash = await catalog.hashOf(id, invoice);
      } catch {
        unread++;
        continue;
      }
      if (tainted.has(hash) && catalog.isOpen(id) && catalog.retire(id, "hub_closed_channel")) retired.push(id);
    }
    if (retired.length || unread) log(`quarantine sweep: retired ${retired.length} offer(s)${retired.length ? ` (${retired.join(", ")})` : ""}${unread ? `; ${unread} offer(s) could not be checked` : ""}`);
    return retired;
  } catch (e) {
    log(`quarantine sweep failed: ${e.message}`);
    return [];
  }
}

function announceWaitAck(tlc) {
  const status = tlc?.status;
  if (!status || typeof status !== "object" || Array.isArray(status)) return false;
  const keys = Object.keys(status);
  return keys.length === 1 && keys[0] === "Inbound" && status.Inbound === "AnnounceWaitAck";
}

export class HubChannelStatus {
  // `onAnswer` is called with every list_channels result the hub returns (for the quarantine sweep).
  constructor({ hub, ttlMs = 0, timeoutMs = 2000, now = () => Date.now(), onAnswer = () => {} }) {
    this.hub = hub;
    this.onAnswer = onAnswer;
    this.ttlMs = Math.max(0, Math.min(ttlMs, 2000));
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.cache = new Map();
    this.inflight = new Map();
  }

  // `hash` is the offer's payment hash, which a closed answer must match. `fresh` starts its own
  // hub call; plain calls share one already in flight for the same channel and hash. The answer
  // is { status, checked_at, held }: `held` is true only with "closed" when the hub's list shows
  // a pending TLC with `hash` on a channel that is not ready (see taintedHashes()).
  async check(channelId, { fresh = false, hash = null } = {}) {
    if (fresh) return this.ask(channelId, hash);
    const key = `${channelId}/${hash}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;
    if (this.inflight.has(key)) return this.inflight.get(key);
    const p = this.ask(channelId, hash).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  async ask(channelId, hash) {
    const key = `${channelId}/${hash}`;
    const startedAt = this.now();
    let status = "unknown";
    let held = false;
    let timer;
    try {
      const r = await Promise.race([
        this.hub.call("list_channels", [{ include_closed: true }]),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), this.timeoutMs); }),
      ]);
      this.onAnswer(r);
      status = classifyHubChannel(r, channelId, hash);
      held = status === "closed" && hashKey(hash) != null && taintedHashes(r)?.has(hashKey(hash)) === true;
    } catch {
      status = "unknown";
    } finally {
      clearTimeout(timer);
    }
    const value = { status, checked_at: new Date(this.now()).toISOString(), held };
    if (status !== "unknown" && this.ttlMs > 0) {
      const prev = this.cache.get(key);
      if (!prev || prev.at <= startedAt) this.cache.set(key, { at: startedAt, value });
    } else {
      this.cache.delete(key);
    }
    return value;
  }
}
