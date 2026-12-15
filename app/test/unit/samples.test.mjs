import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { initSync, verify_challenge_signature, verify_receipt } from "../../../verify-wasm/pkg/proofdesk_verify_wasm.js";

const repo = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, repo));
const programs = ["chrono-1705", "molecule-117"];

initSync({ module: read("verify-wasm/pkg/proofdesk_verify_wasm_bg.wasm") });

test("samples contain one public offer bundle for each stock program", () => {
  assert.deepEqual(readdirSync(new URL("samples/", repo)).sort(), ["README.md", ...programs]);
  for (const program of programs) {
    const folder = `samples/${program}/`;
    assert.deepEqual(readdirSync(new URL(folder, repo)).sort(), ["invoice.txt", "meta.json", "receipt.bin"]);
    const meta = JSON.parse(read(`${folder}meta.json`));
    assert.deepEqual(Object.keys(meta).sort(), ["challenge_id", "payee"]);
    assert.equal(meta.challenge_id, program);
    assert.match(meta.payee, /^0[23][0-9a-f]{64}$/);
    assert.match(read(`${folder}invoice.txt`).toString().trim(), /^fibt[0-9]+1[02-9ac-hj-np-z]+$/);
  }
});

for (const program of programs) {
  test(`${program} sample verifies against the signed stock challenge`, () => {
    const bytes = read(`challenges/${program}.json`);
    const challenge = JSON.parse(bytes);
    const signature = read(`challenges/${program}.sig`).toString().trim();
    const receipt = read(`samples/${program}/receipt.bin`);
    const meta = JSON.parse(read(`samples/${program}/meta.json`));

    assert.equal(verify_challenge_signature(bytes, signature, challenge.maintainer_pubkey), true);
    const journal = JSON.parse(verify_receipt(receipt, challenge.image_id));
    assert.equal(journal.challenge_sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(journal.M, challenge.maintainer_pubkey);
    assert.equal(journal.payee, meta.payee);
    assert.match(journal.H, /^[0-9a-f]{64}$/);

    const otherProgram = programs.find((id) => id !== program);
    const otherChallenge = JSON.parse(read(`challenges/${otherProgram}.json`));
    assert.throws(() => verify_receipt(receipt, otherChallenge.image_id));
  });
}
