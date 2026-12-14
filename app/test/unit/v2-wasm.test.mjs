// Version 2 WASM exports (verify-wasm/pkg) agree with the server and the CLI shapes.
// Skipped when the package is not built.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalBytes, validateVisitorChallenge, verifySignature } from "../../server/visitor.mjs";

const repo = path.resolve(import.meta.dirname, "..", "..", "..");
const pkg = path.join(repo, "verify-wasm", "pkg");
const have = fs.existsSync(path.join(pkg, "proofdesk_verify_wasm.js"));
let mod = null;
async function wasm() {
  if (mod) return mod;
  mod = await import(pathToFileURL(path.join(pkg, "proofdesk_verify_wasm.js")).href);
  mod.initSync({ module: fs.readFileSync(path.join(pkg, "proofdesk_verify_wasm_bg.wasm")) });
  return mod;
}
const stock = (id) => JSON.parse(fs.readFileSync(path.join(repo, "challenges", `${id}.json`), "utf8"));

test("v2 wasm: maintainer_public_key matches Node, and throws on a bad key", { skip: !have }, async () => {
  const m = await wasm();
  const d = crypto.randomBytes(32);
  const e = crypto.createECDH("secp256k1");
  e.setPrivateKey(d);
  assert.equal(m.maintainer_public_key(d.toString("hex")), e.getPublicKey("hex", "compressed"));
  assert.throws(() => m.maintainer_public_key("00".repeat(32)));
  assert.throws(() => m.maintainer_public_key("zz"));
});

test("v2 wasm: a challenge signed in the browser is accepted by the server", { skip: !have }, async () => {
  const m = await wasm();
  const d = crypto.randomBytes(32).toString("hex");
  const pub = m.maintainer_public_key(d);
  const s = stock("molecule-117");
  const c = { id: `molecule-117-u${crypto.randomBytes(8).toString("hex")}`, title: "Browser signed", repo: s.repo, old_rev: s.old_rev, rule: s.rule, image_id: s.image_id, price_shannons: 100000000, network: "testnet", maintainer_pubkey: pub, expires_at: new Date(Date.now() + 86400000 * 2).toISOString() };
  const bytes = canonicalBytes(c);
  const sig = m.sign_challenge(new Uint8Array(bytes), d);
  assert.match(sig, /^[0-9a-f]{128}$/);
  assert.equal(verifySignature(bytes, sig, pub), true);
  assert.equal(m.verify_challenge_signature(new Uint8Array(bytes), sig, pub), true);
  validateVisitorChallenge(bytes, sig, { programs: { "molecule-117": s, "chrono-1705": stock("chrono-1705") }, demoPubkey: stock("chrono-1705").maintainer_pubkey });
});

test("v2 wasm: encode_input follows the CLI, and replay takes visitor ids", { skip: !have }, async () => {
  const m = await wasm();
  for (const program of ["chrono-1705", "molecule-117"]) {
    const example = fs.readFileSync(path.join(repo, "prover", "inputs", `${program}.bad.json`), "utf8");
    const good = fs.readFileSync(path.join(repo, "prover", "inputs", `${program}.good.json`), "utf8");
    const x = m.encode_input(program, example);
    assert.equal(x.length, 1024);
    const vid = `${program}-u${"0123456789abcdef"}`;
    assert.equal(JSON.parse(m.replay(vid, x, "old")).verdict, "fails", `${program} example breaks the rule on the old revision`);
    assert.equal(JSON.parse(m.replay(vid, x, "fixed")).verdict, "passes");
    assert.equal(JSON.parse(m.replay(vid, m.encode_input(program, good), "old")).verdict, "passes", `${program} good input does not break the rule`);
  }
  assert.throws(() => m.encode_input("chrono-1705", '{"buffer_hex":"00"}'));
  assert.throws(() => m.encode_input("nope", "{}"));
});
