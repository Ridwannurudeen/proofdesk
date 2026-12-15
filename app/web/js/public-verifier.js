import { loadVerifier, verifyReceipt, verifyChallengeSignature } from "./verifier.js";
import { el, fill, fromBase64, sha256Hex, strip0x } from "./util.js";

const form = document.getElementById("verify");
const button = form.querySelector("button");
const result = document.getElementById("verification-result");
const individual = document.getElementById("individual-files");
const selected = (id) => document.getElementById(id).files[0];
const receiptLimit = 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });

async function read(file, limit, label) {
  if (!file) throw new Error(`Choose a ${label}.`);
  if (file.size === 0 || file.size > limit) throw new Error(`The ${label} is empty or too large.`);
  return new Uint8Array(await file.arrayBuffer());
}

async function evidence() {
  const bundle = selected("package");
  if (bundle) {
    const value = JSON.parse(utf8.decode(await read(bundle, 2 * receiptLimit, "verification package")));
    if (value?.version !== 1) throw new Error("Unsupported verification package version.");
    const { challenge_b64, signature, receipt_b64, meta } = value;
    if (typeof challenge_b64 !== "string" || typeof signature !== "string" || typeof receipt_b64 !== "string" || !meta) {
      throw new Error("The verification package is incomplete.");
    }
    return { bytes: fromBase64(challenge_b64), signature, receipt: fromBase64(receipt_b64), meta };
  }
  const [bytes, sig, receipt, metaBytes] = await Promise.all([
    read(selected("challenge"), 16 * 1024, "signed challenge file"),
    read(selected("signature"), 256, "challenge signature"),
    read(selected("receipt"), receiptLimit, "proof receipt"),
    selected("metadata") && read(selected("metadata"), 16 * 1024, "offer metadata file"),
  ]);
  return { bytes, signature: utf8.decode(sig), receipt, meta: metaBytes && JSON.parse(utf8.decode(metaBytes)) };
}

form.addEventListener("change", (event) => {
  if (event.target.id === "package") {
    if (selected("package")) individual.open = false;
  } else {
    document.getElementById("package").value = "";
  }
  if (!button.disabled) fill(result);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  const inputs = [...form.querySelectorAll("input")];
  for (const input of inputs) input.disabled = true;
  fill(result, el("p", { class: "muted" }, "Verifying…"));
  try {
    const { bytes, signature, receipt, meta } = await evidence();
    if (bytes.length === 0 || bytes.length > 16 * 1024 || receipt.length === 0 || receipt.length > receiptLimit) {
      throw new Error("The challenge or receipt is empty or too large.");
    }
    const challenge = JSON.parse(utf8.decode(bytes));
    if (typeof challenge?.id !== "string" || !challenge.id || !/^(?:0x)?[0-9a-f]{64}$/i.test(challenge.image_id ?? "") ||
        !/^(?:0x)?0[23][0-9a-f]{64}$/i.test(challenge.maintainer_pubkey ?? "")) {
      throw new Error("The challenge must name an ID, a program image ID and a compressed public key.");
    }
    await loadVerifier(new URL("../wasm/proofdesk_verify_wasm.js", import.meta.url).href);
    const sig = verifyChallengeSignature(bytes, signature, challenge.maintainer_pubkey);
    if (!sig.ok) throw new Error(`Challenge signature did not verify${sig.error ? ` (${sig.error})` : ""}.`);
    const proof = verifyReceipt(receipt, challenge.image_id);
    if (proof.error) throw new Error(`Proof verification failed: ${proof.error}`);
    const hash = await sha256Hex(bytes);
    if (strip0x(proof.journal.challenge_sha256) !== hash) throw new Error("The proof is bound to a different challenge file.");
    if (strip0x(proof.journal.M) !== strip0x(challenge.maintainer_pubkey)) throw new Error("The sealed recipient differs from the challenge signer.");
    const payee = strip0x(proof.journal.payee);
    if (meta !== undefined && (!meta || meta.challenge_id !== challenge.id || strip0x(meta.payee) !== payee)) {
      throw new Error("The offer metadata does not match the verified challenge and payee.");
    }
    fill(result,
      el("p", { class: "verdict ok" }, "Challenge signature, proof and bindings verified."),
      el("dl", { class: "kv" }, [
        ["Challenge", challenge.id],
        ["Signer and sealed recipient", strip0x(challenge.maintainer_pubkey)],
        ["Program image ID", strip0x(challenge.image_id)],
        ["Proof payee", payee],
        ["Offer metadata", meta ? "Matched the challenge ID and proof payee" : "No file provided"],
      ].map(([label, value]) => [el("dt", {}, label), el("dd", { class: "mono" }, value)])),
    );
  } catch (e) {
    fill(result, el("p", { class: "verdict fail" }, e.message));
  } finally {
    for (const input of inputs) input.disabled = false;
    button.disabled = false;
  }
});
