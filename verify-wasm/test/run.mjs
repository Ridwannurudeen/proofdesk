// Tests the built package (verify-wasm/pkg) in Node against a real offer.
// usage: node verify-wasm/test/run.mjs <offer dir> <challenge file> <k hex file> <maintainer key file>
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.join(here, "..", "pkg");
const mod = await import(path.join(pkg, "proofdesk_verify_wasm.js"));
mod.initSync({ module: readFileSync(path.join(pkg, "proofdesk_verify_wasm_bg.wasm")) });

const [offerDir, challengeFile, kFile, keyFile] = process.argv.slice(2);
if (!keyFile) throw new Error("usage: run.mjs <offer dir> <challenge file> <k hex file> <maintainer key file>");
const receipt = readFileSync(path.join(offerDir, "receipt.bin"));
const challengeBytes = readFileSync(challengeFile);
const challenge = JSON.parse(challengeBytes);
const meta = JSON.parse(readFileSync(path.join(offerDir, "meta.json")));
const k = readFileSync(kFile, "utf8").trim();
const key = readFileSync(keyFile, "utf8").trim();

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
const rejects = (fn, re) => () => assert.throws(fn, re);

// Challenge signature (SPEC, "Changes after review 3"), checked with the maintainer's own key.
const sigHex = readFileSync(challengeFile.replace(/\.json$/, ".sig"), "utf8").trim();
const { createECDH } = await import("node:crypto");
const ecdh = createECDH("secp256k1");
ecdh.setPrivateKey(Buffer.from(key, "hex"));
const ownPub = ecdh.getPublicKey("hex", "compressed");
check("challenge signature verifies with the maintainer's own key", () => assert.equal(mod.verify_challenge_signature(challengeBytes, sigHex, ownPub), true));
const raised = Buffer.from(challengeBytes.toString("utf8").replace(/"price_shannons": \d+/, '"price_shannons": 1'));
check("changed challenge (price) fails the signature", () => assert.equal(mod.verify_challenge_signature(raised, sigHex, ownPub), false));
check("signature fails with another key", () => assert.equal(mod.verify_challenge_signature(challengeBytes, sigHex, createECDH("secp256k1").generateKeys("hex", "compressed")), false));
check("malformed signature hex throws", rejects(() => mod.verify_challenge_signature(challengeBytes, "zz", ownPub)));

const t0 = performance.now();
const journalJson = mod.verify_receipt(receipt, challenge.image_id);
const ms = (performance.now() - t0).toFixed(1);
const j = JSON.parse(journalJson);

check(`genuine receipt verifies (${ms} ms)`, () => assert.equal(typeof j.H, "string"));
check("journal challenge_sha256 matches the challenge file", () =>
  assert.equal(j.challenge_sha256, createHash("sha256").update(challengeBytes).digest("hex")));
check("journal M is the challenge's maintainer key", () => assert.equal(j.M, challenge.maintainer_pubkey));
check("journal payee is meta.json payee", () => assert.equal(j.payee, meta.payee));
check("journal H = sha256(k)", () => assert.equal(j.H, createHash("sha256").update(Buffer.from(k, "hex")).digest("hex")));

for (const at of [100, Math.floor(receipt.length / 2), receipt.length - 40]) {
  const bad = Buffer.from(receipt);
  bad[at] ^= 1;
  check(`altered receipt (byte ${at}) is rejected`, rejects(() => mod.verify_receipt(bad, challenge.image_id)));
}
check("wrong image id is rejected", rejects(() => mod.verify_receipt(receipt, "00".repeat(32))));
check("other challenge's image id is rejected", rejects(() => mod.verify_receipt(receipt, randomBytes(32).toString("hex"))));
check("malformed image id is rejected", rejects(() => mod.verify_receipt(receipt, "zz")));

const x = mod.open_report(journalJson, k, key);
check("right k and key open the report", () => assert.equal(x.length, 1024));
check("wrong k is rejected", rejects(() => mod.open_report(journalJson, randomBytes(32).toString("hex"), key), /wrong k/));
check("wrong maintainer key is rejected", rejects(() => mod.open_report(journalJson, k, randomBytes(32).toString("hex")), /maintainer key/));
const tampered = { ...j, C: (j.C[0] === "0" ? "1" : "0") + j.C.slice(1) };
check("altered ciphertext is rejected", rejects(() => mod.open_report(JSON.stringify(tampered), k, key), /tag/));
const otherPayee = { ...j, payee: j.M };
check("altered payee in the journal is rejected", rejects(() => mod.open_report(JSON.stringify(otherPayee), k, key), /tag/));
const otherChallenge = { ...j, challenge_sha256: "00".repeat(32) };
check("altered challenge_sha256 in the journal is rejected", rejects(() => mod.open_report(JSON.stringify(otherChallenge), k, key), /tag/));
check("oversized receipt is refused", rejects(() => mod.verify_receipt(new Uint8Array(1024 * 1024 + 1), challenge.image_id), /too large/));

const old = JSON.parse(mod.replay(challenge.id, x, "old"));
const fixed = JSON.parse(mod.replay(challenge.id, x, "fixed"));
check(`old revision fails: ${old.detail}`, () => assert.equal(old.verdict, "fails"));
check(`fixed revision passes: ${fixed.detail}`, () => assert.equal(fixed.verdict, "passes"));
check("unknown challenge is rejected", rejects(() => mod.replay("nope", x, "old")));
check("unknown revision is rejected", rejects(() => mod.replay(challenge.id, x, "newest")));
check("short input is rejected", rejects(() => mod.replay(challenge.id, x.slice(0, 10), "old")));

console.log(failures ? `${failures} FAILED` : "all passed");
process.exitCode = failures ? 1 : 0;
