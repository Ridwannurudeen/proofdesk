// Tests for the prover worker against a fake server (test/fake-server.mjs).
//   node prover/worker/test/run.mjs           offline: every refusal, auth, idle; nothing is proved
//   node prover/worker/test/run.mjs --real    also one real job: real CLI, real proof, a real
//                                             (unpaid) invoice on the researcher node at FIBER_RPC
// Runs on Windows (the CLI in WSL) and on Linux (the CLI directly); see lib.mjs loadConfig.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFakeServer } from "./fake-server.mjs";
import * as W from "../lib.mjs";

const REAL = process.argv.includes("--real");
const TOKEN = crypto.randomBytes(24).toString("hex");
const results = [];
async function step(name, fn) {
  try {
    const d = await fn();
    results.push(true);
    console.log(`PASS ${name}${d ? ` (${d})` : ""}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL ${name}: ${e.message}`);
  }
}

const fake = await startFakeServer(TOKEN);
const env = { ...process.env, PROOFDESK_SERVER_URL: fake.url, PROOFDESK_WORKER_TOKEN: TOKEN, PROOFDESK_WORKER_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "pd-worker-test-")) };
const wasm = await W.loadWasm();
const quiet = () => {};

// A visitor challenge for `program`, signed by a fresh maintainer key with the WASM export.
function visitorChallenge(program, over = {}, { order = W.VISITOR_KEYS, priv = crypto.randomBytes(32).toString("hex"), signWith = null } = {}) {
  const stock = JSON.parse(fs.readFileSync(path.join(W.REPO, "challenges", `${program}.json`), "utf8"));
  const pub = wasm.maintainer_public_key(priv);
  const c = {
    ...stock,
    id: `${program}-u${crypto.randomBytes(8).toString("hex")}`,
    title: "worker test",
    price_shannons: 200_000_000,
    maintainer_pubkey: pub,
    expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    ...over,
  };
  const ordered = Object.fromEntries(order.filter((k) => k in c).map((k) => [k, c[k]]));
  const bytes = Buffer.from(JSON.stringify(ordered, null, 2) + "\n");
  return { c: ordered, bytes, priv, signature: wasm.sign_challenge(bytes, signWith ?? priv) };
}
const INPUT = {
  "molecule-117": { buffer_hex: "10000000 0c000000 64000000 00000000" },
  "chrono-1705": { format: "%Y-%m-%dT%H:%M:%S%.3fZ", text: "2025-06-03T13:48:36.1234Z" },
};
let n = 0;
const job = (ch, input, extra = {}) => ({ job_id: `job${++n}`, challenge_id: ch.c.id, challenge_b64: ch.bytes.toString("base64"), signature: ch.signature, input, ...extra });

const cfg = await W.loadConfig(env);
console.log(`mode ${cfg.mode}, CLI ${cfg.bin}`);
const calls = [];
const recorder = async (cmd, args) => {
  calls.push([cmd, ...args]);
  return { code: 1, stdout: "", stderr: "the CLI must not run in this test", timedOut: false };
};

await step("programOf: stock and visitor ids only", () => {
  assert.equal(W.programOf("molecule-117"), "molecule-117");
  assert.equal(W.programOf("chrono-1705-u0123456789abcdef"), "chrono-1705");
  for (const bad of ["molecule-117-u0123", "molecule-117-uABCDEF0123456789", "x", "molecule-117-u0123456789abcdef/..", null]) assert.equal(W.programOf(bad), null, String(bad));
});
await step("FIBER_RPC: loopback http or https, no credentials", () => {
  W.checkRpcUrl("http://127.0.0.1:8227");
  W.checkRpcUrl("http://localhost:8227");
  W.checkRpcUrl("https://node.example.org/rpc");
  assert.throws(() => W.checkRpcUrl("http://10.0.0.5:8227"));
  assert.throws(() => W.checkRpcUrl("http://u:p@127.0.0.1:8227"));
});
await step("paths are translated for WSL and left alone natively", () => {
  assert.equal(W.cliPath({ mode: "wsl" }, "C:\\Users\\x\\job 1\\challenge.json"), "/mnt/c/Users/x/job 1/challenge.json");
  assert.equal(W.cliPath({ mode: "native" }, "/tmp/a"), "/tmp/a");
});
await step("config refuses a short token and a missing server", async () => {
  await assert.rejects(W.loadConfig({ PROOFDESK_SERVER_URL: fake.url, PROOFDESK_WORKER_TOKEN: "short" }, "linux"));
  await assert.rejects(W.loadConfig({ PROOFDESK_WORKER_TOKEN: TOKEN }, "linux"));
});
await step("an empty queue is idle", async () => assert.equal(await W.pollOnce(cfg, { runner: recorder, log: quiet }), "idle"));
await step("a wrong token is refused by the server and reported, nothing is taken", async () => {
  fake.queue.push(job(visitorChallenge("molecule-117"), INPUT["molecule-117"]));
  await assert.rejects(W.pollOnce({ ...cfg, token: "x".repeat(32) }, { runner: recorder, log: quiet }), /404/);
  assert.equal(fake.queue.length, 1);
  fake.queue.length = 0;
});
await step("the bearer token is sent", () => assert.ok(fake.seenAuth.includes(`Bearer ${TOKEN}`)));

// Each refusal: the job is failed with this reason, and the CLI never runs.
const refusals = [
  ["signed by another key", () => job(visitorChallenge("molecule-117", {}, { signWith: crypto.randomBytes(32).toString("hex") }), INPUT["molecule-117"]), /signature does not verify/],
  ["signature of other bytes", () => {
    const a = visitorChallenge("molecule-117");
    return job(a, INPUT["molecule-117"], { challenge_b64: Buffer.concat([a.bytes, Buffer.from(" ")]).toString("base64") });
  }, /signature|in order|not JSON/],
  ["program field swapped (image_id), signed", () => job(visitorChallenge("molecule-117", { image_id: "00".repeat(32) }), INPUT["molecule-117"]), /image_id is not/],
  ["program field swapped (rule), signed", () => job(visitorChallenge("chrono-1705", { rule: "anything goes" }), INPUT["chrono-1705"]), /rule is not/],
  ["expired", () => job(visitorChallenge("molecule-117", { expires_at: new Date(Date.now() - 1000).toISOString() }), INPUT["molecule-117"]), /expired/],
  ["expires in 40 days", () => job(visitorChallenge("molecule-117", { expires_at: new Date(Date.now() + 40 * 86_400_000).toISOString() }), INPUT["molecule-117"]), /30 days/],
  ["expiry not ISO UTC", () => job(visitorChallenge("molecule-117", { expires_at: "next week" }), INPUT["molecule-117"]), /ISO 8601/],
  ["title of 61 characters", () => job(visitorChallenge("molecule-117", { title: "x".repeat(61) }), INPUT["molecule-117"]), /title/],
  ["title with a control character", () => job(visitorChallenge("molecule-117", { title: "a\u0007b" }), INPUT["molecule-117"]), /title/],
  ["price 10 CKB", () => job(visitorChallenge("molecule-117", { price_shannons: 1_000_000_000 }), INPUT["molecule-117"]), /price/],
  ["fields out of order", () => job(visitorChallenge("molecule-117", {}, { order: [...W.VISITOR_KEYS].reverse() }), INPUT["molecule-117"]), /in order/],
  ["extra field", () => job(visitorChallenge("molecule-117", { extra: 1 }, { order: [...W.VISITOR_KEYS, "extra"] }), INPUT["molecule-117"]), /in order/],
  ["file id differs from the job's", () => {
    const a = visitorChallenge("molecule-117");
    return job(a, INPUT["molecule-117"], { challenge_id: "molecule-117-u0000000000000000" });
  }, /another id/],
  ["unknown challenge id", () => job(visitorChallenge("molecule-117"), INPUT["molecule-117"], { challenge_id: "other-u0123456789abcdef" }), /unknown challenge id/],
  ["input that does not break the rule", () => job(visitorChallenge("chrono-1705"), { format: "%Y-%m-%dT%H:%M:%S%.3fZ", text: "2025-06-03T13:48:36.123Z" }), /does not break the rule/],
  ["input of the wrong shape", () => job(visitorChallenge("chrono-1705"), INPUT["molecule-117"]), /chrono input is/],
  ["input with an extra key", () => job(visitorChallenge("molecule-117"), { ...INPUT["molecule-117"], cmd: "$(rm -rf /)" }), /molecule input is/],
  ["input over 4 KB", () => job(visitorChallenge("molecule-117"), { buffer_hex: "00".repeat(3000) }), /at most 4096/],
  ["input that is not hex", () => job(visitorChallenge("molecule-117"), { buffer_hex: "zz" }), /cannot be encoded/],
  ["stock challenge, altered bytes", () => {
    const b = fs.readFileSync(path.join(W.REPO, "challenges", "molecule-117.json"));
    const sig = fs.readFileSync(path.join(W.REPO, "challenges", "molecule-117.sig"), "utf8").trim();
    const altered = Buffer.from(b.toString().replace("100000000", "900000000"));
    return { job_id: `job${++n}`, challenge_id: "molecule-117", challenge_b64: altered.toString("base64"), signature: sig, input: INPUT["molecule-117"] };
  }, /byte for byte/],
  ["malformed signature", () => job(visitorChallenge("molecule-117"), INPUT["molecule-117"], { signature: "zz" }), /no challenge file or signature/],
];
for (const [name, make, re] of refusals) {
  await step(`refused before proving: ${name}`, async () => {
    const j = make();
    fake.queue.push(j);
    calls.length = 0;
    assert.equal(await W.pollOnce(cfg, { runner: recorder, log: quiet }), "failed");
    const r = fake.results.get(j.job_id);
    assert.ok(r?.fail, "no fail posted");
    assert.match(r.fail.error, re);
    assert.equal(r.done, undefined);
    assert.equal(calls.length, 0, `the CLI ran: ${JSON.stringify(calls)}`);
    return r.fail.error;
  });
}
await step("a stock challenge as published passes the checks", async () => {
  const b = fs.readFileSync(path.join(W.REPO, "challenges", "chrono-1705.json"));
  const sig = fs.readFileSync(path.join(W.REPO, "challenges", "chrono-1705.sig"), "utf8").trim();
  const j = await W.checkJob({ job_id: "s1", challenge_id: "chrono-1705", challenge_b64: b.toString("base64"), signature: sig, input: INPUT["chrono-1705"] }, cfg);
  assert.equal(j.visitor, false);
});
await step("a job without a usable job_id is not answered", async () => {
  fake.queue.push({ job_id: "../x", challenge_id: "molecule-117" });
  await assert.rejects(W.pollOnce(cfg, { runner: recorder, log: quiet }), /job_id/);
});
await step("a CLI failure is reported with its reason, not an internal error", async () => {
  // Past the checks, so the (recording) CLI is reached and fails; node_info is real or faked.
  const ch = visitorChallenge("molecule-117");
  const j = job(ch, INPUT["molecule-117"]);
  fake.queue.push(j);
  calls.length = 0;
  const fakeFetch = async (url, init) => (url === cfg.fiberRpc ? new Response(JSON.stringify({ result: { pubkey: "03" + "96".repeat(32) } })) : fetch(url, init));
  assert.equal(await W.pollOnce(cfg, { runner: recorder, fetchImpl: fakeFetch, log: quiet }), "failed");
  assert.match(fake.results.get(j.job_id).fail.error, /^proving failed: the CLI must not run in this test/);
  const args = calls[0];
  assert.ok(args.includes("prove"));
  // No visitor value on the command line: not the id, not the input, not the challenge text.
  for (const v of [ch.c.id, "10000000", ch.c.title]) assert.ok(!args.some((a) => a.includes(v)), `${v} reached the command line: ${args.join(" ")}`);
  return args.slice(cfg.prefix.length + 1).join(" ").slice(0, 160);
});

if (REAL) {
  for (const program of ["molecule-117"]) {
    await step(`real job: ${program} visitor challenge is proved, checked and posted`, async () => {
      // k for this test goes to a throwaway secrets dir on the CLI's side, removed at the end.
      const sub = `worker-test-${crypto.randomBytes(4).toString("hex")}`;
      const secretsDir = (cfg.mode === "wsl" ? path.posix : path).join(path.posix.dirname(cfg.secretsDir), sub);
      const rcfg = { ...cfg, secretsDir };
      const ch = visitorChallenge(program);
      const j = job(ch, INPUT[program]);
      fake.queue.push(j);
      const t0 = Date.now();
      const r = await W.pollOnce(rcfg, { log: console.log });
      const res = fake.results.get(j.job_id);
      try {
        assert.equal(r, "done", JSON.stringify(res));
        const offer = res.done;
        assert.match(offer.offer_id, new RegExp(`^${ch.c.id}-[0-9a-f]{16}$`));
        assert.deepEqual(Object.keys(offer).sort(), ["invoice", "meta", "offer_id", "receipt_b64"]);
        // The buyer's side, in the browser's WASM: the receipt, the challenge, the key.
        const journal = JSON.parse(wasm.verify_receipt(Buffer.from(offer.receipt_b64, "base64"), ch.c.image_id));
        assert.equal(journal.challenge_sha256, crypto.createHash("sha256").update(ch.bytes).digest("hex"));
        assert.equal(journal.M, ch.c.maintainer_pubkey);
        assert.equal(journal.payee, offer.meta.payee);
        // The CLI with the visitor challenge passed by path: verify, then open with k + the key.
        const d = fs.mkdtempSync(path.join(os.tmpdir(), "pd-worker-offer-"));
        const od = path.join(d, offer.offer_id);
        fs.mkdirSync(od);
        fs.writeFileSync(path.join(od, "receipt.bin"), Buffer.from(offer.receipt_b64, "base64"));
        fs.writeFileSync(path.join(od, "meta.json"), JSON.stringify(offer.meta));
        fs.writeFileSync(path.join(d, "visitor.json"), ch.bytes);
        fs.writeFileSync(path.join(d, "visitor.sig"), ch.signature + "\n");
        fs.writeFileSync(path.join(d, "m.key"), ch.priv);
        const v = await W.runCli(rcfg, [cfg.bin, "verify", W.cliPath(cfg, od), "--challenge", W.cliPath(cfg, path.join(d, "visitor.json")), "--maintainer-pubkey", ch.c.maintainer_pubkey], { timeoutMs: 120_000 });
        assert.equal(v.code, 0, v.stderr);
        assert.match(v.stdout, /expires at/);
        const kFile = (cfg.mode === "wsl" ? path.posix : path).join(secretsDir, `${offer.offer_id}.k.hex`);
        const o = await W.runCli(rcfg, [cfg.bin, "open", W.cliPath(cfg, od), kFile, W.cliPath(cfg, path.join(d, "m.key")), "--challenge", W.cliPath(cfg, path.join(d, "visitor.json"))], { timeoutMs: 120_000 });
        assert.match(o.stdout, /RESULT: the old revision breaks the rule, the fixed revision keeps it/, o.stderr);
        fs.rmSync(d, { recursive: true, force: true });
        return `${offer.offer_id} in ${((Date.now() - t0) / 1000).toFixed(1)} s, opened with k + the visitor's key`;
      } finally {
        await W.runCli(rcfg, ["rm", "-rf", "--", secretsDir], { timeoutMs: 30_000 });
      }
    });
  }
}

await fake.close();
fs.rmSync(env.PROOFDESK_WORKER_DIR, { recursive: true, force: true });
const failed = results.filter((x) => !x).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
