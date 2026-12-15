// Pool of pre-opened channels. Each entry is the exported browser-node state (IndexedDB
// dump plus keys) of a node that already has a funded channel to the hub.
// Handing one out moves the file from ready/ to handed/ with an atomic rename first, so an
// entry can be given to at most one visitor and two copies of one state never run.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ID_RE = /^[0-9a-f]{16}$/;

export class Pool {
  constructor(dir) {
    this.ready = path.join(dir, "ready");
    this.handed = path.join(dir, "handed");
  }

  count() {
    return fs.readdirSync(this.ready).filter((f) => f.endsWith(".json")).length;
  }

  // Used by the fill tool. `meta` is {channel_id, funding_tx_hash, created_at}.
  add(meta, dump) {
    const id = crypto.randomBytes(8).toString("hex");
    const tmp = path.join(this.ready, `${id}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify({ id, meta, dump }), { mode: 0o600 });
    fs.renameSync(tmp, path.join(this.ready, `${id}.json`));
    return id;
  }

  // Returns {id, meta, dump} or null when the pool is empty.
  claim(claimKey = null) {
    // The destination is also the recovery record. A lost HTTP response or server
    // restart cannot leave a gap between allocating the channel and saving the claim.
    // The single app process serializes keyed claims through this synchronous method.
    const receipt = claimKey ? path.join(this.handed, `claim-${claimKey}.json`) : null;
    if (receipt) {
      try {
        return JSON.parse(fs.readFileSync(receipt, "utf8"));
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
    const names = fs.readdirSync(this.ready).filter((f) => f.endsWith(".json")).sort();
    for (const name of names) {
      const id = name.slice(0, -5);
      if (!ID_RE.test(id)) continue;
      const from = path.join(this.ready, name);
      const to = receipt ?? path.join(this.handed, name);
      try {
        fs.renameSync(from, to); // atomic: only one claimer, in any process, wins the rename
      } catch (e) {
        if (e.code === "ENOENT") continue;
        throw e;
      }
      return JSON.parse(fs.readFileSync(to, "utf8"));
    }
    return null;
  }
}

// Sliding-window limit per client key, in memory. Clients whose window has passed are
// dropped, so the map cannot grow without bound.
export class RateLimit {
  constructor(max, windowMs) {
    this.max = max;
    this.windowMs = windowMs;
    this.hits = new Map();
    this.lastSweep = 0;
  }
  sweep(now) {
    for (const [k, times] of this.hits) if (times.every((t) => now - t >= this.windowMs)) this.hits.delete(k);
    this.lastSweep = now;
  }
  take(key, now = Date.now()) {
    if (now - this.lastSweep >= this.windowMs || this.hits.size > 10000) this.sweep(now);
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

// IPv4 as is; IPv6 grouped by its /64, since one host usually holds a whole /64.
function group(addr) {
  const a = String(addr ?? "?").trim();
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  if (v4) return v4[1];
  if (!a.includes(":")) return a;
  let head = a.split("%")[0].toLowerCase();
  // expand "::" to get the first four groups
  const [l, r = ""] = head.split("::");
  const left = l ? l.split(":") : [];
  const right = head.includes("::") ? (r ? r.split(":") : []) : [];
  const full = head.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  const first = full.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, ""));
  return `${first.join(":")}::/64`;
}

// The key a visitor is rate-limited by. X-Forwarded-For is believed only when the socket
// is the reverse proxy on this machine (loopback) and `trustProxy` is set; the client is then
// the last entry, the one that proxy appended.
export function clientKey(req, trustProxy) {
  const socket = req.socket?.remoteAddress ?? "?";
  if (trustProxy && LOOPBACK.has(socket)) {
    const hops = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length) return group(hops[hops.length - 1]);
  }
  return group(socket);
}
