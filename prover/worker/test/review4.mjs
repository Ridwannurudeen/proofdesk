// Review 4, finding 6 (and the worker part of finding 1). Each step failed before its fix.
// Usage: node prover/worker/test/review4.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as W from "../lib.mjs";

let passed = 0;
let failed = 0;
async function step(name, fn) {
  try {
    const d = await fn();
    passed++;
    console.log(`PASS ${name}${d ? ` (${d})` : ""}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${String(e.message).split("\n")[0]}`);
  }
}
const TOKEN = crypto.randomBytes(24).toString("hex");
const base = { PROOFDESK_WORKER_TOKEN: TOKEN, PROOFDESK_WORKER_MODE: "native", PROOFDESK_WORKER_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "pd-r4-worker-")) };
const quiet = () => {};

await step("the server URL must be https, or http to this machine (the token is sent in it)", async () => {
  await assert.rejects(W.loadConfig({ ...base, PROOFDESK_SERVER_URL: "http://proofdesk.example" }), /https/);
  await assert.rejects(W.loadConfig({ ...base, PROOFDESK_SERVER_URL: "https://u:p@proofdesk.example" }), /user/);
  for (const ok of ["https://proofdesk.example", "http://127.0.0.1:8790", "http://localhost:8790", "http://[::1]:8790"]) await W.loadConfig({ ...base, PROOFDESK_SERVER_URL: ok });
});

await step("requests to the server refuse redirects and time out", async () => {
  const cfg = await W.loadConfig({ ...base, PROOFDESK_SERVER_URL: "http://127.0.0.1:9" });
  let init = null;
  const fetchImpl = async (url, i) => {
    init = i;
    return new Response(null, { status: 204 });
  };
  assert.equal(await W.pollOnce(cfg, { fetchImpl, log: quiet }), "idle");
  assert.equal(init.redirect, "error");
  assert.ok(init.signal instanceof AbortSignal, "a timeout signal");
});

await step("the CLI runs under timeout -k, so a stuck prover dies inside WSL or Linux too", async () => {
  const cfg = await W.loadConfig({ ...base, PROOFDESK_SERVER_URL: "http://127.0.0.1:9" });
  let seen = null;
  await W.runCli(cfg, ["/bin/proofdesk", "verify", "x"], { timeoutMs: 120_000 }, async (cmd, args) => {
    seen = [cmd, ...args];
    return { code: 0, stdout: "", stderr: "", timedOut: false };
  });
  assert.deepEqual(seen.slice(0, 4), ["timeout", "-k", "10", "120"]);
  assert.equal(seen[4], "/bin/proofdesk");
  const wsl = { ...cfg, mode: "wsl", prefix: ["wsl.exe", "-d", "Ubuntu", "--exec"] };
  await W.runCli(wsl, ["/bin/proofdesk", "prove"], { timeoutMs: 60_000 }, async (cmd, args) => {
    seen = [cmd, ...args];
    return { code: 0, stdout: "", stderr: "", timedOut: false };
  });
  assert.deepEqual(seen.slice(0, 8), ["wsl.exe", "-d", "Ubuntu", "--exec", "timeout", "-k", "10", "60"]);
});

await step("the worker's whole job fits in the server's 10 minutes", async () => {
  const cfg = await W.loadConfig({ ...base, PROOFDESK_SERVER_URL: "http://127.0.0.1:9" });
  assert.ok(cfg.proveTimeoutMs <= 6 * 60_000, `default prove timeout ${cfg.proveTimeoutMs}`);
  await assert.rejects(W.loadConfig({ ...base, PROOFDESK_SERVER_URL: "http://127.0.0.1:9", PROOFDESK_PROVE_TIMEOUT_MS: String(9 * 60_000) }), /at most/);
});

await step("errors sent to the server carry no file paths", () => {
  const s = W.safeReason("proving failed: cannot create /home/researcher/proofdesk-secrets/k/abc.k.hex: exists (staging /mnt/c/Users/researcher/AppData/Local/Temp/job-1 and C:\\Users\\researcher\\x)");
  assert.doesNotMatch(s, /researcher|researcher|\/home|\/mnt|C:\\/);
  assert.match(s, /^proving failed: cannot create <path>: exists/);
});

await step("a visitor challenge sealed to the demo (stock) key is refused", async () => {
  const cfg = await W.loadConfig({ ...base, PROOFDESK_SERVER_URL: "http://127.0.0.1:9" });
  const wasm = await W.loadWasm();
  const stock = JSON.parse(fs.readFileSync(path.join(W.REPO, "challenges", "chrono-1705.json"), "utf8"));
  // a key whose public key we make the "demo" one by swapping the stock file's pubkey in a copy
  const priv = crypto.randomBytes(32).toString("hex");
  const pub = wasm.maintainer_public_key(priv);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "pd-r4-repo-"));
  fs.mkdirSync(path.join(repo, "challenges"));
  fs.mkdirSync(path.join(repo, "verify-wasm"));
  fs.cpSync(path.join(W.REPO, "verify-wasm", "pkg"), path.join(repo, "verify-wasm", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(repo, "challenges", "chrono-1705.json"), JSON.stringify({ ...stock, maintainer_pubkey: pub }, null, 2) + "\n");
  const c = { id: `chrono-1705-u${crypto.randomBytes(8).toString("hex")}`, title: stock.title, repo: stock.repo, old_rev: stock.old_rev, rule: stock.rule, image_id: stock.image_id, price_shannons: 100000000, network: "testnet", maintainer_pubkey: pub, expires_at: new Date(Date.now() + 2 * 86400000).toISOString() };
  const bytes = Buffer.from(JSON.stringify(c, null, 2) + "\n");
  const job = { job_id: "j1", challenge_id: c.id, challenge_b64: bytes.toString("base64"), signature: wasm.sign_challenge(bytes, priv), input: { format: "%Y-%m-%dT%H:%M:%S%.3fZ", text: "2025-06-03T13:48:36.1234Z" } };
  try {
    await assert.rejects(W.checkJob(job, { ...cfg, repo }), /demo/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

fs.rmSync(base.PROOFDESK_WORKER_DIR, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
