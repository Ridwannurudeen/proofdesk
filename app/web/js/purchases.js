// Purchase intents, stored before any payment is sent. One record per offer: once an
// offer has an intent, pay() never sends a payment for it again. A sent payment that the
// browser node lost can be resent at most once (resends <= 1) with the same invoice and
// payment hash, only after both the browser node's channel and the server's payee check
// confirm nothing was paid.
//
// States:
//   intent   stored, sendPayment not yet confirmed by the node
//   sent     the node accepted the payment; waiting for it to settle
//   paid     Success, but no verified preimage yet
//   settled  Success, with a preimage that hashes to H
//   failed   the node reported Failed (no money moved); the offer is closed for this browser
//   lost     an intent with no payment known to the node (the tab closed between storing the
//            intent and sending); the offer is closed for this browser
//   abandoned a sent payment stuck in this browser's node that the hub saw nothing of
//            (or a closed channel) and the payee confirmed unpaid; set aside on a press
//            and never resent, resumed or followed again; the offer is closed for this
//            browser. reason is absent for an idle hub, "channel_closed" for a closed channel
//            holding this payment (the server withdrew the offer) and "channel_closed_empty"
//            for a closed channel holding none of it.
const PREFIX = "proofdesk.purchase.";

function readRecord(value) {
  const rec = JSON.parse(value);
  // Earlier builds wrote this error only after the node explicitly reported Success.
  if (rec.state === "failed" && rec.error === "the returned key does not hash to H") {
    return { ...rec, state: "paid", opening_error: "We could not verify the opening value." };
  }
  return rec;
}

export function get(storage, offerId) {
  const v = storage.getItem(PREFIX + offerId);
  return v ? readRecord(v) : null;
}

export function all(storage) {
  const out = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k.startsWith(PREFIX)) out.push(readRecord(storage.getItem(k)));
  }
  return out.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

const BLOCKING = new Set(["intent", "sent", "paid", "settled"]);

// The purchase that stops any other offer of this challenge being paid: one in flight or
// already settled. Failed, lost and abandoned purchases do not block.
export function blocking(storage, challengeId) {
  return all(storage).find((r) => r.challenge_id === challengeId && BLOCKING.has(r.state)) ?? null;
}

// Returns the new record, or throws. This is the single gate in front of sendPayment: one
// record per offer, one per payment hash, and none while the challenge has a blocking one.
export function begin(storage, { offer_id, challenge_id, payment_hash, invoice, route, snapshot = null, buyer_channel = null, feeCap = null }) {
  if (storage.getItem(PREFIX + offer_id) !== null) throw new Error("this offer already has a payment; a second one is never sent");
  if (all(storage).some((r) => r.payment_hash === payment_hash)) throw new Error("this payment hash already has a purchase; a second one is never sent");
  const b = blocking(storage, challenge_id);
  if (b) throw new Error(`this challenge already has an open or settled purchase (offer ${b.offer_id})`);
  // `snapshot`: the exact challenge file (base64), its signature and the offer that were
  // checked before paying, kept so the report can be opened again even when the server no
  // longer has them (a visitor challenge is removed when it expires).
  const rec = { offer_id, challenge_id, payment_hash, invoice, route, state: "intent", created_at: new Date().toISOString(), ...(snapshot ? { snapshot } : {}), ...(buyer_channel ? { buyer_channel } : {}), ...(feeCap != null ? { feeCap: String(feeCap) } : {}) };
  try {
    storage.setItem(PREFIX + offer_id, JSON.stringify(rec));
  } catch (e) {
    throw new Error(`could not store the purchase in this browser (${e.name ?? "storage error"}); not paying`);
  }
  if (storage.getItem(PREFIX + offer_id) === null) throw new Error("could not store the purchase intent; not paying");
  return rec;
}

// The challenge and offer a purchase was made against, or null.
export function snapshot(storage, offerId) {
  return get(storage, offerId)?.snapshot ?? null;
}

const ORDER = { intent: 0, sent: 1, failed: 2, lost: 2, abandoned: 2, paid: 3, settled: 4 };

export function update(storage, offerId, patch) {
  const rec = get(storage, offerId);
  if (!rec) throw new Error(`no purchase for offer ${offerId}`);
  if (patch.state && ORDER[patch.state] < ORDER[rec.state]) return rec; // never move backwards
  if (rec.state === "settled" || rec.state === "abandoned") return rec;
  const next = { ...rec, ...patch, updated_at: new Date().toISOString() };
  storage.setItem(PREFIX + offerId, JSON.stringify(next));
  return next;
}

// The one way into "abandoned": only from "sent", stamped before anything else happens. Returns
// the stored record, or null when the record is no longer "sent".
export function abandon(storage, offerId, reason = null) {
  const rec = get(storage, offerId);
  if (rec?.state !== "sent") return null;
  const next = { ...rec, state: "abandoned", abandoned_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...(reason ? { reason } : {}) };
  storage.setItem(PREFIX + offerId, JSON.stringify(next));
  return get(storage, offerId)?.state === "abandoned" ? next : null;
}

// A late channel observation can fill in the receipt without changing the purchase.
export function recordBuyerChannel(storage, offerId, channelId) {
  const rec = get(storage, offerId);
  if (!rec || !["paid", "settled"].includes(rec.state) || rec.fiber?.channel_id || rec.buyer_channel?.id !== channelId) return;
  storage.setItem(PREFIX + offerId, JSON.stringify({ ...rec, fiber: { ...rec.fiber, channel_id: channelId } }));
}

export const open = (storage) => all(storage).filter((r) => r.state === "intent" || r.state === "sent" || r.state === "paid");
export const closedOfferIds = (storage) => all(storage).map((r) => r.offer_id);
