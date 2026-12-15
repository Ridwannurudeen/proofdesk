// Server configuration. Everything secret is read from a path named by an environment
// variable; nothing secret lives in the repository. The public server never reads the
// operator key; only the pool fill tool does (see operatorConfig).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_DIR = path.resolve(APP_DIR, "..");
export const DEFAULT_RESEARCHER_RPC = "http://127.0.0.1:18227";
export const COMPRESSED_PUBKEY = /^0[23][0-9a-f]{64}$/i;

function required(env, name) {
  const v = env[name];
  if (!v) throw new Error(`${name} is required (see docs/progress/lane-b.md)`);
  return v;
}

// Parse /ip4|ip6|dns|dns4|dns6/<host>/tcp/<port>/(ws|wss)/p2p/<id> into a URL origin. The
// host goes into the CSP header, so only host characters are allowed.
export function wsOriginOf(multiaddr) {
  const m = /^\/(?:ip4|ip6|dns|dns4|dns6)\/([A-Za-z0-9._:-]+)\/tcp\/(\d{1,5})\/(ws|wss)(?:\/|$)/.exec(multiaddr);
  if (!m) throw new Error(`PROOFDESK_HUB_WS must be a /ws or /wss multiaddr with a plain host, got: ${multiaddr}`);
  const host = m[1].includes(":") ? `[${m[1]}]` : m[1];
  return `${m[3]}://${host}:${m[2]}`;
}

export function loadConfig(env = process.env) {
  const hubWs = required(env, "PROOFDESK_HUB_WS");
  const cfg = {
    appDir: APP_DIR,
    repoDir: REPO_DIR,
    webDir: path.join(APP_DIR, "web"),
    nodeModules: path.join(APP_DIR, "node_modules"),
    challengesDir: env.PROOFDESK_CHALLENGES_DIR ?? path.join(REPO_DIR, "challenges"),
    offersDir: env.PROOFDESK_OFFERS_DIR ?? path.join(REPO_DIR, "offers"),
    wasmDir: env.PROOFDESK_WASM_DIR ?? path.join(REPO_DIR, "verify-wasm", "pkg"),
    host: env.PROOFDESK_HOST ?? "127.0.0.1",
    port: Number(env.PROOFDESK_PORT ?? 8790),
    hubRpc: env.PROOFDESK_HUB_RPC ?? "http://127.0.0.1:8237",
    hubWs,
    hubWsOrigin: wsOriginOf(hubWs),
    ckbRpc: env.PROOFDESK_CKB_RPC ?? "https://testnet.ckbapp.dev/",
    maintainerKeyFile: required(env, "PROOFDESK_MAINTAINER_KEY_FILE"),
    poolDir: required(env, "PROOFDESK_POOL_DIR"),
    handoffsPerIpPerHour: Number(env.PROOFDESK_HANDOFFS_PER_IP_HOUR ?? 3),
    // Set to 1 only behind a reverse proxy you run: the client address is then the last
    // X-Forwarded-For entry, which that proxy appends.
    trustProxy: env.PROOFDESK_TRUST_PROXY === "1",
    researcherPubkey: env.PROOFDESK_RESEARCHER_PUBKEY ?? "",
    researcherRpc: env.PROOFDESK_RESEARCHER_RPC ?? "",
    // Off by default. Point it at a recording written by a real full purchase only.
    recordedRunFile: env.PROOFDESK_RECORDED_RUN ?? "",
    // Version 2: visitor challenges (outside the repository), proving jobs, the worker.
    visitorDir: env.PROOFDESK_VISITOR_DIR ?? "",
    visitorMax: Number(env.PROOFDESK_VISITOR_MAX ?? 200),
    challengesPerIpPerHour: Number(env.PROOFDESK_CHALLENGES_PER_IP_HOUR ?? 10),
    jobsPerIpPerHour: Number(env.PROOFDESK_JOBS_PER_IP_HOUR ?? 5),
    jobsMaxWaiting: Number(env.PROOFDESK_JOBS_MAX_WAITING ?? 10),
    workerToken: env.PROOFDESK_WORKER_TOKEN ?? "",
    // Unpaid offers per challenge (more are not proved until one is paid), offers in total.
    offersPerChallenge: Number(env.PROOFDESK_OFFERS_PER_CHALLENGE ?? 3),
    offersMax: Number(env.PROOFDESK_OFFERS_MAX ?? 500),
    // Open visitor challenges one address may hold at a time.
    challengesPerIpOpen: Number(env.PROOFDESK_CHALLENGES_PER_IP_OPEN ?? 3),
    examplesDir: env.PROOFDESK_EXAMPLES_DIR ?? path.join(REPO_DIR, "prover", "inputs"),
  };
  if (!Number.isInteger(cfg.port) || cfg.port < 0 || cfg.port > 65535) throw new Error("bad PROOFDESK_PORT");
  if (cfg.workerToken && cfg.workerToken.length < 24) throw new Error("PROOFDESK_WORKER_TOKEN must be at least 24 characters");
  if (cfg.researcherRpc) {
    const url = new URL(cfg.researcherRpc);
    if (!["127.0.0.1", "[::1]"].includes(url.hostname) || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error("PROOFDESK_RESEARCHER_RPC must be a loopback HTTP(S) URL without credentials");
    }
  }
  if (!cfg.visitorDir) cfg.visitorDir = path.join(cfg.poolDir, "visitor-challenges");
  if (path.resolve(cfg.visitorDir).startsWith(path.resolve(REPO_DIR) + path.sep)) throw new Error("PROOFDESK_VISITOR_DIR must be outside the repository");
  if (!fs.existsSync(cfg.maintainerKeyFile)) throw new Error(`key file not found: ${cfg.maintainerKeyFile}`);
  fs.mkdirSync(path.join(cfg.poolDir, "ready"), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(cfg.poolDir, "handed"), { recursive: true, mode: 0o700 });
  return cfg;
}

// For the pool fill tool only.
export function operatorConfig(env = process.env) {
  const keyFile = required(env, "PROOFDESK_OPERATOR_KEY_FILE");
  if (!fs.existsSync(keyFile)) throw new Error(`key file not found: ${keyFile}`);
  return {
    keyFile,
    maxSponsorCkb: BigInt(env.PROOFDESK_MAX_SPONSOR_CKB ?? 450),
    totalCapCkb: BigInt(env.PROOFDESK_SPONSOR_TOTAL_CKB ?? 9000),
    perHour: Number(env.PROOFDESK_SPONSOR_PER_HOUR ?? 10),
    maxSlot: Number(env.PROOFDESK_MAX_SLOT ?? 20),
  };
}
