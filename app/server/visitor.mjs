// Version 2: programs and visitor challenges (SPEC "Version 2").
//
// A program is one of the stock challenges; its repo, rule, old_rev and image_id are fixed.
// A visitor challenge is a challenge file a visitor wrote and signed with their own key in
// the browser. The server checks every field and the signature, stores the exact bytes
// outside the repository, keeps them unlisted, and removes them when they expire.
//
// Challenge signature (same scheme as challenges/sign.mjs): ECDSA secp256k1 with SHA-256 over
// "proofdesk/v1/challenge-signature" || sha256(file bytes), 64 bytes r || s, low s, hex.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const PROGRAMS = ["molecule-117", "chrono-1705"];
export const FIELD_ORDER = ["id", "title", "repo", "old_rev", "rule", "image_id", "price_shannons", "network", "maintainer_pubkey", "expires_at"];
export const VISITOR_ID = /^(molecule-117|chrono-1705)-u[0-9a-f]{16}$/;
export const MAX_CHALLENGE_BYTES = 4096;
export const PRICE_MIN = 100000000; // 1 CKB
export const PRICE_MAX = 500000000; // 5 CKB
export const TITLE_MAX = 60;
const DAY = 86400000;
const SIG_DOMAIN = "proofdesk/v1/challenge-signature";
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const b64u = (b) => Buffer.from(b).toString("base64url");

// The program of a challenge id: the id itself for stock challenges, the id without
// "-u<16 hex>" for visitor challenges.
export function programOf(id) {
  const m = VISITOR_ID.exec(id ?? "");
  return m ? m[1] : id;
}

export const fulfilmentStatement = (challengeId, offerId) => Buffer.from(`proofdesk/v1/fulfilled\n${challengeId}\n${offerId}\n`, "utf8");

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

// Exact canonical bytes the browser produces: JSON.stringify(obj, null, 2) + "\n".
export function canonicalBytes(obj) {
  return Buffer.from(JSON.stringify(obj, null, 2) + "\n", "utf8");
}

export function verifySignature(bytes, sigHex, pubkeyHex) {
  if (!/^[0-9a-f]{128}$/.test(sigHex ?? "")) return false;
  const s = BigInt("0x" + sigHex.slice(64));
  if (s === 0n || s > N / 2n) return false; // low s only, as k256 and the WASM verifier require
  let u;
  try {
    u = crypto.ECDH.convertKey(pubkeyHex, "secp256k1", "hex", "buffer", "uncompressed");
  } catch {
    return false;
  }
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "secp256k1", x: b64u(u.subarray(1, 33)), y: b64u(u.subarray(33)) }, format: "jwk" });
  const digest = crypto.createHash("sha256").update(bytes).digest();
  const message = Buffer.concat([Buffer.from(SIG_DOMAIN, "utf8"), digest]);
  return crypto.verify("sha256", message, { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sigHex, "hex"));
}

function isValidPubkey(hex) {
  if (!/^0[23][0-9a-f]{64}$/.test(hex ?? "")) return false;
  try {
    crypto.ECDH.convertKey(hex, "secp256k1", "hex", "buffer", "uncompressed");
    return true;
  } catch {
    return false;
  }
}

// Checks a visitor challenge and returns the parsed object, or throws 400 with the reason.
// `programs` maps program id -> its stock challenge object.
export function validateVisitorChallenge(bytes, sigHex, { programs, demoPubkey, now = Date.now() }) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_CHALLENGE_BYTES) throw bad(`the challenge file must be 1 to ${MAX_CHALLENGE_BYTES} bytes`);
  let c;
  try {
    c = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw bad("the challenge file is not UTF-8 JSON");
  }
  if (!c || typeof c !== "object" || Array.isArray(c)) throw bad("the challenge file must be a JSON object");
  const keys = Object.keys(c);
  if (keys.length !== FIELD_ORDER.length || keys.some((k, i) => k !== FIELD_ORDER[i])) throw bad(`the fields must be exactly, in this order: ${FIELD_ORDER.join(", ")}`);
  if (!canonicalBytes(c).equals(bytes)) throw bad("the file must be the canonical form: JSON with 2-space indent and one trailing newline");
  if (typeof c.id !== "string" || !VISITOR_ID.test(c.id)) throw bad("id must be <program>-u<16 lowercase hex>");
  const program = programOf(c.id);
  const stock = programs[program];
  if (!stock) throw bad(`program ${program} is not available on this server`);
  for (const f of ["repo", "old_rev", "rule", "image_id"]) {
    if (c[f] !== stock[f]) throw bad(`${f} must be the program's own value`);
  }
  const titleOk = typeof c.title === "string" && (c.title === stock.title || (c.title.length >= 1 && c.title.length <= TITLE_MAX && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(c.title) && c.title.trim() === c.title));
  if (!titleOk) throw bad(`title must be the program's title or a name of 1 to ${TITLE_MAX} characters without control characters or surrounding spaces`);
  if (!Number.isSafeInteger(c.price_shannons) || c.price_shannons < PRICE_MIN || c.price_shannons > PRICE_MAX) throw bad("price_shannons must be a whole number from 100000000 (1 CKB) to 500000000 (5 CKB)");
  if (c.network !== "testnet") throw bad("network must be testnet");
  if (!isValidPubkey(c.maintainer_pubkey)) throw bad("maintainer_pubkey must be a valid compressed secp256k1 public key in lowercase hex");
  if (c.maintainer_pubkey === demoPubkey) throw bad("the demo maintainer key is for the stock challenges only; sign with your own key");
  if (typeof c.expires_at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(c.expires_at) || Number.isNaN(Date.parse(c.expires_at))) throw bad("expires_at must be an ISO 8601 UTC time like 2026-12-20T12:00:00.000Z");
  const exp = Date.parse(c.expires_at);
  // 1 to 30 days, with an hour of slack for clocks and the time spent filling the form
  if (exp < now + DAY - 3600000 || exp > now + 30 * DAY + 3600000) throw bad("expires_at must be 1 to 30 days from now");
  if (!verifySignature(bytes, sigHex, c.maintainer_pubkey)) throw bad("the signature does not verify with maintainer_pubkey over these exact bytes");
  return c;
}

export class VisitorStore {
  constructor({ dir, maxTotal = 200, now = () => Date.now() }) {
    this.dir = dir;
    this.maxTotal = maxTotal;
    this.now = now;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  file(id, ext) {
    if (!VISITOR_ID.test(id ?? "")) return null;
    return path.join(this.dir, `${id}.${ext}`);
  }

  ids() {
    return fs
      .readdirSync(this.dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5))
      .filter((id) => VISITOR_ID.test(id));
  }

  bytes(id) {
    const f = this.file(id, "json");
    if (!f) return null;
    try {
      const b = fs.readFileSync(f);
      return this.expired(b) ? null : b;
    } catch {
      return null;
    }
  }

  signatureHex(id) {
    const f = this.file(id, "sig");
    if (!f) return null;
    try {
      const s = fs.readFileSync(f, "utf8").trim();
      return /^[0-9a-f]{128}$/.test(s) ? s : null;
    } catch {
      return null;
    }
  }

  expired(bytes) {
    try {
      return Date.parse(JSON.parse(bytes.toString("utf8")).expires_at) <= this.now();
    } catch {
      return true;
    }
  }

  // Removes expired challenges. Returns the ids removed. A removed id is retired for good, so
  // a later file with the same id can never inherit its old offers or fulfilment.
  sweep() {
    const gone = [];
    for (const id of this.ids()) {
      let b;
      try {
        b = fs.readFileSync(this.file(id, "json"));
      } catch {
        continue;
      }
      if (this.expired(b)) {
        for (const ext of ["json", "sig", "owner", "fulfilled"]) fs.rmSync(this.file(id, ext), { force: true });
        gone.push(id);
      }
    }
    if (gone.length) this.retire(gone);
    return gone;
  }

  retiredFile() {
    return path.join(this.dir, "retired.json");
  }

  retired() {
    try {
      const v = JSON.parse(fs.readFileSync(this.retiredFile(), "utf8"));
      return new Set(Array.isArray(v) ? v : []);
    } catch {
      return new Set();
    }
  }

  retire(ids) {
    const all = this.retired();
    for (const id of ids) all.add(id);
    const tmp = `${this.retiredFile()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...all]), { mode: 0o600 });
    fs.renameSync(tmp, this.retiredFile());
  }

  // Open challenges published from one client (a hash of its address).
  openFor(client) {
    if (!client) return 0;
    return this.ids().filter((id) => {
      try {
        return fs.readFileSync(this.file(id, "owner"), "utf8") === client && this.bytes(id) != null && !this.fulfilment(id);
      } catch {
        return false;
      }
    }).length;
  }

  // ---------- fulfilment: the maintainer's own signed statement ----------
  // A payment alone does not make a visitor challenge "fulfilled": anyone with the link can
  // pay an offer. The maintainer marks it by signing
  //   "proofdesk/v1/fulfilled\n<challenge id>\n<offer id>\n"
  // with the challenge's key (the same scheme as the challenge file; this text can never be
  // a valid challenge file, so the signature cannot be reused as one).
  fulfilment(id) {
    const f = this.file(id, "fulfilled");
    if (!f) return null;
    try {
      const v = JSON.parse(fs.readFileSync(f, "utf8"));
      return typeof v?.offer_id === "string" && /^[0-9a-f]{128}$/.test(v.signature ?? "") ? v : null;
    } catch {
      return null;
    }
  }

  setFulfilment(id, offerId, sigHex) {
    const tmp = path.join(this.dir, `.${id}.${crypto.randomBytes(6).toString("hex")}.fulfilled.tmp`);
    fs.writeFileSync(tmp, JSON.stringify({ offer_id: offerId, signature: sigHex }), { mode: 0o600 });
    fs.renameSync(tmp, this.file(id, "fulfilled"));
  }

  // Stores an already validated challenge. Throws 409 if the id exists or was used before,
  // 429 when this client already holds `maxOpenPerClient` open challenges, 507 at the cap.
  add(id, bytes, sigHex, { client = "", maxOpenPerClient = Infinity, onGone = () => {} } = {}) {
    for (const g of this.sweep()) onGone(g);
    if (fs.existsSync(this.file(id, "json")) || this.retired().has(id)) throw Object.assign(new Error("a challenge with this id exists or existed; make a new one"), { status: 409 });
    if (this.openFor(client) >= maxOpenPerClient) throw Object.assign(new Error(`you already have ${maxOpenPerClient} open challenges on this server; wait for one to expire`), { status: 429 });
    if (this.ids().length >= this.maxTotal) throw Object.assign(new Error("this demo server holds as many visitor challenges as it can; try again when some expire"), { status: 507 });
    const tag = crypto.randomBytes(6).toString("hex");
    const tj = path.join(this.dir, `.${id}.${tag}.json.tmp`);
    const ts = path.join(this.dir, `.${id}.${tag}.sig.tmp`);
    fs.writeFileSync(ts, sigHex + "\n", { mode: 0o600 });
    fs.writeFileSync(tj, bytes, { mode: 0o600 });
    if (client) fs.writeFileSync(this.file(id, "owner"), client, { mode: 0o600 });
    fs.renameSync(ts, this.file(id, "sig"));
    fs.renameSync(tj, this.file(id, "json")); // the .json appears last, with its .sig already there
  }
}
