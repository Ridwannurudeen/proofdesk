// The visitor's own maintainer key (SPEC "Version 2"): 32 random bytes made in this
// browser, kept in localStorage, never sent to any server. Stock challenges keep the demo
// key; a visitor challenge is sealed to this key, so only its holder can open what they buy.
import { maintainerPublicKey } from "./verifier.js";
import { hex } from "./util.js";

export const MY_KEY_ITEM = "proofdesk.maintainerKey";
export const MY_CHALLENGES_ITEM = "proofdesk.myChallenges";
export const MY_JOBS_ITEM = "proofdesk.myJobs";

// {privkey, pubkey} or null. A stored value that is not a valid key is ignored.
export function myKey(storage = localStorage) {
  const priv = storage.getItem(MY_KEY_ITEM);
  if (!priv || !/^[0-9a-f]{64}$/.test(priv)) return null;
  const r = maintainerPublicKey(priv);
  return r.pubkey ? { privkey: priv, pubkey: r.pubkey } : null;
}

// Makes a new key. Retries the (astronomically rare) out-of-range draw.
export function createKey(storage = localStorage) {
  for (let i = 0; i < 8; i++) {
    const priv = hex(crypto.getRandomValues(new Uint8Array(32)));
    const r = maintainerPublicKey(priv);
    if (r.pubkey) {
      storage.setItem(MY_KEY_ITEM, priv);
      return { privkey: priv, pubkey: r.pubkey };
    }
  }
  throw new Error("could not make a key");
}

// Loads a key from the text of a saved key file (64 hex characters, whitespace allowed).
// Returns {privkey, pubkey} or throws with the reason. Does not store it.
export function parseKeyFile(text) {
  const priv = String(text ?? "").trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{64}$/.test(priv)) throw new Error("a key file holds exactly 64 hex characters");
  const r = maintainerPublicKey(priv);
  if (!r.pubkey) throw new Error(`not a valid secp256k1 private key (${r.error})`);
  return { privkey: priv, pubkey: r.pubkey };
}

export function storeKey(k, storage = localStorage) {
  storage.setItem(MY_KEY_ITEM, k.privkey);
}

// The challenges this browser created (unlisted on the server), newest first.
export function myChallenges(storage = localStorage) {
  try {
    const v = JSON.parse(storage.getItem(MY_CHALLENGES_ITEM) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === "string") : [];
  } catch {
    return [];
  }
}

export function rememberChallenge(entry, storage = localStorage) {
  const list = myChallenges(storage).filter((x) => x.id !== entry.id);
  storage.setItem(MY_CHALLENGES_ITEM, JSON.stringify([entry, ...list].slice(0, 50)));
}

// The proving jobs this browser submitted, newest first.
export function myJobs(storage = localStorage) {
  try {
    const v = JSON.parse(storage.getItem(MY_JOBS_ITEM) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && /^[0-9a-f]{32}$/.test(x.job_id ?? "")) : [];
  } catch {
    return [];
  }
}

export function rememberJob(entry, storage = localStorage) {
  const list = myJobs(storage).filter((x) => x.job_id !== entry.job_id);
  storage.setItem(MY_JOBS_ITEM, JSON.stringify([entry, ...list].slice(0, 50)));
}

// Which key this browser opens a challenge with. It follows from the challenge id the visitor
// opened, never from a field the server sends: a stock id uses the demo key, a visitor id
// (`<program>-u<16 hex>`) only the visitor's own key. A visitor id never falls back to the
// demo key, so a server that swaps in a file sealed to the public demo key fails the checks.
// `held` is false when this browser holds no key for the id; pubkey and privkey are then null.
const VISITOR_ID = /^(molecule-117|chrono-1705)-u[0-9a-f]{16}$/;
export const isVisitorId = (id) => VISITOR_ID.test(id ?? "");

export function keyFor(challengeId, demo, mine) {
  if (isVisitorId(challengeId)) return mine ? { ...mine, kind: "yours", held: true } : { privkey: null, pubkey: null, kind: "none", held: false };
  return demo ? { ...demo, kind: "demo", held: true } : { privkey: null, pubkey: null, kind: "none", held: false };
}
