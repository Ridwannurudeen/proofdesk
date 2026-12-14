// The prover worker (SPEC, "Version 2"): polls the server for one proving job at a time,
// checks the challenge itself, proves with the CLI, runs the same offer and invoice checks as
// make-offers.sh, and posts the offer. k stays on this machine (in SECRETS_DIR, written by the
// CLI); the worker never reads it.
//
// No visitor value is placed on any command line: commands are started without a shell
// (child_process.spawn with an argument array), and every argument is a path or value chosen
// here. The challenge and input go into files with fixed names in a fresh job directory.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(here, "..", "..");

export const PROGRAMS = ["molecule-117", "chrono-1705"];
/** Fields of a challenge file, in the order the SPEC fixes. */
export const STOCK_KEYS = ["id", "title", "repo", "old_rev", "rule", "image_id", "price_shannons", "network", "maintainer_pubkey"];
export const VISITOR_KEYS = [...STOCK_KEYS, "expires_at"];
/** Fields that are fixed per program and must equal the stock challenge file's. */
export const PROGRAM_FIELDS = ["repo", "old_rev", "rule", "image_id", "network"];
export const MAX_INPUT_BYTES = 4096;
export const MIN_PRICE = 100_000_000n;
export const MAX_PRICE = 500_000_000n;
const DAY_MS = 86_400_000;

/** A job the worker refuses or cannot finish; `message` is safe to send to the server. */
export class JobError extends Error {}
const refuse = (m) => {
  throw new JobError(m);
};

/** The program of a stock or visitor challenge id (`<program>-u<16 hex>`), or null. */
export function programOf(id) {
  if (typeof id !== "string") return null;
  return PROGRAMS.find((p) => id === p || new RegExp(`^${p}-u[0-9a-f]{16}$`).test(id)) ?? null;
}

// ---------- configuration ----------

/** Loopback http or https, no user:password: new_invoice carries k (as in make-offers.sh). */
export function checkRpcUrl(u) {
  let url;
  try {
    url = new URL(u);
  } catch {
    throw new Error(`FIBER_RPC is not a URL: ${u}`);
  }
  if (url.username || url.password) throw new Error("FIBER_RPC must not contain user:password");
  const loop = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (url.protocol === "http:" && loop))) throw new Error(`FIBER_RPC must be http to this machine or https: ${u}`);
  return url.href;
}

function run(cmd, args, { stdin = null, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + e.message, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.stdin.end(stdin ?? "");
  });
}

/**
 * Configuration from the environment. On Windows the CLI runs inside WSL (`wsl.exe -d
 * <distro> --exec ...`, no shell) and paths are translated to /mnt/<drive>/...; elsewhere it
 * runs directly.
 */
export async function loadConfig(env = process.env, platform = process.platform, runner = run) {
  const serverUrl = env.PROOFDESK_SERVER_URL;
  if (!serverUrl) throw new Error("PROOFDESK_SERVER_URL is required");
  const server = new URL(serverUrl);
  // The worker token travels in every request: https, or plain http only to this machine.
  const loopbackHost = ["127.0.0.1", "localhost", "[::1]"].includes(server.hostname);
  if (!(server.protocol === "https:" || (server.protocol === "http:" && loopbackHost))) throw new Error("PROOFDESK_SERVER_URL must be https, or http to this machine (127.0.0.1, localhost, [::1])");
  if (server.username || server.password) throw new Error("PROOFDESK_SERVER_URL must not contain user:password");
  const token = env.PROOFDESK_WORKER_TOKEN ?? "";
  if (token.length < 24) throw new Error("PROOFDESK_WORKER_TOKEN must be at least 24 characters");
  const mode = env.PROOFDESK_WORKER_MODE ?? (platform === "win32" ? "wsl" : "native");
  if (!["wsl", "native"].includes(mode)) throw new Error("PROOFDESK_WORKER_MODE is wsl or native");
  const distro = env.PROOFDESK_WSL_DISTRO ?? "Ubuntu";
  const prefix = mode === "wsl" ? ["wsl.exe", "-d", distro, "--exec"] : [];
  // HOME on the CLI's side (WSL's home on Windows), for the defaults below.
  let cliHome = os.homedir();
  if (mode === "wsl") {
    const r = await runner(prefix[0], [...prefix.slice(1), "printenv", "HOME"], { timeoutMs: 30_000 });
    cliHome = r.stdout.trim();
    if (r.code !== 0 || !cliHome.startsWith("/")) throw new Error(`cannot read HOME inside WSL ${distro}: ${r.stderr.trim()}`);
  }
  const cliJoin = mode === "wsl" ? path.posix.join : path.join;
  const workDir = path.resolve(env.PROOFDESK_WORKER_DIR ?? path.join(os.tmpdir(), "proofdesk-worker"));
  // The server fails a job 10 minutes after the worker takes it. Proving (at most 6 minutes),
  // verify (2) and the invoice check (1) together stay under that.
  const proveTimeoutMs = Number(env.PROOFDESK_PROVE_TIMEOUT_MS ?? 6 * 60_000);
  if (!(proveTimeoutMs > 0 && proveTimeoutMs <= 6 * 60_000)) throw new Error("PROOFDESK_PROVE_TIMEOUT_MS must be at most 360000 (6 minutes), so the whole job fits in the server's 10");
  return {
    serverUrl: server.href.replace(/\/$/, ""),
    token,
    mode,
    prefix,
    bin: env.PROOFDESK_BIN ?? cliJoin(cliHome, "proofdesk-target", "release", "proofdesk"),
    python: env.PROOFDESK_PYTHON ?? "python3",
    // Where the CLI writes k, on the CLI's side. Outside the work dir, which is deleted per job.
    secretsDir: env.SECRETS_DIR ?? cliJoin(cliHome, "proofdesk-secrets", "k"),
    workDir,
    fiberRpc: checkRpcUrl(env.FIBER_RPC ?? "http://127.0.0.1:8227"),
    repo: path.resolve(env.PROOFDESK_REPO ?? REPO),
    pollMs: Number(env.PROOFDESK_POLL_MS ?? 3000),
    proveTimeoutMs,
  };
}

/** A path on this machine as the CLI sees it (C:\x\y -> /mnt/c/x/y in WSL mode). */
export function cliPath(cfg, p) {
  if (cfg.mode !== "wsl") return p;
  const abs = path.win32.resolve(p);
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(abs);
  if (!m) throw new Error(`cannot reach ${abs} from WSL`);
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, "/")}`;
}

/**
 * Runs a program on the CLI's side: directly, or through `wsl.exe --exec` (never a shell).
 * With a time limit the program runs under coreutils `timeout -k 10 <s>` on the CLI's side, so
 * a stuck prover is killed there too (killing wsl.exe alone would leave it running in WSL).
 */
export function runCli(cfg, args, opts = {}, runner = run) {
  const limited = opts.timeoutMs ? ["timeout", "-k", "10", String(Math.ceil(opts.timeoutMs / 1000)), ...args] : args;
  const full = [...cfg.prefix, ...limited];
  // the local watchdog fires a little after the remote one, as a last resort
  return runner(full[0], full.slice(1), opts.timeoutMs ? { ...opts, timeoutMs: opts.timeoutMs + 20_000 } : opts);
}

// ---------- the WASM verifier (the same code the browser runs) ----------

let wasm = null;
export async function loadWasm(repo = REPO) {
  if (wasm) return wasm;
  const pkg = path.join(repo, "verify-wasm", "pkg");
  const mod = await import(pathToFileURL(path.join(pkg, "proofdesk_verify_wasm.js")).href);
  mod.initSync({ module: fs.readFileSync(path.join(pkg, "proofdesk_verify_wasm_bg.wasm")) });
  wasm = mod;
  return mod;
}

// ---------- job checks (before anything is proved) ----------

/** Re-serializes the input with only the program's keys, or refuses it. */
export function cleanInput(program, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) refuse("input must be a JSON object");
  if (Buffer.byteLength(JSON.stringify(input), "utf8") > MAX_INPUT_BYTES) refuse(`input must be at most ${MAX_INPUT_BYTES} bytes`);
  const keys = Object.keys(input).sort().join(",");
  if (program === "chrono-1705") {
    if (keys !== "format,text" || typeof input.format !== "string" || typeof input.text !== "string") refuse('chrono input is {"format": string, "text": string}');
    return JSON.stringify({ format: input.format, text: input.text });
  }
  if (keys !== "buffer_hex" || typeof input.buffer_hex !== "string") refuse('molecule input is {"buffer_hex": string}');
  return JSON.stringify({ buffer_hex: input.buffer_hex });
}

/**
 * Checks a job from /api/worker/next. Returns {jobId, id, program, bytes, challenge, signature,
 * stockPath, inputJson}. Throws JobError with a reason for the server.
 */
export async function checkJob(job, cfg, now = Date.now()) {
  const mod = await loadWasm(cfg.repo);
  if (!job || typeof job !== "object") refuse("the job is not an object");
  const jobId = job.job_id;
  if (typeof jobId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(jobId)) throw new Error("the job has no usable job_id");
  const id = job.challenge_id;
  const program = programOf(id);
  if (!program) refuse("unknown challenge id");
  if (typeof job.challenge_b64 !== "string" || typeof job.signature !== "string" || !/^[0-9a-f]{128}$/.test(job.signature)) refuse("the job has no challenge file or signature");
  const bytes = Buffer.from(job.challenge_b64, "base64");
  if (bytes.length === 0 || bytes.length > 16384 || bytes.toString("base64") !== job.challenge_b64) refuse("the challenge file is not canonical base64 of at most 16 KB");
  let c;
  try {
    c = JSON.parse(bytes.toString("utf8"));
  } catch {
    refuse("the challenge file is not JSON");
  }
  if (!c || typeof c !== "object" || Array.isArray(c)) refuse("the challenge file is not a JSON object");
  if (c.id !== id) refuse("the challenge file names another id");
  const visitor = id !== program;
  const keys = visitor ? VISITOR_KEYS : STOCK_KEYS;
  if (Object.keys(c).join(",") !== keys.join(",")) refuse(`the challenge fields must be, in order: ${keys.join(", ")}`);

  const stockPath = path.join(cfg.repo, "challenges", `${program}.json`);
  const stockBytes = fs.readFileSync(stockPath);
  const stock = JSON.parse(stockBytes.toString("utf8"));
  if (visitor) {
    for (const f of PROGRAM_FIELDS) if (c[f] !== stock[f]) refuse(`${f} is not the ${program} program's`);
    // The demo maintainer key is public: a visitor challenge sealed to it could be opened by anyone.
    if (c.maintainer_pubkey === stock.maintainer_pubkey) refuse("a visitor challenge may not use the demo maintainer key");
    // The program's own title, or a name of 1 to 60 characters (SPEC "Maintainer"), as the server checks.
    const nameOk = typeof c.title === "string" && c.title.length >= 1 && c.title.length <= 60 && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(c.title);
    if (c.title !== stock.title && !nameOk) refuse("title must be the program's title or a name of 1 to 60 characters");
    if (!Number.isSafeInteger(c.price_shannons) || BigInt(c.price_shannons) < MIN_PRICE || BigInt(c.price_shannons) > MAX_PRICE) refuse("price must be 1 to 5 CKB");
    const exp = typeof c.expires_at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(c.expires_at) ? Date.parse(c.expires_at) : NaN;
    if (!Number.isFinite(exp)) refuse("expires_at must be an ISO 8601 UTC time");
    if (exp <= now) refuse("the challenge has expired");
    if (exp > now + 31 * DAY_MS) refuse("the challenge expires more than 30 days from now");
  } else if (!bytes.equals(stockBytes)) {
    refuse("a stock challenge must be byte for byte the published file");
  }
  if (typeof c.maintainer_pubkey !== "string" || !/^0[23][0-9a-f]{64}$/.test(c.maintainer_pubkey)) refuse("maintainer_pubkey must be a compressed public key");
  let sigOk = false;
  try {
    sigOk = mod.verify_challenge_signature(bytes, job.signature, c.maintainer_pubkey) === true;
  } catch {
    sigOk = false;
  }
  if (!sigOk) refuse("the challenge signature does not verify with the key it names");

  const inputJson = cleanInput(program, job.input);
  let x;
  try {
    x = mod.encode_input(program, inputJson);
  } catch (e) {
    refuse(`the input cannot be encoded: ${e.message ?? e}`);
  }
  if (JSON.parse(mod.replay(id, x, "old")).verdict !== "fails") refuse("this input does not break the rule on the old revision, so it cannot be proved");
  return { jobId, id, program, visitor, bytes, challenge: c, signature: job.signature, stockPath, inputJson };
}

// ---------- server and node ----------

async function server(cfg, method, route, body, fetchImpl) {
  // No redirects (the token must not follow one), and a time limit on every request.
  const res = await fetchImpl(`${cfg.serverUrl}${route}`, {
    method,
    headers: { authorization: `Bearer ${cfg.token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { text };
  }
  return { status: res.status, data };
}

async function fiber(cfg, method, params, fetchImpl) {
  const res = await fetchImpl(cfg.fiberRpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  const d = await res.json();
  if (d.error) throw new Error(`${method}: ${JSON.stringify(d.error).slice(0, 200)}`);
  return { raw: d, result: d.result };
}

/** A failure reason as it may leave this machine: no file paths (k's folder, the job's staging
 * folder), one line, at most 300 characters. */
export function safeReason(s) {
  return String(s ?? "")
    .replace(/[A-Za-z]:\\[^\s"'):,;]*/g, "<path>")
    .replace(/(?:~|\/(?:home|mnt|tmp|root|var|usr|opt|run|Users|private))(?:\/[^\s"'):,;]*)?/g, "<path>")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 300);
}

const lastLine = (s) =>
  safeReason(
    s
      .trim()
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .pop()
      ?.replace(/^Error:\s*/, "") ?? "",
  );

// ---------- one job ----------

/**
 * Proves one checked job and returns {offer_id, receipt_b64, invoice, meta}. Every check of
 * make-offers.sh runs before it is returned. The job directory is removed afterwards; k stays
 * in cfg.secretsDir.
 */
export async function proveJob(j, cfg, { runner = run, fetchImpl = fetch } = {}) {
  const payee = (await fiber(cfg, "node_info", [], fetchImpl)).result?.pubkey;
  if (!/^0[23][0-9a-f]{64}$/.test(payee ?? "")) throw new JobError("the researcher node did not report its public key");
  fs.mkdirSync(cfg.workDir, { recursive: true });
  const dir = fs.mkdtempSync(path.join(cfg.workDir, "job-"));
  try {
    // Fixed file names: nothing from the job reaches a command line.
    let chFile = path.join(dir, "challenge.json");
    if (j.visitor) {
      fs.writeFileSync(chFile, j.bytes);
      fs.writeFileSync(path.join(dir, "challenge.sig"), j.signature + "\n");
    } else {
      chFile = j.stockPath; // byte for byte the published file, with its .sig next to it
    }
    const inFile = path.join(dir, "input.json");
    fs.writeFileSync(inFile, j.inputJson);
    const offers = path.join(dir, "offers");
    fs.mkdirSync(offers);
    const ch = cliPath(cfg, chFile);
    const prove = await runCli(
      cfg,
      [cfg.bin, "prove", "--challenge", ch, "--input", cliPath(cfg, inFile), "--payee", payee, "--out", cliPath(cfg, offers), "--secret-out", cfg.secretsDir, "--fiber-rpc", cfg.fiberRpc],
      { timeoutMs: cfg.proveTimeoutMs },
      runner,
    );
    if (prove.timedOut) throw new JobError("proving took too long");
    if (prove.code !== 0) throw new JobError(`proving failed: ${lastLine(prove.stderr) || lastLine(prove.stdout)}`);
    const offerId = /^offer id: *(\S+)$/m.exec(prove.stdout)?.[1];
    if (!offerId || offerId !== `${j.id}-${offerId.slice(j.id.length + 1)}` || !/^[0-9a-f]{16}$/.test(offerId.slice(j.id.length + 1))) throw new JobError("the prover returned an unexpected offer id");
    const offerDir = path.join(offers, offerId);

    // As make-offers.sh: H from the verified journal (with the challenge's own key pinned),
    // then the node's parse of the invoice against H, price, payee and sha256(k).
    const verify = await runCli(cfg, [cfg.bin, "verify", cliPath(cfg, offerDir), "--challenge", ch, "--maintainer-pubkey", j.challenge.maintainer_pubkey], { timeoutMs: 120_000 }, runner);
    if (verify.code !== 0) throw new JobError(`the offer does not verify: ${lastLine(verify.stderr)}`);
    const h = /^ {2}H {2,}([0-9a-f]{64})$/m.exec(verify.stdout)?.[1];
    if (!h) throw new JobError("could not read H from proofdesk verify");
    const invoice = fs.readFileSync(path.join(offerDir, "invoice.txt"), "utf8").trim();
    const parsed = await fiber(cfg, "parse_invoice", [{ invoice }], fetchImpl);
    const kFile = (cfg.mode === "wsl" ? path.posix.join : path.join)(cfg.secretsDir, `${offerId}.k.hex`);
    const check = await runCli(
      cfg,
      [cfg.python, "-I", cliPath(cfg, path.join(cfg.repo, "prover", "scripts", "check_invoice.py")), h, String(j.challenge.price_shannons), payee, kFile],
      { stdin: JSON.stringify(parsed.raw), timeoutMs: 60_000 },
      runner,
    );
    if (check.code !== 0) throw new JobError(lastLine(check.stderr) || "the invoice check failed");

    const meta = JSON.parse(fs.readFileSync(path.join(offerDir, "meta.json"), "utf8"));
    if (Object.keys(meta).sort().join(",") !== "challenge_id,payee" || meta.challenge_id !== j.id || meta.payee !== payee) throw new JobError("meta.json does not match the job");
    const receipt = fs.readFileSync(path.join(offerDir, "receipt.bin"));
    // The browser's own check, once more, before the offer leaves this machine.
    const mod = await loadWasm(cfg.repo);
    const journal = JSON.parse(mod.verify_receipt(receipt, j.challenge.image_id));
    if (journal.H !== h || journal.payee !== payee || journal.M !== j.challenge.maintainer_pubkey) throw new JobError("the receipt's journal does not match the offer");
    if (journal.challenge_sha256 !== crypto.createHash("sha256").update(j.bytes).digest("hex")) throw new JobError("the receipt is for another challenge file");
    return { offer_id: offerId, receipt_b64: receipt.toString("base64"), invoice, meta };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Asks the server for one job and finishes it. Returns "idle", "done" or "failed"; throws only
 * when the server cannot be reached or refuses the worker.
 */
export async function pollOnce(cfg, { runner = run, fetchImpl = fetch, log = console.log, now = Date.now } = {}) {
  const next = await server(cfg, "GET", "/api/worker/next", null, fetchImpl);
  if (next.status === 204) return "idle";
  if (next.status !== 200) throw new Error(`the server answered ${next.status} to /api/worker/next${next.status === 404 ? " (wrong token, or no worker configured)" : ""}`);
  const job = next.data;
  const jobPath = typeof job?.job_id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(job.job_id) ? encodeURIComponent(job.job_id) : null;
  if (!jobPath) throw new Error("the server sent a job without a usable job_id");
  const t0 = now();
  try {
    const j = await checkJob(job, cfg, now());
    log(`job ${job.job_id}: ${j.id}, proving`);
    const offer = await proveJob(j, cfg, { runner, fetchImpl });
    const r = await server(cfg, "POST", `/api/worker/jobs/${jobPath}/done`, offer, fetchImpl);
    if (r.status !== 200) {
      log(`job ${job.job_id}: the server refused offer ${offer.offer_id}: ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
      await server(cfg, "POST", `/api/worker/jobs/${jobPath}/fail`, { error: `the server refused the offer: ${String(r.data?.error ?? r.status).slice(0, 200)}` }, fetchImpl).catch(() => {});
      return "failed";
    }
    log(`job ${job.job_id}: offer ${offer.offer_id} in ${((now() - t0) / 1000).toFixed(1)} s`);
    return "done";
  } catch (e) {
    const reason = e instanceof JobError ? safeReason(e.message) : "the prover had an internal error";
    log(`job ${job.job_id}: failed: ${e.message}`);
    await server(cfg, "POST", `/api/worker/jobs/${jobPath}/fail`, { error: reason }, fetchImpl);
    return "failed";
  }
}

/** Polls forever, one job at a time. */
export async function loop(cfg, opts = {}) {
  const log = opts.log ?? console.log;
  let backoff = cfg.pollMs;
  for (;;) {
    let r;
    try {
      r = await pollOnce(cfg, opts);
      backoff = cfg.pollMs;
    } catch (e) {
      log(`poll: ${e.message}`);
      backoff = Math.min(backoff * 2, 60_000);
      r = "idle";
    }
    if (r === "idle") await new Promise((s) => setTimeout(s, backoff));
  }
}
