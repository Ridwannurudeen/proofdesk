// Proofdesk app server: the page, challenge and offer files and the channel pool hand-off.
// The operator's funding signature exists only when the pool fill tool passes `admin`
// (an Operator and a one-run token) and listens on loopback; the public server started
// from this file never loads the operator key.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { COMPRESSED_PUBKEY, loadConfig } from "./config.mjs";
import { Hub } from "./hub.mjs";
import { Pool, RateLimit, clientKey } from "./pool.mjs";
import { Catalog, validId } from "./offers.mjs";
import { VisitorStore, PROGRAMS, VISITOR_ID, programOf, validateVisitorChallenge, verifySignature, fulfilmentStatement } from "./visitor.mjs";
import { JobQueue, JOB_ID, validateInput } from "./jobs.mjs";
import { RouteHealth } from "./health.mjs";
import { PayeeStatus, HubChannelStatus, HubChannelList, CHANNEL_ID, heldOffers, quarantineTainted } from "./routes.mjs";
import { loadRecording } from "./recording.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
const CACHEABLE_TYPES = new Set([".js", ".mjs", ".css", ".wasm", ".svg", ".woff2"]);
const MAX_BODY = 2 * 1024 * 1024;
const compress = promisify(gzip);
const brotli = promisify(brotliCompress);
// Quality 9 with a 16 MiB window: within 11% of quality 11 on the Fiber module, in a tenth of the time.
const compressBrotli = (bytes) => brotli(bytes, { params: {
  [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
} });

// Waits for `p`, at most `ms`; never rejects.
export function withinBootBudget(p, ms = 10000) {
  let timer;
  return Promise.race([p.catch(() => {}), new Promise((resolve) => { timer = setTimeout(resolve, ms); })]).finally(() => clearTimeout(timer));
}

export async function createApp(cfg, { admin = null } = {}) {
  const hub = new Hub(cfg.hubRpc);
  const hubInfo = await hub.nodeInfo();
  const receiver = cfg.researcherRpc && COMPRESSED_PUBKEY.test(cfg.researcherPubkey)
    ? new Hub(cfg.researcherRpc, { timeoutMs: 2000, redirect: "error" }) : null;
  let receiverCheck;
  async function researcherOnline() {
    if (!receiver) return null;
    receiverCheck ??= receiver.nodeInfo()
      .then((info) => typeof info?.pubkey === "string" && info.pubkey.toLowerCase() === cfg.researcherPubkey.toLowerCase(), () => false)
      .finally(() => { receiverCheck = undefined; });
    return receiverCheck;
  }
  const pool = new Pool(cfg.poolDir);
  const maintainerKey = fs.readFileSync(cfg.maintainerKeyFile, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(maintainerKey)) throw new Error("maintainer key file must hold 64 hex characters");
  const ecdh = crypto.createECDH("secp256k1");
  ecdh.setPrivateKey(Buffer.from(maintainerKey, "hex"));
  const maintainerPubkey = ecdh.getPublicKey("hex", "compressed");
  const visitors = new VisitorStore({ dir: cfg.visitorDir, maxTotal: cfg.visitorMax });
  const catalog = new Catalog({
    challengesDir: cfg.challengesDir,
    offersDir: cfg.offersDir,
    consumedFile: path.join(cfg.poolDir, "consumed.json"),
    hub,
    maintainerPubkey,
    visitors,
    receiver,
    researcherPubkey: cfg.researcherPubkey,
  });
  const jobs = new JobQueue({ file: path.join(cfg.poolDir, "jobs.json"), maxWaiting: cfg.jobsMaxWaiting });
  const challengeLimiter = new RateLimit(cfg.challengesPerIpPerHour, 60 * 60 * 1000);
  const jobLimiter = new RateLimit(cfg.jobsPerIpPerHour, 60 * 60 * 1000);
  const fulfilLimiter = new RateLimit(30, 60 * 60 * 1000);
  const sweep = () => {
    for (const id of visitors.sweep()) catalog.dropChallenge(id);
    jobs.sweep();
  };
  const sweeper = setInterval(sweep, 60000);
  sweeper.unref();
  // Programs: the stock challenges this server serves, by program id.
  const programs = () => Object.fromEntries(PROGRAMS.map((p) => [p, catalog.challenge(p)]).filter(([, c]) => c));
  // The rule checker for proving jobs: verify-wasm/pkg, the same module the browser and the
  // prover worker run. Loaded once; null when the package is missing (jobs are then refused).
  let ruleMod;
  const ruleWasm = async () => {
    if (ruleMod !== undefined) return ruleMod;
    try {
      const js = path.join(cfg.wasmDir, "proofdesk_verify_wasm.js");
      const m = await import(pathToFileURL(js).href);
      m.initSync({ module: fs.readFileSync(path.join(cfg.wasmDir, "proofdesk_verify_wasm_bg.wasm")) });
      ruleMod = typeof m.replay === "function" && typeof m.encode_input === "function" ? m : null;
    } catch {
      ruleMod = null;
    }
    return ruleMod;
  };
  const limiter = new RateLimit(cfg.handoffsPerIpPerHour, 60 * 60 * 1000);
  const invoiceStatusLimiter = new RateLimit(60, 60 * 1000);
  const payeeStatus = new PayeeStatus({
    receiver,
    researcherPubkey: cfg.researcherPubkey,
    ttlMs: 2000,
    isSettled: (offerId) => catalog.isConsumed(offerId),
    lookup: async (offerId) => {
      const offer = catalog.readOffer(offerId);
      if (!offer) return null;
      try {
        const { hash, payee } = await catalog.invoiceInfo(offerId, offer.invoice);
        return { hash, payee: payee ?? offer.meta?.payee ?? null };
      } catch {
        return { hash: null, payee: null };
      }
    },
  });
  const hubStatusLimiter = new RateLimit(60, 60 * 1000);
  // The hub's channel list, shared by the hold (reused for 5 s) and the sweep (read fresh).
  const channelList = new HubChannelList({ hub: new Hub(cfg.hubRpc, { timeoutMs: 2000 }) });
  // At most one fresh hub read a second for requests that ask for one (the Pay press); past that
  // they get the shared list, so a flood of fresh requests cannot hammer the hub.
  const freshListLimiter = new RateLimit(1, 1000);
  // Unpaid offers among `ids` held off sale while a payment to their hash is in flight on the hub.
  const heldIn = async (ids, fresh = false) => heldOffers({ catalog, ids, list: await channelList.read({ fresh: fresh && freshListLimiter.take("hub") }) });
  // Withdraws offers whose payment hash a channel the hub closed (or is closing) still holds: at
  // boot, every 5 minutes, and with each channel list a hub-status request reads. One run at a
  // time; a list that arrives during a run is not swept (the next one is).
  let quarantining = null;
  const quarantine = (answer) => (quarantining ??= (async () => quarantineTainted({ catalog, answer: answer ?? await channelList.read({ fresh: true }) }))()
    .finally(() => { quarantining = null; }));
  const hubChannelStatus = new HubChannelStatus({ hub: new Hub(cfg.hubRpc, { timeoutMs: 2000 }), ttlMs: 2000, onAnswer: (r) => {
    channelList.seen(r);
    quarantine(r);
  } });
  // After each boot or timed sweep, cancels on the payee node the invoices of withdrawn offers not
  // yet cancelled (all at boot, then those whose cancel failed). Never awaited by serving.
  const booted = quarantine();
  booted.then(() => catalog.cancelRetired());
  const quarantineTimer = setInterval(() => quarantine().then(() => catalog.cancelRetired()), 5 * 60 * 1000);
  quarantineTimer.unref();
  const routeHealth = new RouteHealth({
    hub,
    statusFile: path.join(cfg.poolDir, "health.json"),
    // payee from the hub's own parse of the offer's invoice, price from the served challenge
    lookup: async (offerId) => {
      const offer = catalog.readOffer(offerId);
      if (!offer || !catalog.isOpen(offerId)) return null;
      const challenge = catalog.challenge(offer.meta.challenge_id);
      if (!challenge) return null;
      const { payee } = await catalog.invoiceInfo(offerId, offer.invoice);
      return payee ? { payee, amount: BigInt(String(challenge.price_shannons)) } : null;
    },
  });
  // The recorded run is off unless PROOFDESK_RECORDED_RUN names a recording made by a real
  // full purchase (test/e2e part 2); a file that fails validation keeps it off.
  let recording = null;
  if (cfg.recordedRunFile) {
    try {
      recording = await loadRecording(cfg.recordedRunFile, {
        maintainerPubkey,
        isConsumed: (id) => catalog.isConsumed(id),
        parseInvoice: (invoice) => hub.call("parse_invoice", [{ invoice }]),
      });
    } catch (e) {
      console.error(`recorded run disabled: ${e.message}`);
    }
  }
  const hubFeePpm = Number(BigInt(hubInfo.tlc_fee_proportional_millionths ?? "0x0"));

  const csp = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    `connect-src 'self' ${new URL(cfg.ckbRpc).origin} ${cfg.hubWsOrigin}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
  ].join("; ");
  const baseHeaders = {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": csp,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  };

  const send = (res, status, type, body, extra = {}) => {
    res.writeHead(status, { ...baseHeaders, "Content-Type": type, ...extra });
    res.end(body);
  };
  const json = (res, status, obj) => send(res, status, TYPES[".json"], JSON.stringify(obj));

  async function readJson(req, limit = MAX_BODY) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > limit) throw Object.assign(new Error("body too large"), { status: 413 });
      chunks.push(c);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw Object.assign(new Error("body must be JSON"), { status: 400 });
    }
  }

  // Serve a file from `root`, refusing anything that resolves outside it.
  function serveFile(res, root, rel) {
    const file = path.resolve(root, `.${path.sep}${rel}`);
    if (file !== root && !file.startsWith(root + path.sep)) return send(res, 404, "text/plain", "not found");
    let st;
    try {
      st = fs.statSync(file);
    } catch {
      return send(res, 404, "text/plain", "not found");
    }
    if (!st.isFile()) return send(res, 404, "text/plain", "not found");
    const ext = path.extname(file);
    const cache = CACHEABLE_TYPES.has(ext) ? { "Cache-Control": "public, max-age=300" } : {};
    send(res, 200, TYPES[ext] ?? "application/octet-stream", fs.readFileSync(file), cache);
  }

  function wasmEntry() {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(cfg.wasmDir, "package.json"), "utf8"));
      const entry = pkg.module ?? pkg.main;
      return entry && fs.existsSync(path.join(cfg.wasmDir, entry)) ? `/wasm/${entry}` : null;
    } catch {
      return null;
    }
  }

  const isAdmin = (req) => {
    if (!admin) return false;
    const given = Buffer.from((req.headers.authorization ?? "").replace(/^Bearer /, ""));
    const want = Buffer.from(admin.token);
    return given.length === want.length && crypto.timingSafeEqual(given, want);
  };

  // The prover worker's bearer token (PROOFDESK_WORKER_TOKEN), compared in constant time. The
  // "Bearer " prefix is required.
  const isWorker = (req) => {
    if (!cfg.workerToken) return false;
    const h = String(req.headers.authorization ?? "");
    if (!h.startsWith("Bearer ")) return false;
    const given = crypto.createHash("sha256").update(h.slice(7)).digest();
    const want = crypto.createHash("sha256").update(cfg.workerToken).digest();
    return crypto.timingSafeEqual(given, want);
  };

  // A finished proof from the worker: every field checked before the offer folder is written.
  // The invoice is parsed by the hub itself: it must pay the payee named in meta, in CKB, the
  // challenge's price, with sha256. The buyer's own checks still run on top of this.
  async function acceptOffer(job, body) {
    const no = (msg) => Object.assign(new Error(msg), { status: 400 });
    if (!body || typeof body !== "object" || Object.keys(body).sort().join(",") !== "invoice,meta,offer_id,receipt_b64") throw no("body is {offer_id, receipt_b64, invoice, meta}");
    const cid = job.challenge_id;
    if (typeof body.offer_id !== "string" || body.offer_id !== `${cid}-${body.offer_id.slice(cid.length + 1)}` || !/^[0-9a-f]{16}$/.test(body.offer_id.slice(cid.length + 1)) || !validId(body.offer_id)) throw no(`offer_id must be ${cid}-<16 hex>`);
    const meta = body.meta;
    if (!meta || typeof meta !== "object" || Object.keys(meta).sort().join(",") !== "challenge_id,payee") throw no("meta is {challenge_id, payee}");
    if (meta.challenge_id !== cid) throw no("meta.challenge_id is not the job's challenge");
    if (typeof meta.payee !== "string" || !/^0[23][0-9a-f]{64}$/.test(meta.payee)) throw no("meta.payee must be a compressed public key");
    if (typeof body.receipt_b64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.receipt_b64)) throw no("receipt_b64 must be base64");
    const receipt = Buffer.from(body.receipt_b64, "base64");
    if (receipt.length === 0 || receipt.length > 1536 * 1024 || receipt.toString("base64") !== body.receipt_b64) throw no("receipt_b64 must be canonical base64 of 1 byte to 1.5 MiB");
    // Fiber invoices are lowercase bech32: "fibt" then the amount digits and the data
    // (e.g. fibt1000000001p… for 1 CKB, fibt2000000001p… for 2 CKB).
    if (typeof body.invoice !== "string" || !/^fibt[0-9a-z]{20,4000}$/.test(body.invoice)) throw no("invoice must be a Fiber testnet invoice");
    const challenge = catalog.challenge(cid);
    if (!challenge) throw no("the challenge expired or was removed");
    let inv;
    try {
      inv = (await hub.call("parse_invoice", [{ invoice: body.invoice }])).invoice;
    } catch (e) {
      if (/^parse_invoice:/.test(e.message)) throw no(`the hub cannot parse the invoice: ${e.message.slice(0, 200)}`);
      throw Object.assign(new Error("the hub is unreachable; try again"), { status: 503 });
    }
    const attrs = inv.data?.attrs ?? [];
    const attr = (k) => attrs.find((a) => k in a)?.[k];
    if (inv.currency !== "Fibt") throw no("the invoice is not for testnet");
    if (inv.amount == null || BigInt(inv.amount) !== BigInt(String(challenge.price_shannons))) throw no("the invoice amount is not the challenge's price");
    if (attr("hash_algorithm") !== "sha256") throw no("the invoice must use sha256");
    if (attr("udt_script") != null) throw no("the invoice must be in CKB");
    if (String(attr("payee_public_key") ?? "").replace(/^0x/, "").toLowerCase() !== meta.payee) throw no("the invoice pays someone other than meta.payee");
    // From here to the write there is no await: the job is checked to be still proving (it may
    // have timed out while the hub parsed), the caps are checked, the folder is written and the
    // job marked done, in one step.
    jobs.taken(job.job_id);
    if (catalog.offerCount() >= cfg.offersMax) throw Object.assign(new Error("this server holds as many offers as it can"), { status: 507 });
    const open = catalog.offerIds(cid).filter((o) => catalog.isOpen(o)).length;
    if (open >= cfg.offersPerChallenge) throw Object.assign(new Error(`this challenge already has ${open} unpaid offer(s)`), { status: 409 });
    catalog.writeOffer(body.offer_id, { receipt, invoice: body.invoice, meta: { challenge_id: cid, payee: meta.payee } });
    jobs.done(job.job_id, body.offer_id);
    return body.offer_id;
  }

  // The hand-off gives away a funded channel, so only this page may ask: a same-origin
  // fetch with a JSON body. A cross-site form or no-cors POST cannot set that content type,
  // and carries a foreign Origin. Scheme and host must both match: plain http when serving
  // directly, or what the trusted local proxy reports (X-Forwarded-Proto, default https).
  const sameOriginJson = (req) => {
    const origin = req.headers.origin;
    if (!origin || !req.headers.host) return false;
    let o;
    try {
      o = new URL(origin);
    } catch {
      return false;
    }
    const proxied = cfg.trustProxy && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
    const scheme = proxied ? `${String(req.headers["x-forwarded-proto"] ?? "https").split(",")[0].trim()}:` : "http:";
    const host = proxied && req.headers["x-forwarded-host"] ? String(req.headers["x-forwarded-host"]).split(",")[0].trim() : req.headers.host;
    if (o.protocol !== scheme || o.host !== host) return false;
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin") return false;
    return /^application\/json\b/i.test(req.headers["content-type"] ?? "");
  };

  const compressed = new Map();
  const compressedBody = (encoding, file) => {
    const key = `${encoding} ${file}`;
    if (!compressed.has(key)) {
      compressed.set(key, (encoding === "br" ? compressBrotli : compress)(fs.readFileSync(file)).catch((error) => {
        compressed.delete(key);
        throw error;
      }));
    }
    return compressed.get(key);
  };
  // Compresses the large modules one at a time in the background, so the first visitors after a
  // restart do not wait for brotli on the Fiber module; a request meanwhile shares the same promise.
  async function warmCompressed() {
    for (const file of [
      path.join(cfg.appDir, "vendor", "ccc.js"),
      path.join(path.resolve(cfg.wasmDir), "proofdesk_verify_wasm_bg.wasm"),
      path.join(cfg.nodeModules, "@nervosnetwork", "fiber-js", "dist", "index.js"),
    ]) {
      if (!fs.existsSync(file)) continue;
      for (const encoding of ["gzip", "br"]) {
        await compressedBody(encoding, file).catch((error) => console.error(`compressing ${file}: ${error.message}`));
      }
    }
  }
  // The large modules the offer checks wait for, compressed once with the best encoding the browser accepts.
  async function sendCompressed(req, res, file, type, fallback) {
    res.setHeader("Vary", "Accept-Encoding");
    const accepted = new Map((req.headers["accept-encoding"] ?? "").toLowerCase().split(",").map((value) => {
      const [name, ...params] = value.trim().split(";");
      const q = params.map((param) => /^\s*q\s*=\s*([0-9.]+)\s*$/.exec(param)).find(Boolean);
      return [name.trim(), q ? Number(q[1]) : 1];
    }));
    const encoding = ["br", "gzip"].find((name) => accepted.get(name) > 0);
    if (!encoding || !fs.existsSync(file)) return fallback();
    const body = await compressedBody(encoding, file);
    return send(res, 200, type, body, {
      "Cache-Control": "public, max-age=300", "Content-Encoding": encoding, "Content-Length": body.length,
    });
  }
  async function route(req, res) {
    const url = new URL(req.url, "http://localhost");
    const p = url.pathname;
    const get = req.method === "GET";
    const post = req.method === "POST";

    if (get && p === "/api/config") {
      return json(res, 200, {
        hubPubkey: hubInfo.pubkey,
        hubWs: cfg.hubWs,
        ckbRpc: cfg.ckbRpc,
        researcherPubkey: cfg.researcherPubkey || null,
        researcherOnline: await researcherOnline(),
        hubFeePpm,
        recordedRun: recording != null,
        wasmEntry: wasmEntry(),
        poolAvailable: pool.count(),
        network: "testnet",
      });
    }
    // The demo maintainer key is disposable and public by design (stated as a mock).
    if (get && p === "/api/demo-maintainer-key") return json(res, 200, { privkey: maintainerKey, pubkey: maintainerPubkey });

    if (get && p === "/api/health") {
      const out = { last_check: routeHealth.lastCheck() };
      if (url.searchParams.has("payee") || url.searchParams.has("amount")) return json(res, 400, { error: "ask about an offer: /api/health?offer=<id>" });
      const offerId = url.searchParams.get("offer");
      if (offerId != null) {
        if (!validId(offerId)) return json(res, 400, { error: "bad offer id" });
        if (await researcherOnline() === false) {
          const offer = catalog.readOffer(offerId);
          if (!offer || !catalog.isOpen(offerId) || !catalog.challenge(offer.meta.challenge_id)) {
            return json(res, 404, { error: "unknown offer" });
          }
          Object.assign(out, { can_carry: false, reason: "unreachable" });
        } else {
          Object.assign(out, await routeHealth.canCarry(offerId));
        }
      }
      return json(res, 200, out);
    }
    if (get && p === "/api/recorded-run") {
      return recording ? json(res, 200, recording) : json(res, 404, { error: "no recorded run on this server" });
    }

    // ---------- Version 2: programs, visitor challenges, proving jobs ----------
    if (get && p === "/api/programs") {
      const out = Object.entries(programs()).map(([program, c]) => {
        let example = null;
        try {
          example = validateInput(program, JSON.parse(fs.readFileSync(path.join(cfg.examplesDir, `${program}.bad.json`), "utf8")));
        } catch {
          example = null;
        }
        return { program, title: c.title, repo: c.repo, rule: c.rule, old_rev: c.old_rev, image_id: c.image_id, example };
      });
      return json(res, 200, out);
    }
    if (post && p === "/api/challenges") {
      if (!sameOriginJson(req)) return json(res, 403, { error: "publishing is only for this page" });
      if (!challengeLimiter.take(clientKey(req, cfg.trustProxy))) return json(res, 429, { error: "too many challenges from this address; try again in an hour" });
      const body = await readJson(req, 16384);
      if (!body || typeof body !== "object" || Object.keys(body).sort().join(",") !== "challenge_b64,signature") return json(res, 400, { error: "body is {challenge_b64, signature}" });
      if (typeof body.challenge_b64 !== "string" || !/^[A-Za-z0-9+/]{4,8000}={0,2}$/.test(body.challenge_b64)) return json(res, 400, { error: "challenge_b64 must be base64" });
      const bytes = Buffer.from(body.challenge_b64, "base64");
      if (bytes.toString("base64") !== body.challenge_b64) return json(res, 400, { error: "challenge_b64 must be canonical base64" });
      const c = validateVisitorChallenge(bytes, typeof body.signature === "string" ? body.signature : "", { programs: programs(), demoPubkey: maintainerPubkey });
      const client = crypto.createHash("sha256").update(`challenge-client:${clientKey(req, cfg.trustProxy)}`).digest("hex").slice(0, 32);
      visitors.add(c.id, bytes, body.signature, { client, maxOpenPerClient: cfg.challengesPerIpOpen, onGone: (id) => catalog.dropChallenge(id) });
      return json(res, 201, { id: c.id });
    }
    let m = /^\/api\/challenges\/([^/]+)$/.exec(p);
    if (get && m) {
      const s = validId(m[1]) ? catalog.summary(m[1]) : null;
      return s ? json(res, 200, s) : json(res, 404, { error: "unknown or expired challenge" });
    }
    m = /^\/api\/challenges\/([^/]+)\/fulfilled$/.exec(p);
    if (post && m) {
      if (!sameOriginJson(req)) return json(res, 403, { error: "only for this page" });
      if (!fulfilLimiter.take(clientKey(req, cfg.trustProxy))) return json(res, 429, { error: "too many requests; try again later" });
      const id = m[1];
      if (!VISITOR_ID.test(id) || !catalog.isVisitor(id)) return json(res, 404, { error: "only a visitor challenge can be marked fulfilled" });
      const c = catalog.challenge(id);
      if (!c) return json(res, 404, { error: "unknown or expired challenge" });
      const body = await readJson(req, 4096);
      if (!body || typeof body !== "object" || Object.keys(body).sort().join(",") !== "offer_id,signature") return json(res, 400, { error: "body is {offer_id, signature}" });
      const offer = validId(body.offer_id) ? catalog.readOffer(body.offer_id) : null;
      if (!offer || offer.meta.challenge_id !== id) return json(res, 404, { error: "unknown offer for this challenge" });
      if (!catalog.isConsumed(body.offer_id)) return json(res, 409, { error: "this offer has not been paid" });
      if (typeof body.signature !== "string" || !verifySignature(fulfilmentStatement(id, body.offer_id), body.signature, c.maintainer_pubkey)) return json(res, 400, { error: "the signature does not verify with the challenge's maintainer key" });
      visitors.setFulfilment(id, body.offer_id, body.signature);
      return json(res, 200, { fulfilled: true });
    }
    if (post && p === "/api/jobs") {
      if (!sameOriginJson(req)) return json(res, 403, { error: "proving jobs are only for this page" });
      const body = await readJson(req, 8192);
      if (!body || typeof body !== "object" || Object.keys(body).sort().join(",") !== "challenge_id,input") return json(res, 400, { error: "body is {challenge_id, input}" });
      const cid = body.challenge_id;
      const summary = validId(cid) ? catalog.summary(cid) : null;
      if (!summary || !PROGRAMS.includes(programOf(cid))) return json(res, 404, { error: "unknown or expired challenge" });
      if (catalog.isVisitor(cid) && summary.fulfilled) return json(res, 409, { error: "this challenge is already fulfilled: its maintainer has paid for a report" });
      if (summary.offers_open >= cfg.offersPerChallenge) return json(res, 409, { error: `this challenge already has ${summary.offers_open} sealed offer(s) waiting to be bought; no more are made until one is paid` });
      const clean = validateInput(programOf(cid), body.input); // 400 with the reason
      // The rule, checked here with the same WASM the browser and the prover worker run: an
      // input that does not break it on the old revision is never queued.
      const rules = await ruleWasm();
      if (!rules) return json(res, 503, { error: "this server cannot check inputs (verify-wasm/pkg is not installed), so it takes no proving jobs" });
      let verdict;
      try {
        verdict = JSON.parse(rules.replay(cid, rules.encode_input(programOf(cid), JSON.stringify(clean)), "old")).verdict;
      } catch (e) {
        return json(res, 400, { error: `the input cannot be encoded: ${String(e?.message ?? e).slice(0, 200)}` });
      }
      if (verdict !== "fails") return json(res, 400, { error: "this input does not break the rule on the old revision, so there is nothing to prove" });
      // Capacity first, then the hourly quota: a refusal for a full queue costs no quota.
      const client = crypto.createHash("sha256").update(`job-client:${clientKey(req, cfg.trustProxy)}`).digest("hex").slice(0, 32);
      jobs.precheck(cid, client);
      if (!jobLimiter.take(clientKey(req, cfg.trustProxy))) return json(res, 429, { error: `at most ${cfg.jobsPerIpPerHour} proving jobs per address per hour` });
      return json(res, 201, { job_id: jobs.add(cid, body.input, client) });
    }
    m = /^\/api\/jobs\/([^/]+)$/.exec(p);
    if (get && m) {
      const v = JOB_ID.test(m[1]) ? jobs.view(m[1]) : null;
      if (!v) return json(res, 404, { error: "unknown job" });
      return json(res, 200, { ...v, offer_paid: v.offer_id ? catalog.isConsumed(v.offer_id) : false, prover_online: jobs.proverOnline() });
    }
    if (get && p === "/api/prover") {
      return json(res, 200, { configured: Boolean(cfg.workerToken), online: Boolean(cfg.workerToken) && jobs.proverOnline(), waiting: jobs.waiting().length, max_waiting: cfg.jobsMaxWaiting });
    }

    // Worker routes: only when PROOFDESK_WORKER_TOKEN is set, bearer token in constant time.
    if (p.startsWith("/api/worker/")) {
      if (!isWorker(req)) return json(res, 404, { error: "not found" });
      if (get && p === "/api/worker/next") {
        for (;;) {
          const j = jobs.next();
          if (!j) {
            res.writeHead(204, baseHeaders);
            return res.end();
          }
          const bytes = catalog.challengeBytes(j.challenge_id);
          const sig = catalog.signatureHex(j.challenge_id);
          if (!bytes || !sig) {
            jobs.fail(j.job_id, "the challenge expired or was removed before the prover took the job");
            continue;
          }
          return json(res, 200, { job_id: j.job_id, challenge_id: j.challenge_id, challenge_b64: bytes.toString("base64"), signature: sig, input: j.input });
        }
      }
      m = /^\/api\/worker\/jobs\/([0-9a-f]{32})\/(done|fail)$/.exec(p);
      if (post && m) {
        const job = jobs.taken(m[1]);
        if (m[2] === "fail") {
          const body = await readJson(req, 8192);
          if (typeof body?.error !== "string" || body.error.length === 0) return json(res, 400, { error: "body is {error: string}" });
          jobs.fail(job.job_id, body.error);
          return json(res, 200, { ok: true });
        }
        const body = await readJson(req, MAX_BODY);
        const offerId = await acceptOffer(job, body);
        return json(res, 200, { offer_id: offerId });
      }
      return json(res, 404, { error: "not found" });
    }

    if (get && p === "/api/challenges") {
      return json(res, 200, catalog.challengeIds().map((id) => catalog.summary(id)));
    }
    m = /^\/api\/challenges\/([^/]+)\/file$/.exec(p);
    if (get && m) {
      const bytes = catalog.challengeBytes(m[1]);
      return bytes ? send(res, 200, TYPES[".json"], bytes) : json(res, 404, { error: "unknown challenge" });
    }
    m = /^\/api\/challenges\/([^/]+)\/signature$/.exec(p);
    if (get && m) {
      const sig = validId(m[1]) ? catalog.signatureHex(m[1]) : null;
      return sig ? send(res, 200, "text/plain; charset=utf-8", sig + "\n") : json(res, 404, { error: "no signature for this challenge" });
    }    if (get && p === "/api/offers/next") {
      const id = url.searchParams.get("challenge");
      if (!validId(id) || !catalog.challengeBytes(id)) return json(res, 404, { error: "unknown challenge" });
      const exclude = (url.searchParams.get("exclude") ?? "").split(",").filter(validId).slice(0, 100);
      const held = await heldIn(catalog.offerIds(id).filter((o) => catalog.isOpen(o)));
      const next = catalog.next(id, [...exclude, ...held]);
      if (!next && held.size > 0) return json(res, 404, { error: "a payment to an offer for this challenge is in progress through the Proofdesk hub, so no offer is on sale right now. Try again in a few minutes.", held: true });
      return next ? json(res, 200, next) : json(res, 404, { error: "no unpaid offer for this challenge" });
    }
    m = /^\/api\/offers\/([^/]+)\/(receipt\.bin|meta\.json)$/.exec(p);
    if (get && m) {
      // The published files byte for byte, for `make verify OFFER=offers/<id>` in a clone.
      const file = catalog.offerFile(m[1], m[2]);
      if (!file) return json(res, 404, { error: "unknown offer" });
      return send(res, 200, m[2] === "meta.json" ? TYPES[".json"] : "application/octet-stream", file, { "Content-Disposition": `attachment; filename="${m[2]}"` });
    }
    m = /^\/api\/offers\/([^/]+)$/.exec(p);
    if (get && m) {
      const offer = catalog.readOffer(m[1]);
      if (offer && catalog.isRetired(m[1]) && !catalog.isConsumed(m[1])) return json(res, 410, { error: "this offer has been withdrawn: a payment to it is held on a payment channel the Proofdesk hub closed, so it must not be paid again. Open the challenge for a fresh offer." });
      if (offer && catalog.isOpen(m[1]) && (await heldIn([m[1]], url.searchParams.get("fresh") === "1")).has(m[1])) return json(res, 410, { error: "a payment to this offer is in flight through the Proofdesk hub, so it is not on sale right now. Open the challenge for a fresh offer." });
      return offer ? json(res, 200, offer) : json(res, 404, { error: "unknown offer" });
    }
    m = /^\/api\/offers\/([^/]+)\/settled$/.exec(p);
    if (post && m) {
      const body = await readJson(req);
      const r = await catalog.settle(m[1], String(body.preimage ?? "").toLowerCase());
      return json(res, r.status, r.status === 200 ? { fix: r.fix } : { error: r.error });
    }
    m = /^\/api\/offers\/([^/]+)\/invoice-status$/.exec(p);
    if (get && m) {
      if (!invoiceStatusLimiter.take(clientKey(req, cfg.trustProxy))) return json(res, 429, { error: "too many invoice status requests; try again later" });
      const offerId = m[1];
      if (!validId(offerId)) return json(res, 400, { error: "bad offer id" });
      if (catalog.isConsumed(offerId)) return json(res, 200, { status: "paid", checked_at: new Date().toISOString() });
      const offer = catalog.readOffer(offerId);
      if (!offer) return json(res, 404, { error: "unknown offer" });
      if (await researcherOnline() === false) return json(res, 200, { status: "unknown", checked_at: new Date().toISOString() });
      const fresh = url.searchParams.get("fresh") === "1";
      // `withdrawn` and `held`: the offer is off sale for good, or while a payment to its hash is
      // in flight on the hub; the page never sends that payment again in either case.
      const withdrawn = catalog.isRetired(offerId);
      const held = !withdrawn && (await heldIn([offerId], fresh)).has(offerId);
      return json(res, 200, { ...(await payeeStatus.check(offerId, { fresh })), withdrawn, held });
    }
    // Whether the hub sees anything in flight on one buyer channel, or has closed it holding only
    // this offer's stuck payment (or nothing), for an offer whose payment looks stuck in the
    // browser. "idle" or "closed" only on the hub's clear answer, "busy" or "unknown" otherwise.
    // When the hub's list shows this offer's payment hash on a channel that is not ready, the
    // offer is retired at once (that hash must never be paid again); `withdrawn` says whether it is.
    m = /^\/api\/offers\/([^/]+)\/hub-status$/.exec(p);
    if (get && m) {
      if (!hubStatusLimiter.take(clientKey(req, cfg.trustProxy))) return json(res, 429, { error: "too many hub status requests; try again later" });
      const offerId = m[1];
      const channelId = url.searchParams.get("channel");
      if (!validId(offerId)) return json(res, 400, { error: "bad offer id" });
      if (typeof channelId !== "string" || !CHANNEL_ID.test(channelId)) return json(res, 400, { error: "channel must be 0x and 64 lowercase hex characters" });
      const offer = catalog.readOffer(offerId);
      if (!offer) return json(res, 404, { error: "unknown offer" });
      if (catalog.isConsumed(offerId)) return json(res, 200, { status: "unknown", checked_at: new Date().toISOString() });
      const fresh = url.searchParams.get("fresh") === "1";
      let hash = null;
      try {
        hash = await catalog.hashOf(offerId, offer.invoice);
      } catch {
        hash = null;
      }
      const { held, ...answer } = await hubChannelStatus.check(channelId, { fresh, hash });
      if (held && !catalog.isConsumed(offerId)) catalog.retire(offerId, "hub_closed_channel");
      return json(res, 200, { ...answer, withdrawn: catalog.isRetired(offerId) });
    }

    if (post && p === "/api/handoff") {
      if (!sameOriginJson(req)) return json(res, 403, { error: "the hand-off is only for this page" });
      if (!limiter.take(clientKey(req, cfg.trustProxy))) return json(res, 429, { error: "too many channel requests from this address, try again later" });
      const body = await readJson(req, 1024);
      if (!body || typeof body !== "object" || Array.isArray(body) ||
          ("claim_id" in body && (typeof body.claim_id !== "string" || !/^[0-9a-f]{64}$/.test(body.claim_id)))) {
        return json(res, 400, { error: "invalid channel claim" });
      }
      const claimKey = body.claim_id ? crypto.createHash("sha256").update(body.claim_id).digest("hex") : null;
      const entry = pool.claim(claimKey);
      if (!entry) return json(res, 503, { error: "no pre-opened channel is free right now" });
      return json(res, 200, { id: entry.id, dump: entry.dump });
    }

    if (p === "/api/admin/config" && get) {
      if (!isAdmin(req)) return json(res, 404, { error: "not found" });
      return json(res, 200, { slot: Number(url.searchParams.get("slot") ?? 0), operatorLock: await admin.operator.lockJson(url.searchParams.get("slot")) });
    }
    if (p === "/api/admin/sign" && post) {
      if (!isAdmin(req)) return json(res, 404, { error: "not found" });
      const { tx, slot } = await readJson(req);
      return json(res, 200, { tx: await admin.operator.signFunding(tx, slot) });
    }

    if (get && p === "/wasm/proofdesk_verify_wasm_bg.wasm") {
      const dir = path.resolve(cfg.wasmDir);
      return sendCompressed(req, res, path.join(dir, "proofdesk_verify_wasm_bg.wasm"), TYPES[".wasm"], () => serveFile(res, dir, p.slice(6)));
    }
    if (get && p.startsWith("/wasm/")) return serveFile(res, path.resolve(cfg.wasmDir), p.slice(6));
    if (get && p === "/vendor/fiber-js.js") {
      const dir = path.join(cfg.nodeModules, "@nervosnetwork", "fiber-js", "dist");
      return sendCompressed(req, res, path.join(dir, "index.js"), TYPES[".js"], () => serveFile(res, dir, "index.js"));
    }
    if (get && p === "/vendor/ccc.js") {
      const dir = path.join(cfg.appDir, "vendor");
      return sendCompressed(req, res, path.join(dir, "ccc.js"), TYPES[".js"], () => serveFile(res, dir, "ccc.js"));
    }
    if (get && p.startsWith("/vendor/yaml/")) {
      return serveFile(res, path.join(cfg.nodeModules, "yaml", "browser"), p.slice("/vendor/yaml/".length));
    }
    if (get && (p === "/" || p === "/index.html")) return serveFile(res, path.resolve(cfg.webDir), "index.html");
    if (get && (p === "/app" || p === "/app/" || p === "/app.html")) return serveFile(res, path.resolve(cfg.webDir), "app.html");
    if (get && p === "/verify.html") return serveFile(res, path.resolve(cfg.webDir), "verify.html");
    if (get && p === "/rehearsal.html") return serveFile(res, path.resolve(cfg.webDir), "rehearsal.html");
    if (get && /^\/(js|css|admin|vendor-bundle)\//.test(p)) return serveFile(res, path.resolve(cfg.webDir), p.slice(1));
    return json(res, 404, { error: "not found" });
  }

  const server = http.createServer(async (req, res) => {
    try {
      await route(req, res);
    } catch (e) {
      const status = e.status ?? 500;
      if (status >= 500) console.error(`${req.method} ${req.url}: ${e.message}`);
      if (status === 413) res.shouldKeepAlive = false; // the rest of the body is never read
      // Internal details (RPC errors, paths) stay in the server log. Only errors this code
      // raised on purpose, with their own status (e.g. 503 "queue full"), say why.
      const exposed = e.status != null && e.status !== 500;
      if (!res.headersSent) json(res, status, { error: exposed ? e.message : "internal error" });
      else res.end();
    }
  });
  return { server, catalog, pool, hubInfo, maintainerPubkey, visitors, jobs, sweep, quarantine, booted, warmCompressed };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const cfg = loadConfig();
  const { server, pool, maintainerPubkey, catalog, booted, warmCompressed } = await createApp(cfg);
  warmCompressed();
  // Serving starts once the boot quarantine sweep finishes (or fails safe), or after 10 s,
  // whichever comes first: the wait for the sweep is capped at 10 s.
  await withinBootBudget(booted);
  for (const id of catalog.refused()) {
    console.warn(`refusing challenge ${id}: its id or maintainer_pubkey does not match this server's maintainer key`);
  }
  server.listen(cfg.port, cfg.host, () => {
    console.log(`proofdesk app on http://${cfg.host}:${server.address().port}  pool ready: ${pool.count()}`);
  });
}
