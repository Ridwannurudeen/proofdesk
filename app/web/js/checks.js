// The buyer's checks on an offer. They run before the pay button is enabled and again at
// the moment of payment. Pure functions: they take already-parsed data, so they run the
// same in the page and in unit tests.
import { strip0x } from "./util.js";

// fiber-js 0.10.1 parse_invoice gives attrs as snake_case single-key objects, e.g.
// {"hash_algorithm":"sha256"}, {"payee_public_key":"02..."}, {"expiry_time":"0xe10"}
// (seconds), {"udt_script":"0x..."}, and data.timestamp in milliseconds (checked against
// real invoices in test/ui). An invoice without hash_algorithm uses ckb_hash.

export function invoiceFields(parsed) {
  const inv = parsed.invoice ?? parsed;
  const attrs = inv.data?.attrs ?? [];
  const names = attrs.flatMap((a) => Object.keys(a));
  const duplicates = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  const attr = (name) => attrs.find((a) => Object.prototype.hasOwnProperty.call(a, name))?.[name];
  const expirySecs = attr("expiry_time");
  return {
    currency: inv.currency,
    amount: inv.amount != null ? BigInt(inv.amount) : null,
    paymentHash: strip0x(inv.data?.payment_hash),
    payee: attr("payee_public_key") != null ? strip0x(attr("payee_public_key")) : null,
    hashAlgorithm: attr("hash_algorithm") ?? null,
    timestampMs: inv.data?.timestamp != null ? BigInt(inv.data.timestamp) : null,
    expirySecs: expirySecs != null ? BigInt(expirySecs) : null,
    udt: attr("udt_script") ?? null,
    duplicates,
  };
}

const row = (id, label, ok, detail) => ({ id, label, ok, detail });

// 0. The challenge file is the one asked for, is for testnet, and (Version 2) has not
// expired. A visitor id (`<program>-u<16 hex>`) must carry expires_at, and paying needs at
// least 5 minutes left, so the challenge cannot expire while the payment settles. Stock
// challenges have no expires_at and never expire.
export const PAY_MARGIN_MS = 5 * 60000;
export function checkChallenge(challenge, challengeId, nowMs = Date.now()) {
  const idOk = challenge?.id === challengeId;
  const netOk = challenge?.network === "testnet";
  const rows = [
    row("challenge_id", "Challenge file is the one you opened", idOk, idOk ? `id ${challengeId}` : `file says ${JSON.stringify(challenge?.id)}, you opened ${challengeId}`),
    row("challenge_network", "Challenge is for testnet", netOk, netOk ? "testnet" : `network ${JSON.stringify(challenge?.network)}`),
  ];
  const visitor = /^(molecule-117|chrono-1705)-u[0-9a-f]{16}$/.test(challengeId ?? "");
  if (challenge && ("expires_at" in challenge || visitor)) {
    const exp = Date.parse(challenge.expires_at);
    const ok = Number.isFinite(exp) && exp > nowMs + PAY_MARGIN_MS;
    let detail;
    if (!("expires_at" in challenge)) detail = "a challenge you wrote must carry an expiry; this file has none";
    else if (!Number.isFinite(exp)) detail = `expires_at is not a time: ${JSON.stringify(challenge.expires_at)}`;
    else if (exp <= nowMs) detail = `expired ${new Date(exp).toISOString()}`;
    else if (!ok) detail = `expires ${new Date(exp).toISOString()}, in less than 5 minutes: too close to pay safely`;
    else detail = `open until ${new Date(exp).toISOString()}`;
    rows.push(row("challenge_expiry", "Challenge has not expired", ok, detail));
  }
  return rows;
}

// 0b. The challenge file is signed by your own maintainer key, so nobody between you and the
// maintainer (the server, the relay) can swap its image id, price or anything else.
// `sig` is {ok: boolean} from verify_challenge_signature run with `buyerKey`, or {error}.
export function checkSignature(sig, buyerKey, challengeKey) {
  const names = strip0x(challengeKey) === strip0x(buyerKey);
  let ok = false;
  let detail;
  if (sig?.error) detail = `no valid signature: ${sig.error}`;
  else if (!sig?.ok) detail = `the signature does not verify with your key ${strip0x(buyerKey)}: the file was changed or signed by someone else`;
  else if (!names) detail = `signed by your key, but the file names ${strip0x(challengeKey)}`;
  else {
    ok = true;
    detail = `signed by ${strip0x(buyerKey)}`;
  }
  return [row("signature", "Challenge file is signed by your key", ok, detail)];
}
// 1. Receipt verifies against the challenge's image_id. `journal` is the parsed result of
// verify_receipt, or null with `receiptError` when it threw.
export function checkReceipt(journal, receiptError, imageId) {
  return [
    row(
      "receipt",
      "Proof verifies against the challenge's program",
      journal != null,
      journal != null ? `image_id ${strip0x(imageId)}` : `verification failed: ${receiptError}`,
    ),
  ];
}

// 2. Journal names this challenge, and is sealed to both the challenge's maintainer key and
// the key this browser will open it with.
export function checkJournal(journal, challengeSha256, challengeKey, buyerKey) {
  if (!journal) return [row("challenge", "Proof is about this challenge", false, "no verified journal"), row("maintainer", "Report is sealed to your key", false, "no verified journal")];
  const c = strip0x(journal.challenge_sha256) === strip0x(challengeSha256);
  const M = strip0x(journal.M);
  const toChallenge = M === strip0x(challengeKey);
  const toBuyer = M === strip0x(buyerKey);
  let mDetail = `M = ${M}`;
  if (!toChallenge) mDetail = `sealed to ${M}, the challenge names ${strip0x(challengeKey)}`;
  else if (!toBuyer) mDetail = `sealed to ${M}, but your key is ${strip0x(buyerKey)}: you could pay and not open it`;
  return [
    row("challenge", "Proof is about this challenge", c, c ? `sha256 ${strip0x(challengeSha256)}` : `journal names ${strip0x(journal.challenge_sha256)}, challenge file is ${strip0x(challengeSha256)}`),
    row("maintainer", "Report is sealed to your key", toChallenge && toBuyer, mDetail),
  ];
}

// 3. Invoice terms: plain CKB, no duplicated attributes, sha256, hash == H, amount ==
// price, payee == journal payee, testnet, an explicit expiry that has not passed.
export function checkInvoice(fields, journal, priceShannons, nowMs = Date.now()) {
  const out = [];
  const ckbOk = fields.udt == null;
  out.push(row("udt", "Paid in CKB, not a token", ckbOk, ckbOk ? "CKB" : `invoice asks for a UDT token (${fields.udt})`));
  const dupOk = fields.duplicates.length === 0;
  out.push(row("duplicates", "Each invoice term appears once", dupOk, dupOk ? "no duplicated attributes" : `repeated: ${fields.duplicates.join(", ")}`));
  const algoOk = fields.hashAlgorithm === "sha256";
  out.push(row("hash_algorithm", "Invoice uses SHA-256", algoOk, algoOk ? "sha256" : `hash algorithm is ${JSON.stringify(fields.hashAlgorithm ?? "unset (ckb_hash)")}`));
  const H = journal ? strip0x(journal.H) : null;
  const hashOk = H != null && fields.paymentHash === H;
  out.push(row("payment_hash", "Paying reveals the proof's key (payment hash = H)", hashOk, hashOk ? `H = ${H}` : `invoice hash ${fields.paymentHash}, proof's H ${H ?? "unknown"}`));
  const price = BigInt(String(priceShannons));
  const amountOk = fields.amount === price;
  out.push(row("amount", "Amount equals the bounty price", amountOk, amountOk ? `${price} shannons` : `invoice asks ${fields.amount ?? "no amount"}, price is ${price}`));
  const payee = journal ? strip0x(journal.payee) : null;
  const payeeOk = payee != null && fields.payee === payee;
  out.push(row("payee", "Money goes to the researcher named in the proof", payeeOk, payeeOk ? `payee ${payee}` : `invoice pays ${fields.payee ?? "unnamed"}, proof names ${payee ?? "unknown"}`));
  const netOk = fields.currency === "Fibt";
  out.push(row("network", "Testnet invoice", netOk, netOk ? "Fibt (testnet)" : `currency ${fields.currency}`));
  let expOk = false;
  let expDetail;
  if (fields.timestampMs == null) expDetail = "invoice has no timestamp";
  else if (fields.expirySecs == null) expDetail = "invoice has no explicit expiry";
  else {
    const expiresAt = Number(fields.timestampMs + fields.expirySecs * 1000n);
    expOk = expiresAt > nowMs;
    expDetail = `${expOk ? "expires" : "expired"} ${new Date(expiresAt).toISOString()}`;
  }
  out.push(row("expiry", "Invoice has not expired", expOk, expDetail));
  return out;
}

export const allPass = (rows) => rows.length > 0 && rows.every((r) => r.ok);
