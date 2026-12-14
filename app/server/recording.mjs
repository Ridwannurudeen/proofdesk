// The "recorded run": a record of one real full purchase on testnet, written only by the
// end-to-end test (test/e2e/run.mjs, part 2) from the values it observed. The page shows it
// when the live path cannot be used, with a plain label that it is a recording. The
// receipt, the key k and the replays are re-checked live in the visitor's browser; only the
// payment itself is from the recording.
//
// The server serves it only when PROOFDESK_RECORDED_RUN names a file that passes
// validateRecording. Nothing else ever writes one.
import crypto from "node:crypto";
import fs from "node:fs";

export const RECORDING_KIND = "proofdesk-recorded-run/v1";
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const HEX32 = /^[0-9a-f]{64}$/;
const SIG = /^[0-9a-f]{128}$/;
const PUBKEY = /^0[23][0-9a-f]{64}$/;
const strip = (s) => String(s ?? "").replace(/^0x/, "").toLowerCase();

export function buildRecording({ challengeId, challengeBytes, challengeSignature, offer, maintainerPubkey, payment, replay, reportSha256, recordedAt = new Date() }) {
  return {
    kind: RECORDING_KIND,
    source: "test/e2e/run.mjs full purchase on CKB testnet",
    recorded_at: recordedAt.toISOString(),
    network: "testnet",
    challenge: { id: challengeId, file_b64: Buffer.from(challengeBytes).toString("base64"), sha256: sha(challengeBytes), signature: strip(challengeSignature) },
    offer: { offer_id: offer.offer_id, receipt_b64: offer.receipt_b64, invoice: offer.invoice, meta: offer.meta },
    maintainer_pubkey: strip(maintainerPubkey),
    payment: {
      payment_hash: strip(payment.payment_hash),
      preimage: strip(payment.preimage),
      amount: String(payment.amount),
      fee: String(payment.fee),
      settle_ms: payment.settle_ms,
      buyer_node: strip(payment.buyer_node),
      hub: strip(payment.hub),
      researcher: strip(payment.researcher),
      buyer_channel_id: payment.buyer_channel_id,
    },
    replay: { old: replay.old, fixed: replay.fixed },
    report_sha256: strip(reportSha256),
  };
}

// Throws with the first problem found.
export function validateRecording(r) {
  const fail = (m) => {
    throw new Error(`recording rejected: ${m}`);
  };
  if (!r || r.kind !== RECORDING_KIND) fail(`kind must be ${RECORDING_KIND}`);
  if (r.network !== "testnet") fail("network must be testnet");
  if (Number.isNaN(Date.parse(r.recorded_at))) fail("recorded_at is not a date");
  const file = Buffer.from(r.challenge?.file_b64 ?? "", "base64");
  if (file.length === 0 || sha(file) !== r.challenge.sha256) fail("the challenge file does not match its sha256");
  let challenge;
  try {
    challenge = JSON.parse(file.toString("utf8"));
  } catch {
    fail("the challenge file is not JSON");
  }
  if (challenge.id !== r.challenge.id) fail("the challenge file names a different id");
  // Checked against the visitor's own key in the browser; here only its form.
  if (!SIG.test(r.challenge.signature ?? "")) fail("the challenge signature is missing");
  if (challenge.network !== "testnet") fail("the challenge is not for testnet");
  if (strip(challenge.maintainer_pubkey) !== r.maintainer_pubkey || !PUBKEY.test(r.maintainer_pubkey)) fail("maintainer key does not match the challenge");
  if (!r.offer?.offer_id || !r.offer.receipt_b64 || !r.offer.invoice) fail("the offer is incomplete");
  if (r.offer.meta?.challenge_id !== r.challenge.id) fail("the offer is for another challenge");
  const p = r.payment ?? {};
  if (!HEX32.test(p.payment_hash) || !HEX32.test(p.preimage)) fail("payment hash and preimage must be 32-byte hex");
  if (sha(Buffer.from(p.preimage, "hex")) !== p.payment_hash) fail("sha256(preimage) is not the payment hash");
  if (BigInt(p.amount) !== BigInt(String(challenge.price_shannons))) fail("the amount paid is not the challenge's price");
  for (const k of ["buyer_node", "hub", "researcher"]) if (!PUBKEY.test(p[k])) fail(`payment.${k} is not a public key`);
  if (r.replay?.old?.verdict !== "fails" || r.replay?.fixed?.verdict !== "passes") fail("the recorded replays are not old=fails, fixed=passes");
  if (!HEX32.test(r.report_sha256)) fail("report_sha256 missing");
  return r;
}

// Checks that need this server: the recording is sealed to this server's maintainer key,
// its offer was really paid here (consumed), so its k unlocks nothing still for sale, and the
// hub's own parse of the recorded invoice agrees on hash, payee (the researcher) and amount.
// ctx: {maintainerPubkey, isConsumed(offerId), parseInvoice(invoice)}
export async function checkRecordingAgainst(r, ctx) {
  validateRecording(r);
  const fail = (m) => {
    throw new Error(`recording rejected: ${m}`);
  };
  if (r.maintainer_pubkey !== strip(ctx.maintainerPubkey)) fail("it is not sealed to this server's maintainer key");
  if (!ctx.isConsumed(r.offer.offer_id)) fail(`offer ${r.offer.offer_id} has not been paid on this server; serving its key would open an offer still for sale`);
  let inv;
  try {
    inv = (await ctx.parseInvoice(r.offer.invoice)).invoice;
  } catch (e) {
    fail(`the recorded invoice cannot be parsed: ${e.message}`);
  }
  if (strip(inv.data?.payment_hash) !== r.payment.payment_hash) fail("the recorded invoice has a different payment hash");
  const payee = strip((inv.data?.attrs ?? []).find((a) => "payee_public_key" in a)?.payee_public_key);
  if (payee !== r.payment.researcher) fail("the invoice's payee is not the recorded researcher");
  if (inv.amount == null || BigInt(inv.amount) !== BigInt(r.payment.amount)) fail("the invoice's amount is not the amount recorded");
  return r;
}

export async function loadRecording(file, ctx) {
  return checkRecordingAgainst(JSON.parse(fs.readFileSync(file, "utf8")), ctx);
}
