// Loads the proof verifier (verify-wasm/pkg, built with wasm-bindgen --target web) and
// wraps its functions from the SPEC (the three proof functions and, since review 3, the
// challenge signature check).
let mod = null;

export async function loadVerifier(entry) {
  if (mod) return mod;
  if (!entry) throw new Error("the proof verifier (verify-wasm/pkg) is not installed on this server");
  const m = await import(entry);
  if (typeof m.default === "function") await m.default();
  for (const f of ["verify_receipt", "open_report", "replay", "verify_challenge_signature"]) {
    if (typeof m[f] !== "function") throw new Error(`the proof verifier has no ${f}()`);
  }
  mod = m;
  return mod;
}

const msg = (e) => (e instanceof Error ? e.message : String(e));

// Returns {journal, journalJson} or {error}.
export function verifyReceipt(receipt, imageIdHex) {
  try {
    const journalJson = mod.verify_receipt(receipt, imageIdHex.replace(/^0x/, ""));
    return { journal: JSON.parse(journalJson), journalJson };
  } catch (e) {
    return { error: msg(e) };
  }
}

// Returns {x} or {error}.
export function openReport(journalJson, kHex, maintainerPrivHex) {
  try {
    return { x: mod.open_report(journalJson, kHex, maintainerPrivHex) };
  } catch (e) {
    return { error: msg(e) };
  }
}

// Returns {verdict, detail} or {error}.
export function replay(challengeId, x, which) {
  try {
    return JSON.parse(mod.replay(challengeId, x, which));
  } catch (e) {
    return { error: msg(e) };
  }
}

// Returns {ok} (true only if `sigHex` is `pubkeyHex`'s signature on these exact bytes) or {error}.
export function verifyChallengeSignature(challengeBytes, sigHex, pubkeyHex) {
  try {
    if (sigHex == null) return { error: "the server has no signature for this challenge" };
    return { ok: mod.verify_challenge_signature(challengeBytes, sigHex.trim(), pubkeyHex.replace(/^0x/, "")) === true };
  } catch (e) {
    return { error: msg(e) };
  }
}

// ---------- Version 2 exports (SPEC "New WASM exports") ----------
// These run in the browser only: the visitor's maintainer key is passed to the WASM module
// and never to any server.

const need = (f) => {
  if (!mod) throw new Error("the proof verifier is not loaded");
  if (typeof mod[f] !== "function") throw new Error(`the proof verifier on this server is older and has no ${f}(); the maintainer and researcher screens need it`);
  return mod[f];
};

export const hasV2 = () => mod != null && ["maintainer_public_key", "sign_challenge", "encode_input"].every((f) => typeof mod[f] === "function");

// Returns {pubkey} or {error} (an invalid key throws in the module).
export function maintainerPublicKey(privHex) {
  try {
    return { pubkey: need("maintainer_public_key")(privHex) };
  } catch (e) {
    return { error: msg(e) };
  }
}

// Returns {signature} (128 hex) or {error}.
export function signChallenge(bytes, privHex) {
  try {
    return { signature: need("sign_challenge")(bytes, privHex) };
  } catch (e) {
    return { error: msg(e) };
  }
}

// Returns {x} (1024 bytes, as the CLI builds it) or {error}.
export function encodeInput(program, inputJson) {
  try {
    return { x: need("encode_input")(program, inputJson) };
  } catch (e) {
    return { error: msg(e) };
  }
}