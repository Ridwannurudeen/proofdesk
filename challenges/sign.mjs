// Signs challenge files with the maintainer key (SPEC, "Changes after review 3").
//
//   message   = "proofdesk/v1/challenge-signature" || sha256(challenge file bytes)
//   signature = ECDSA secp256k1 with SHA-256 over the message, 64 bytes r || s, low s, hex
//   file      = challenges/<id>.sig next to challenges/<id>.json
//
// Uses Node's built-in crypto (OpenSSL); no curve code here.
//
// usage: node challenges/sign.mjs <maintainer key file> <challenge.json> [...]
import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const SIG_DOMAIN = "proofdesk/v1/challenge-signature";
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const b64u = (b) => Buffer.from(b).toString("base64url");

export function signingMessage(fileBytes) {
  const digest = crypto.createHash("sha256").update(fileBytes).digest();
  return Buffer.concat([Buffer.from(SIG_DOMAIN, "utf8"), digest]);
}

// The maintainer private key (32-byte hex) as a Node KeyObject, and its compressed public key.
export function loadKey(hex) {
  const d = Buffer.from(hex.trim().replace(/^0x/, ""), "hex");
  if (d.length !== 32) throw new Error("the maintainer key must be 32 bytes of hex");
  const ecdh = crypto.createECDH("secp256k1");
  ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey(null, "uncompressed");
  const key = crypto.createPrivateKey({
    key: { kty: "EC", crv: "secp256k1", d: b64u(d), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) },
    format: "jwk",
  });
  return { key, pubkey: ecdh.getPublicKey("hex", "compressed") };
}

// 64-byte r || s with s in the lower half (the form k256 and most verifiers require).
export function sign(fileBytes, key) {
  const sig = crypto.sign("sha256", signingMessage(fileBytes), { key, dsaEncoding: "ieee-p1363" });
  let s = BigInt("0x" + sig.subarray(32).toString("hex"));
  if (s > N / 2n) s = N - s;
  return sig.subarray(0, 32).toString("hex") + s.toString(16).padStart(64, "0");
}

export function verify(fileBytes, sigHex, pubkeyHex) {
  const u = crypto.ECDH.convertKey(pubkeyHex, "secp256k1", "hex", "buffer", "uncompressed");
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "secp256k1", x: b64u(u.subarray(1, 33)), y: b64u(u.subarray(33)) }, format: "jwk" });
  return crypto.verify("sha256", signingMessage(fileBytes), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sigHex, "hex"));
}

export const sigPath = (jsonPath) => jsonPath.replace(/\.json$/, ".sig");

export function signFile(jsonPath, keyHex) {
  if (!jsonPath.endsWith(".json")) throw new Error(`${jsonPath} is not a .json challenge file`);
  const { key } = loadKey(keyHex);
  const sig = sign(fs.readFileSync(jsonPath), key);
  fs.writeFileSync(sigPath(jsonPath), sig + "\n");
  return sigPath(jsonPath);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [keyFile, ...files] = process.argv.slice(2);
  if (!keyFile || files.length === 0) {
    console.error("usage: node challenges/sign.mjs <maintainer key file> <challenge.json> [...]");
    process.exit(2);
  }
  const keyHex = fs.readFileSync(keyFile, "utf8");
  for (const f of files) console.log(`signed ${f} -> ${signFile(f, keyHex)}`);
}
