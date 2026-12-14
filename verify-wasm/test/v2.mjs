// Tests the Version 2 exports of verify-wasm/pkg in Node: maintainer_public_key,
// sign_challenge, encode_input, and replay with visitor ids. No offer needed.
// usage: node verify-wasm/test/v2.mjs
import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "..", "..");
const pkg = path.join(repo, "verify-wasm", "pkg");
const mod = await import(pathToFileURL(path.join(pkg, "proofdesk_verify_wasm.js")).href);
mod.initSync({ module: readFileSync(path.join(pkg, "proofdesk_verify_wasm_bg.wasm")) });
const signMjs = await import(pathToFileURL(path.join(repo, "challenges", "sign.mjs")).href);

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name}: ${e.message}`);
  }
}

const priv = crypto.randomBytes(32).toString("hex");
const ecdh = crypto.createECDH("secp256k1");
ecdh.setPrivateKey(Buffer.from(priv, "hex"));
const pub = ecdh.getPublicKey("hex", "compressed");

check("maintainer_public_key matches Node's", () => assert.equal(mod.maintainer_public_key(priv), pub));
check("maintainer_public_key accepts 0x", () => assert.equal(mod.maintainer_public_key("0x" + priv), pub));
check("maintainer_public_key throws on zero", () => assert.throws(() => mod.maintainer_public_key("00".repeat(32))));
check("maintainer_public_key throws on n", () => assert.throws(() => mod.maintainer_public_key("fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141")));
check("maintainer_public_key throws on bad hex", () => assert.throws(() => mod.maintainer_public_key("xyz")));

const file = Buffer.from(
  JSON.stringify(
    { id: "molecule-117-u0123456789abcdef", title: "t", repo: "r", old_rev: "o", rule: "x", image_id: "aa".repeat(32), price_shannons: 100000000, network: "testnet", maintainer_pubkey: pub, expires_at: "2027-01-01T00:00:00.000Z" },
    null,
    2,
  ) + "\n",
);
const sig = mod.sign_challenge(file, priv);
check("sign_challenge returns 128 hex", () => assert.match(sig, /^[0-9a-f]{128}$/));
check("our signature verifies with sign.mjs (Node crypto)", () => assert.equal(signMjs.verify(file, sig, pub), true));
check("our signature verifies with the WASM verifier", () => assert.equal(mod.verify_challenge_signature(file, sig, pub), true));
const nodeSig = signMjs.sign(file, signMjs.loadKey(priv).key);
check("sign.mjs's signature verifies with the WASM verifier", () => assert.equal(mod.verify_challenge_signature(file, nodeSig, pub), true));
check("signature is low s", () => {
  const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  assert.ok(BigInt("0x" + sig.slice(64)) <= n / 2n);
});
check("a changed file fails our signature", () => assert.equal(mod.verify_challenge_signature(Buffer.concat([file, Buffer.from(" ")]), sig, pub), false));
check("sign_challenge throws on an invalid key", () => assert.throws(() => mod.sign_challenge(file, "00".repeat(32))));

const chronoBad = JSON.stringify({ format: "%Y-%m-%dT%H:%M:%S%.3fZ", text: "2025-06-03T13:48:36.1234Z" });
const molBad = JSON.stringify({ buffer_hex: "10000000 0c000000 64000000 00000000" });
check("encode_input chrono: layout F NUL s NUL padding", () => {
  const x = mod.encode_input("chrono-1705", chronoBad);
  assert.equal(x.length, 1024);
  const f = Buffer.from("%Y-%m-%dT%H:%M:%S%.3fZ");
  const s = Buffer.from("2025-06-03T13:48:36.1234Z");
  const want = Buffer.alloc(1024);
  f.copy(want, 0);
  s.copy(want, f.length + 1);
  assert.deepEqual(Buffer.from(x), want);
});
check("encode_input molecule: u16 length, buffer, padding", () => {
  const x = Buffer.from(mod.encode_input("molecule-117", molBad));
  assert.equal(x.length, 1024);
  assert.deepEqual([...x.subarray(0, 18)], [16, 0, 16, 0, 0, 0, 12, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0]);
  assert.ok(x.subarray(18).every((b) => b === 0));
});
check("encode_input accepts a visitor challenge id", () => assert.deepEqual(mod.encode_input("molecule-117-u0123456789abcdef", molBad), mod.encode_input("molecule-117", molBad)));
check("encode_input matches the repository's example files", () => {
  for (const p of ["chrono-1705", "molecule-117"]) {
    const x = mod.encode_input(p, readFileSync(path.join(repo, "prover", "inputs", `${p}.bad.json`), "utf8"));
    assert.equal(JSON.parse(mod.replay(p, x, "old")).verdict, "fails");
  }
});
check("encode_input throws on unknown program", () => assert.throws(() => mod.encode_input("other", molBad)));
check("encode_input throws on wrong shape", () => assert.throws(() => mod.encode_input("chrono-1705", molBad)));
check("encode_input throws on bad hex", () => assert.throws(() => mod.encode_input("molecule-117", '{"buffer_hex":"zz"}')));

for (const [id, input] of [
  ["chrono-1705-u0123456789abcdef", chronoBad],
  ["molecule-117-uffffffffffffffff", molBad],
]) {
  const x = mod.encode_input(id, input);
  check(`replay ${id}: old fails`, () => assert.equal(JSON.parse(mod.replay(id, x, "old")).verdict, "fails"));
  check(`replay ${id}: fixed passes`, () => assert.equal(JSON.parse(mod.replay(id, x, "fixed")).verdict, "passes"));
}
const x = mod.encode_input("molecule-117", molBad);
for (const bad of ["molecule-117-u0123", "molecule-117-uABCDEF0123456789", "molecule-117-u0123456789abcdef-x", "chrono"]) {
  check(`replay refuses id ${bad}`, () => assert.throws(() => mod.replay(bad, x, "old")));
}

console.log(failures ? `${failures} FAILED` : "all passed");
process.exitCode = failures ? 1 : 0;
