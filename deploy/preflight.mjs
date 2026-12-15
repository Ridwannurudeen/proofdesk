import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wsOriginOf } from "../app/server/config.mjs";
import { Hub } from "../app/server/hub.mjs";

const env = process.env;
const repo = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const errors = [];
const problem = (name, reason) => errors.push(`${name}: ${reason}`);
const pubkey = /^0[23][0-9a-f]{64}$/i;
const loopback = ["127.0.0.1", "[::1]"];

function inRepo(dir) {
  const relative = path.relative(repo, dir);
  return !relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

function directory(name, dir, access = fs.constants.R_OK | fs.constants.X_OK) {
  if (!path.isAbsolute(dir)) return problem(name, "use an absolute path");
  try {
    const resolved = fs.realpathSync(dir);
    if (!fs.statSync(resolved).isDirectory()) return problem(name, "must be a directory");
    fs.accessSync(resolved, access);
    return resolved;
  } catch (e) {
    problem(name, `cannot access directory (${e.code})`);
  }
}

for (const name of ["PROOFDESK_HUB_WS", "PROOFDESK_MAINTAINER_KEY_FILE", "PROOFDESK_POOL_DIR"]) {
  if (!env[name]?.trim()) problem(name, "required");
}
if ((env.PROOFDESK_HOST ?? "127.0.0.1") !== "127.0.0.1") {
  problem("PROOFDESK_HOST", "use 127.0.0.1 with the supplied nginx upstream");
}
if (env.PROOFDESK_TRUST_PROXY !== "1") problem("PROOFDESK_TRUST_PROXY", "set to 1 behind the supplied nginx proxy");
if (env.PROOFDESK_WORKER_TOKEN != null && env.PROOFDESK_WORKER_TOKEN.length > 0 && env.PROOFDESK_WORKER_TOKEN.length < 24) {
  problem("PROOFDESK_WORKER_TOKEN", "must have at least 24 characters when enabled");
}
if (env.PROOFDESK_RESEARCHER_PUBKEY && !pubkey.test(env.PROOFDESK_RESEARCHER_PUBKEY)) {
  problem("PROOFDESK_RESEARCHER_PUBKEY", "expected a compressed public key without 0x");
}
for (const name of [
  "PROOFDESK_PORT", "PROOFDESK_HANDOFFS_PER_IP_HOUR", "PROOFDESK_VISITOR_MAX",
  "PROOFDESK_CHALLENGES_PER_IP_HOUR", "PROOFDESK_CHALLENGES_PER_IP_OPEN", "PROOFDESK_JOBS_PER_IP_HOUR",
  "PROOFDESK_JOBS_MAX_WAITING", "PROOFDESK_OFFERS_PER_CHALLENGE", "PROOFDESK_OFFERS_MAX",
]) {
  if (env[name] == null) continue;
  const value = Number(env[name]);
  const isPort = name === "PROOFDESK_PORT";
  if (!/^\d+$/.test(env[name]) || !Number.isSafeInteger(value) || (isPort && (value < 1 || value > 65535))) {
    problem(name, isPort ? "expected an integer from 1 to 65535" : "expected a non-negative safe integer");
  }
}

const multiaddr = env.PROOFDESK_HUB_WS;
if (multiaddr?.trim()) {
  try {
    const ws = new URL(wsOriginOf(multiaddr));
    if (ws.protocol !== "wss:" || ws.port === "0" || !/\/wss\/p2p\/[1-9A-HJ-NP-Za-km-z]+$/.test(multiaddr)) {
      throw new Error();
    }
  } catch {
    problem("PROOFDESK_HUB_WS", "expected a public /wss/p2p/ multiaddr with a valid host, port and base58 peer ID");
  }
}

let hubRpc;
for (const [name, fallback] of [
  ["PROOFDESK_HUB_RPC", "http://127.0.0.1:8237"],
  ["PROOFDESK_CKB_RPC", "https://testnet.ckbapp.dev/"],
]) {
  try {
    const url = new URL(env[name] ?? fallback);
    const hub = name === "PROOFDESK_HUB_RPC";
    if (url.username || url.password || (hub
      ? !["http:", "https:"].includes(url.protocol) || !loopback.includes(url.hostname)
      : url.protocol !== "https:")) throw new Error();
    if (hub) hubRpc = url.href;
  } catch {
    problem(name, name === "PROOFDESK_HUB_RPC"
      ? "expected a loopback HTTP(S) URL without credentials"
      : "expected a browser-accessible HTTPS testnet RPC URL without credentials");
  }
}

for (const name of ["PROOFDESK_MAINTAINER_KEY_FILE", "PROOFDESK_OPERATOR_KEY_FILE"]) {
  const file = env[name];
  if (!file?.trim()) continue;
  if (!path.isAbsolute(file)) {
    problem(name, "use an absolute path");
    continue;
  }
  try {
    const info = fs.statSync(file);
    if (!info.isFile()) {
      problem(name, "must be a regular file");
      continue;
    }
    if (process.platform !== "win32" && (info.mode & 0o007)) {
      problem(name, "key file allows access by other users; set mode 0600");
      continue;
    }
    const hex = fs.readFileSync(file, "utf8").trim();
    if (!/^[0-9a-f]{64}$/.test(hex)) {
      problem(name, "expected 64 lowercase hex characters");
      continue;
    }
    try {
      crypto.createECDH("secp256k1").setPrivateKey(Buffer.from(hex, "hex"));
    } catch {
      problem(name, "invalid secp256k1 key");
    }
  } catch (e) {
    problem(name, `cannot read key file (${e.code})`);
  }
}

const writable = fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK;
const readyExports = [];
const poolDir = env.PROOFDESK_POOL_DIR;
if (poolDir?.trim() && directory("PROOFDESK_POOL_DIR", poolDir, writable)) {
  const ready = directory("PROOFDESK_POOL_DIR/ready", path.join(poolDir, "ready"), writable);
  directory("PROOFDESK_POOL_DIR/handed", path.join(poolDir, "handed"), writable);
  if (ready) {
    for (const name of fs.readdirSync(ready).filter((n) => /^[0-9a-f]{16}\.json$/.test(n))) {
      const file = path.join(ready, name);
      try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || (process.platform !== "win32" && (stat.mode & 0o077))) {
          problem("PROOFDESK_POOL_DIR/ready", `${name} must be a private regular file (0600)`);
          continue;
        }
        const entry = JSON.parse(fs.readFileSync(file, "utf8"));
        if (entry?.id !== name.slice(0, -5) || !pubkey.test(entry.meta?.node_pubkey) ||
            typeof entry.dump?.keys !== "string" || !entry.dump.keys || !Array.isArray(entry.dump.dbs) || !entry.dump.dbs.length) {
          problem("PROOFDESK_POOL_DIR/ready", `${name} is not a usable exported browser-node entry`);
          continue;
        }
        readyExports.push({ name, peer: entry.meta.node_pubkey.toLowerCase() });
      } catch (e) {
        problem("PROOFDESK_POOL_DIR/ready", `cannot read ${name} (${e.code ?? "invalid JSON"})`);
      }
    }
    if (!readyExports.length) problem("PROOFDESK_POOL_DIR/ready", "no valid ready channel exports; fill the pool before starting");
  }
}

const visitor = env.PROOFDESK_VISITOR_DIR || (poolDir?.trim() && path.join(poolDir, "visitor-challenges"));
if (visitor) {
  const resolved = directory("PROOFDESK_VISITOR_DIR", visitor, writable);
  if (resolved && (inRepo(path.resolve(visitor)) || inRepo(resolved))) {
    problem("PROOFDESK_VISITOR_DIR", "must resolve outside the repository, including through symlinks");
  }
}

if (hubRpc) {
  const hub = new Hub(hubRpc);
  let method = "node_info";
  try {
    const info = await hub.nodeInfo();
    if (!pubkey.test(info?.pubkey)) {
      problem("PROOFDESK_HUB_RPC", "node_info returned no compressed Fiber public key");
    } else if (readyExports.length) {
      method = "list_channels";
      const result = await hub.call(method, [{}]);
      if (!Array.isArray(result?.channels)) {
        problem("PROOFDESK_HUB_RPC", "list_channels returned no channel list");
      } else {
        const readyPeers = new Set(result.channels.filter((channel) => channel.state?.state_name === "ChannelReady")
          .map((channel) => String(channel.pubkey).toLowerCase()));
        for (const { name, peer } of readyExports) {
          if (!readyPeers.has(peer)) problem("PROOFDESK_POOL_DIR/ready", `${name} has no matching ChannelReady peer on this hub`);
        }
      }
    }
  } catch (e) {
    const detail = e.message.startsWith(`${method}:`) ? "JSON-RPC error" : (e.cause?.code ?? e.name);
    problem("PROOFDESK_HUB_RPC", `${method} failed (${detail}); check the local listener and its log`);
  }
}

if (errors.length) {
  for (const error of errors) console.error(error);
  process.exitCode = 1;
} else {
  console.log(`Preflight passed. Hub RPC answered and confirmed ${readyExports.length} ready channel export(s).`);
}
