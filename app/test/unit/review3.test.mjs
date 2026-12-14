// Review 3, finding 1: the buyer checks the challenge file's signature with their own key.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkSignature, allPass } from "../../web/js/checks.js";
import { Catalog } from "../../server/offers.mjs";
import { loadKey, sign } from "../../../challenges/sign.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "..", "..", "..");
const pkg = path.join(repo, "verify-wasm", "pkg");

async function wasm() {
  const mod = await import(pathToFileURL(path.join(pkg, "proofdesk_verify_wasm.js")).href);
  mod.initSync({ module: fs.readFileSync(path.join(pkg, "proofdesk_verify_wasm_bg.wasm")) });
  return mod;
}

function keypair() {
  const e = crypto.createECDH("secp256k1");
  e.generateKeys();
  const priv = e.getPrivateKey("hex");
  return { priv, pub: e.getPublicKey("hex", "compressed"), key: loadKey(priv).key };
}

test("r3-1: checkSignature passes only for a verified signature by the buyer's own key", () => {
  const me = "02" + "11".repeat(32);
  const other = "03" + "22".repeat(32);
  assert.equal(checkSignature({ ok: true }, me, me)[0].ok, true);
  assert.equal(checkSignature({ ok: false }, me, me)[0].ok, false);
  assert.equal(checkSignature({ error: "no signature" }, me, me)[0].ok, false);
  assert.equal(checkSignature({ ok: true }, me, other)[0].ok, false, "file names another key");
  assert.equal(checkSignature(undefined, me, me)[0].ok, false);
  assert.equal(allPass(checkSignature({ ok: false }, me, me)), false);
});

test("r3-1: the WASM verifier accepts the signing tool's signature and nothing else", async () => {
  const mod = await wasm();
  const me = keypair();
  const someone = keypair();
  const file = Buffer.from(JSON.stringify({ id: "c1", image_id: "aa".repeat(32), price_shannons: 100000000, maintainer_pubkey: me.pub, network: "testnet" }, null, 2) + "\n");
  const sig = sign(file, me.key);
  assert.equal(mod.verify_challenge_signature(file, sig, me.pub), true);
  // A server that swaps the image id or the price, keeping the signature.
  for (const changed of [file.toString().replace("aa".repeat(32), "00".repeat(32)), file.toString().replace("100000000", "900000000")]) {
    assert.equal(mod.verify_challenge_signature(Buffer.from(changed), sig, me.pub), false);
  }
  // A server that re-signs its own version with its own key: fails with the buyer's key.
  const swapped = Buffer.from(file.toString().replace("aa".repeat(32), "00".repeat(32)));
  assert.equal(mod.verify_challenge_signature(swapped, sign(swapped, someone.key), me.pub), false);
  assert.throws(() => mod.verify_challenge_signature(file, "zz", me.pub));
});

test("r3-1: the repository's challenge files are signed by the key they name", async () => {
  const mod = await wasm();
  for (const id of ["molecule-117", "chrono-1705"]) {
    const bytes = fs.readFileSync(path.join(repo, "challenges", `${id}.json`));
    const sig = fs.readFileSync(path.join(repo, "challenges", `${id}.sig`), "utf8").trim();
    const c = JSON.parse(bytes.toString("utf8"));
    assert.equal(mod.verify_challenge_signature(bytes, sig, c.maintainer_pubkey), true, id);
  }
});

test("r3-1: the server serves the signature file as published, or nothing", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-r3-"));
  try {
    const me = keypair();
    const dir = path.join(root, "challenges");
    fs.mkdirSync(dir);
    const bytes = Buffer.from(JSON.stringify({ id: "c1", price_shannons: 1, maintainer_pubkey: me.pub, network: "testnet" }));
    fs.writeFileSync(path.join(dir, "c1.json"), bytes);
    const cat = new Catalog({ challengesDir: dir, offersDir: path.join(root, "offers"), consumedFile: path.join(root, "consumed.json"), hub: null, maintainerPubkey: me.pub });
    assert.equal(cat.signatureHex("c1"), null, "no .sig file");
    const sig = sign(bytes, me.key);
    fs.writeFileSync(path.join(dir, "c1.sig"), sig + "\n");
    assert.equal(cat.signatureHex("c1"), sig);
    fs.writeFileSync(path.join(dir, "c1.sig"), "not hex\n");
    assert.equal(cat.signatureHex("c1"), null, "malformed");
    assert.equal(cat.signatureHex("../c1"), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
