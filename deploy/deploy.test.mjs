import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadConfig } from "../app/server/config.mjs";
import { createApp } from "../app/server/index.mjs";
import { Pool } from "../app/server/pool.mjs";
import { PROGRAMS } from "../app/server/visitor.mjs";
import { loadKey, sign } from "../challenges/sign.mjs";
import { chainRpc } from "../app/test/ui/chain-rpc.mjs";

const exec = promisify(execFile);
const repo = fileURLToPath(new URL("../", import.meta.url));
const run = (name, args, env) => exec(process.execPath, [`deploy/${name}.mjs`, ...args], {
  cwd: repo, env, timeout: 25000,
});

async function listen(t, server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-deploy-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const maintainerKeyFile = path.join(root, "maintainer.key");
  const privateHex = crypto.randomBytes(32).toString("hex");
  const maintainer = loadKey(privateHex);
  fs.writeFileSync(maintainerKeyFile, privateHex, { mode: 0o600 });
  const dirs = Object.fromEntries(["challenges", "offers", "pool", "visitor"].map((n) => [n, path.join(root, n)]));
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { mode: 0o700 });
  for (const id of PROGRAMS) {
    const stock = JSON.parse(fs.readFileSync(path.join(repo, "challenges", `${id}.json`), "utf8"));
    const bytes = Buffer.from(JSON.stringify({ ...stock, maintainer_pubkey: maintainer.pubkey }) + "\n");
    fs.writeFileSync(path.join(dirs.challenges, `${id}.json`), bytes);
    fs.writeFileSync(path.join(dirs.challenges, `${id}.sig`), sign(bytes, maintainer.key) + "\n");
  }
  const requests = [];
  const channels = [{ pubkey: maintainer.pubkey, state: { state_name: "ChannelReady" } }];
  const fakeHub = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { method } = JSON.parse(body);
    requests.push(method);
    res.end(JSON.stringify(method === "node_info"
      ? { result: { pubkey: maintainer.pubkey } }
      : method === "list_channels" ? { result: { channels } }
      : { error: { message: "unsupported by fixture" } }));
  });
  const hub = await listen(t, fakeHub);
  const researcherKey = loadKey(crypto.randomBytes(32).toString("hex")).pubkey;
  const receiver = { pubkey: researcherKey };
  const researcher = await listen(t, http.createServer((_, res) => res.end(JSON.stringify({ result: receiver }))));
  channels.push({ pubkey: researcherKey, state: { state_name: "ChannelReady" } });
  const env = {
    PROOFDESK_HUB_RPC: hub,
    PROOFDESK_RESEARCHER_RPC: researcher,
    PROOFDESK_RESEARCHER_PUBKEY: researcherKey,
    PROOFDESK_HUB_WS: "/dns4/hub.proofdesk.example/tcp/443/wss/p2p/QmPTGvCtz5KZnkMwHGEucCPNNFegy3tod3f7ug4FYkdYH5",
    PROOFDESK_TRUST_PROXY: "1",
    PROOFDESK_MAINTAINER_KEY_FILE: maintainerKeyFile,
    PROOFDESK_CHALLENGES_DIR: dirs.challenges,
    PROOFDESK_OFFERS_DIR: dirs.offers,
    PROOFDESK_POOL_DIR: dirs.pool,
    PROOFDESK_VISITOR_DIR: dirs.visitor,
  };
  const cfg = loadConfig(env);
  return { cfg, dirs, env, channels, maintainer, maintainerKeyFile, requests, root, receiver };
}

test("researcher RPC without a usable pubkey loads with monitoring disabled", async (t) => {
  const { env, requests } = await setup(t);
  const rpcOnly = { ...env, PROOFDESK_RESEARCHER_PUBKEY: undefined };
  const legacyRpc = "http://127.0.0.1:8227";
  assert.equal(loadConfig({ ...rpcOnly, PROOFDESK_RESEARCHER_RPC: legacyRpc }).researcherRpc, legacyRpc);
  assert.throws(() => loadConfig({ ...rpcOnly, PROOFDESK_RESEARCHER_RPC: "https://researcher.example" }), /loopback HTTP/);

  for (const pubkey of [undefined, "invalid"]) {
    const cfg = loadConfig({ ...rpcOnly, PROOFDESK_RESEARCHER_RPC: env.PROOFDESK_HUB_RPC, PROOFDESK_RESEARCHER_PUBKEY: pubkey });
    requests.length = 0;
    const { server } = await createApp(cfg);
    const base = await listen(t, server);
    const response = await fetch(base + "/api/config");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).researcherOnline, null);
    // The hub's own boot quarantine sweep (list_channels, at most once, unawaited) shares this
    // stub; nothing else, and no researcher node_info, may be asked.
    assert.ok(requests.filter((m) => m === "list_channels").length <= 1, JSON.stringify(requests));
    assert.deepEqual(requests.filter((m) => m !== "list_channels"), ["node_info"]);
  }
});

test("hosted preflight requires a researcher pubkey even with a configured RPC", async (t) => {
  const { cfg, env, maintainer } = await setup(t);
  new Pool(cfg.poolDir).add({ node_pubkey: maintainer.pubkey }, { keys: "fixture", dbs: [{}] });
  delete env.PROOFDESK_RESEARCHER_PUBKEY;
  await assert.rejects(run("preflight", [], env), (e) => {
    assert.equal(e.code, 1);
    assert.equal(e.stderr.trim(), "PROOFDESK_RESEARCHER_PUBKEY: required");
    return true;
  });
});

test("preflight and public health refuse a receiver with the wrong identity", async (t) => {
  const { cfg, env, maintainer, receiver } = await setup(t);
  new Pool(cfg.poolDir).add({ node_pubkey: maintainer.pubkey }, { keys: "fixture", dbs: [{}] });
  const { server, catalog } = await createApp(cfg);
  const offerId = "chrono-1705-0000000000000000";
  catalog.writeOffer(offerId, {
    receipt: Buffer.from("fixture"),
    invoice: "fixture",
    meta: { challenge_id: "chrono-1705", payee: receiver.pubkey },
  });
  const base = await listen(t, server);
  const json = async (route) => (await fetch(base + route)).json();
  assert.equal((await json("/api/config")).researcherOnline, true);
  receiver.pubkey = maintainer.pubkey;
  assert.equal((await json("/api/config")).researcherOnline, false);
  assert.equal((await json(`/api/health?offer=${offerId}`)).can_carry, false);
  assert.equal((await fetch(base + "/api/health?offer=unknown")).status, 404);
  await assert.rejects(run("preflight", [], env), /node_info public key does not match/);
});

test("preflight accepts a private key and a populated pool backed by a ready hub channel", async (t) => {
  const { cfg, env, maintainer, requests } = await setup(t);
  new Pool(cfg.poolDir).add({ node_pubkey: maintainer.pubkey }, { keys: "fixture", dbs: [{}] });
  assert.match((await run("preflight", [], env)).stdout, /1 ready channel export/);
  assert.deepEqual(requests, ["node_info", "list_channels"]);
});

test("preflight rejects a pool export when the matching hub channel is closed", async (t) => {
  const { cfg, env, channels, maintainer } = await setup(t);
  new Pool(cfg.poolDir).add({ node_pubkey: maintainer.pubkey }, { keys: "fixture", dbs: [{}] });
  channels[0].state.state_name = "Closed";
  await assert.rejects(run("preflight", [], env), (e) => {
    assert.equal(e.code, 1);
    assert.match(e.stderr, /no matching ChannelReady peer/);
    return true;
  });
});

test("preflight reports missing settings, a missing key, empty pool and an in-repo visitor directory", async (t) => {
  const { env, root } = await setup(t);
  await assert.rejects(run("preflight", [], {
    ...env,
    PROOFDESK_HUB_WS: "",
    PROOFDESK_MAINTAINER_KEY_FILE: path.join(root, "missing.key"),
    PROOFDESK_VISITOR_DIR: path.join(repo, "deploy"),
    PROOFDESK_TRUST_PROXY: "",
  }), (e) => {
    assert.equal(e.code, 1);
    for (const reason of [/HUB_WS: required/, /KEY_FILE: cannot read key file \(ENOENT\)/, /no valid ready channel/,
      /VISITOR_DIR: must resolve outside the repository/, /TRUST_PROXY: set to 1/]) assert.match(e.stderr, reason);
    return true;
  });
});

test("preflight rejects a visitor directory symlink into the repository and malformed pool JSON", async (t) => {
  const { env, cfg, root } = await setup(t);
  const link = path.join(root, "linked");
  fs.symlinkSync(path.join(repo, "deploy"), link, "junction");
  fs.writeFileSync(path.join(cfg.poolDir, "ready", "0".repeat(16) + ".json"), "broken", { mode: 0o600 });
  await assert.rejects(run("preflight", [], { ...env, PROOFDESK_VISITOR_DIR: link }), (e) => {
    assert.equal(e.code, 1);
    assert.match(e.stderr, /including through symlinks/);
    assert.match(e.stderr, /invalid JSON/);
    return true;
  });
});

test("preflight rejects a world-readable key", { skip: process.platform === "win32" }, async (t) => {
  const { env, maintainerKeyFile } = await setup(t);
  fs.chmodSync(maintainerKeyFile, 0o644);
  await assert.rejects(run("preflight", [], env), (e) => {
    assert.match(e.stderr, /KEY_FILE: key file allows access by other users/);
    return true;
  });
});

test("preflight reports a hub that does not return node_info", async (t) => {
  const { env } = await setup(t);
  const rpc = await listen(t, http.createServer((_, res) => res.end("{}")));
  await assert.rejects(run("preflight", [], { ...env, PROOFDESK_HUB_RPC: rpc }), (e) => {
    assert.match(e.stderr, /HUB_RPC: node_info returned no compressed Fiber public key/);
    return true;
  });
});

test("the browser node fits the throttled offer budget and keeps its exact module bytes", async (t) => {
  const { cfg } = await setup(t);
  const { server } = await createApp(cfg);
  const base = await listen(t, server);
  const modules = [
    ["/vendor/fiber-js.js", path.join(cfg.nodeModules, "@nervosnetwork", "fiber-js", "dist", "index.js"), "text/javascript; charset=utf-8", 200000 * 30],
    ["/wasm/proofdesk_verify_wasm_bg.wasm", path.join(cfg.wasmDir, "proofdesk_verify_wasm_bg.wasm"), "application/wasm", 200000 * 3],
  ];
  const cases = [["gzip, deflate, br, zstd", "br"], ["gzip, deflate", "gzip"], ["identity", null], ["gzip;q=0, br;q=0, identity", null], ["br;q=1.0, gzip;q=0.8", "br"], ["gzip;q=0.5, br;q=0", "gzip"]];
  for (const [route, file, type, budget] of modules) {
    const source = fs.readFileSync(file);
    for (const [accept, encoding] of cases) {
      const response = await fetch(base + route, { headers: { "Accept-Encoding": accept } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), type);
      assert.equal(response.headers.get("content-encoding"), encoding, `${route} with ${accept}`);
      assert.equal(response.headers.get("vary"), "Accept-Encoding");
      assert.equal(response.headers.get("cache-control"), "public, max-age=300");
      const size = Number(response.headers.get("content-length"));
      if (encoding === "gzip") assert.ok(size > 0 && size < 200000 * 45, "leave 15 seconds of the 60 second route budget for other work");
      // At the gate's 1.6 Mbit/s throttle: 30 s for the node, 3 s for the verifier.
      if (encoding === "br") assert.ok(size > 0 && size < budget, `${route} sends ${size} bytes`);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), source);
    }
  }
});

test("the wallet library route serves the browser bundle in br, gzip and identity within budget", async (t) => {
  const { cfg } = await setup(t);
  const { server } = await createApp(cfg);
  const base = await listen(t, server);
  const route = "/vendor/ccc.js";
  const source = fs.readFileSync(path.join(cfg.appDir, "vendor", "ccc.js"));
  const cases = [
    ["gzip, deflate, br, zstd", "br", 269230],
    ["gzip, deflate", "gzip", null],
    ["identity", null, null],
  ];
  for (const [accept, encoding, budget] of cases) {
    const response = await fetch(base + route, { headers: { "Accept-Encoding": accept } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.equal(response.headers.get("content-encoding"), encoding, `${route} with ${accept}`);
    assert.equal(response.headers.get("vary"), "Accept-Encoding");
    assert.equal(response.headers.get("cache-control"), "public, max-age=300");
    const length = Number(response.headers.get("content-length"));
    const body = Buffer.from(await response.arrayBuffer());
    if (encoding !== null) assert.ok(length > 0, `${route} with ${accept}`);
    if (budget !== null) assert.ok(length <= budget, `${route} sends ${length} brotli bytes`);
    assert.deepEqual(body, source, `${route} with ${accept} keeps the exact bundle bytes`);
  }
});

test("smoke checks the real app and WASM with GET only, and rejects a damaged signature", async (t) => {
  const { cfg, dirs } = await setup(t);
  const { server } = await createApp(cfg);
  const requests = [];
  server.prependListener("request", (req) => requests.push([req.method, req.url]));
  const base = await listen(t, server);
  assert.match((await run("smoke", [base], {})).stdout, /2 signed challenges and the verifier WASM checked/);
  assert(requests.every(([method, route]) => method === "GET" && !route.startsWith("/api/worker/")));
  assert(requests.some(([, route]) => route.endsWith(".wasm")));
  fs.writeFileSync(path.join(dirs.challenges, `${PROGRAMS[0]}.sig`), "0".repeat(128));
  await assert.rejects(run("smoke", [base], {}), (e) => {
    assert.equal(e.code, 1);
    assert.match(e.stderr, /challenge signature does not verify/);
    return true;
  });
});

test("smoke requires the landing page at the root and the work desk at /app", async (t) => {
  const { cfg } = await setup(t);
  const { server } = await createApp(cfg);
  const swaps = new Map();
  server.prependListener("request", (req) => {
    if (swaps.has(req.url)) req.url = swaps.get(req.url);
  });
  const base = await listen(t, server);
  for (const [route, served, reason] of [
    ["/", "/app", /^Smoke failed: \/: expected the public landing page/],
    ["/app", "/", /^Smoke failed: \/app: expected the work desk/],
  ]) {
    swaps.set(route, served);
    await assert.rejects(run("smoke", [base], {}), (e) => {
      assert.equal(e.code, 1);
      assert.match(e.stderr, reason);
      return true;
    });
    swaps.clear();
  }
});

test("smoke rejects a proxy response missing security headers", async (t) => {
  const base = await listen(t, http.createServer((_, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end("{}");
  }));
  await assert.rejects(run("smoke", [base], {}), (e) => {
    assert.equal(e.code, 1);
    assert.match(e.stderr, /cross-origin-opener-policy/);
    return true;
  });
});

test("smoke enforces separate cache policies for pages, API responses and verifier assets", async (t) => {
  const { cfg } = await setup(t);
  const { server } = await createApp(cfg);
  const script = "/wasm/proofdesk_verify_wasm.js";
  const binary = "/wasm/proofdesk_verify_wasm_bg.wasm";
  const cacheOverrides = new Map([[script, "max-age=60, public"], [binary, "public, max-age=0"]]);
  server.prependListener("request", (req, res) => {
    if (!cacheOverrides.has(req.url)) return;
    const writeHead = res.writeHead;
    res.writeHead = function (status, headers) {
      const cache = cacheOverrides.get(req.url);
      if (cache === null) delete headers["Cache-Control"];
      else headers["Cache-Control"] = cache;
      return writeHead.call(this, status, headers);
    };
  });
  const base = await listen(t, server);
  assert.match((await run("smoke", [base], {})).stdout, /Smoke passed/);
  cacheOverrides.clear();

  for (const [route, cache] of [
    ["/", "public, max-age=300"],
    ["/rehearsal.html", "public, max-age=300"],
    ["/app", "public, max-age=300"],
    [`/api/challenges/${PROGRAMS[0]}/signature`, "public, max-age=300"],
    [script, "no-store"],
    [script, "private, max-age=300"],
    [script, "public, max-age=300, immutable"],
    [script, "public, max-age=30, max-age=300"],
    [script, "public, max-age=3e2"],
    [script, null],
    [binary, "public, max-age=301"],
  ]) {
    cacheOverrides.set(route, cache);
    await assert.rejects(run("smoke", [base], {}), (e) => {
      assert.equal(e.code, 1);
      assert(e.stderr.startsWith(`Smoke failed: ${route}: expected cache-control`), e.stderr);
      return true;
    });
    cacheOverrides.delete(route);
  }
});

test("rehearse distinguishes the four states without leasing or spending", async (t) => {
  const requests = [];
  let state = "A";
  let stock = 1;
  const base = await listen(t, http.createServer((req, res) => {
    requests.push([req.method, req.url]);
    res.setHeader("Content-Type", "application/json");
    const answers = {
      "/api/config": { network: "testnet", researcherOnline: state !== "C", recordedRun: true, poolAvailable: 2 },
      "/api/prover": { configured: true, online: state === "A" },
      "/api/challenges": PROGRAMS.map((id) => ({ id, offers_open: stock })),
      "/api/recorded-run": { kind: "proofdesk-recorded-run/v1", recorded_at: "2026-12-15T00:00:00Z" },
    };
    if (state === "D" && req.url === "/api/config") res.statusCode = 502;
    else if (!Object.hasOwn(answers, req.url)) res.statusCode = 404;
    res.end(JSON.stringify(answers[req.url] ?? {}));
  }));
  for (const [verdict, expected] of [
    ["A", /A: All online/],
    ["B", /B: GPU worker offline/],
    ["C", /C: Receiving node unavailable\. Open http:\/\/127\.0\.0\.1:\d+\/app#\/recorded\.$/m],
    ["D", /D: App unavailable/],
  ]) {
    state = verdict;
    requests.length = 0;
    assert.match((await run("rehearse", [base], {})).stdout, expected);
    assert.deepEqual(requests.map(([method]) => method), Array(requests.length).fill("GET"));
    assert.deepEqual(requests.map(([, route]) => route).sort(), (verdict === "D"
      ? ["/api/config"]
      : ["/api/challenges", "/api/config", "/api/prover", "/api/recorded-run"]));
  }
  state = "B";
  stock = 0;
  await assert.rejects(run("rehearse", [base], {}), /no unpaid stock offers/);
});

test("the browser rehearsal checks four states and never reaches a write or offer route", async (t) => {
  const { cfg, dirs, maintainer } = await setup(t);
  const { server, catalog } = await createApp(cfg);
  const offerId = "chrono-1705-0000000000000000";
  catalog.writeOffer(offerId, {
    receipt: Buffer.from("fixture"),
    invoice: "fixture",
    meta: { challenge_id: "chrono-1705", payee: maintainer.pubkey },
  });
  const bytes = fs.readFileSync(path.join(dirs.challenges, "chrono-1705.json"));
  const preimage = crypto.randomBytes(32).toString("hex");
  const recorded = {
    kind: "proofdesk-recorded-run/v1",
    recorded_at: "2026-12-15T00:00:00Z",
    source: "browser fixture",
    challenge: { id: "chrono-1705", file_b64: bytes.toString("base64"), signature: sign(bytes, maintainer.key) },
    offer: { offer_id: offerId, receipt_b64: Buffer.from("fixture").toString("base64"), invoice: "fixture" },
    payment: { amount: "100000000", fee: "100000", settle_ms: 512, preimage,
      payment_hash: crypto.createHash("sha256").update(Buffer.from(preimage, "hex")).digest("hex") },
    replay: { old: { verdict: "fails" }, fixed: { verdict: "passes" } },
  };
  const chain = await listen(t, http.createServer(chainRpc));
  let state = "A";
  let videoType = "video/mp4";
  let verifierStatus = 200;
  const requests = [];
  const fallbacks = await listen(t, http.createServer((req, res) => {
    requests.push([req.method, req.url]);
    if (req.url === "/demo.mp4") return res.writeHead(200, { "Content-Type": videoType }).end("fixture");
    res.writeHead(verifierStatus, { "Content-Type": "application/zip" }).end("fixture");
  }));
  const base = await listen(t, http.createServer((req, res) => {
    requests.push([req.method, req.url]);
    const json = (body) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (state === "D") return res.writeHead(502).end();
    if (req.url === "/api/config") return json({
      network: "testnet", researcherOnline: state !== "C", recordedRun: true, poolAvailable: 1,
      ckbRpc: chain, wasmEntry: "/wasm/proofdesk_verify_wasm.js",
    });
    if (req.url === "/api/prover") return json({ configured: true, online: state === "A", waiting: 0, max_waiting: 10 });
    if (req.url === "/api/recorded-run") return json(recorded);
    server.emit("request", req, res);
  }));
  const journey = (expected, overrides = {}) => exec(process.execPath, ["test/e2e/states-journey.mjs"], {
    cwd: path.join(repo, "app"), timeout: 35000,
    env: { ...process.env, HOSTED_URL: base, EXPECT_STATE: expected, HOSTED_TIMEOUT_MS: "5000",
      HOSTED_RESOLVE: "", FALLBACK_VIDEO_URL: fallbacks + "/demo.mp4", VERIFIER_URL: fallbacks + "/verify.zip",
      ...overrides },
  });
  for (const [expected, check] of [
    ["A", /PASS .*proof submission is enabled/i],
    ["B", /PASS .*fresh proofs are paused/i],
    ["C", /PASS .*recorded payment/i],
    ["D", /PASS .*fallback verifier/i],
  ]) {
    state = expected;
    const { stdout } = await journey(expected);
    assert.match(stdout, check);
    assert.doesNotMatch(stdout, /^FAIL /m);
  }
  await assert.rejects(journey("A"), (error) => error.code === 1 && /expected A.*observed D/i.test(error.stdout));
  videoType = "text/html";
  verifierStatus = 404;
  await assert.rejects(journey("D"), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /^FAIL .*fallback video.*text\/html/im);
    assert.match(error.stdout, /^FAIL .*fallback verifier.*404/im);
    return true;
  });
  await assert.rejects(journey("D", { FALLBACK_VIDEO_URL: "", VERIFIER_URL: "" }), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stdout, /FALLBACK_VIDEO_URL is required/);
    assert.match(error.stdout, /VERIFIER_URL is required/);
    return true;
  });
  assert(requests.every(([method, route]) => method === "GET" &&
    !/^\/api\/(?:offers|handoff|health|jobs|worker|admin)(?:\/|\?|$)/.test(route)));
});

test("retire-offers withdraws the offers named, once, and never a paid or unknown one", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-retire-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const offersDir = path.join(dir, "offers");
  const poolDir = path.join(dir, "pool");
  for (const id of ["chrono-1705-a1", "chrono-1705-a2", "chrono-1705-paid"]) fs.mkdirSync(path.join(offersDir, id), { recursive: true });
  fs.mkdirSync(poolDir);
  fs.writeFileSync(path.join(poolDir, "consumed.json"), JSON.stringify(["chrono-1705-paid"]));
  fs.writeFileSync(path.join(dir, "m.key"), crypto.randomBytes(32).toString("hex"));
  const env = {
    ...process.env,
    PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/8238/ws/p2p/Qm",
    PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"),
    PROOFDESK_POOL_DIR: poolDir,
    PROOFDESK_OFFERS_DIR: offersDir,
  };
  const first = await run("retire-offers", ["chrono-1705-a1", "chrono-1705-paid"], env);
  assert.match(first.stdout, /^chrono-1705-a1: retired; invoice cancel: skipped: no payee node configured$/m);
  assert.match(first.stdout, /^chrono-1705-paid: already paid, not retired$/m);
  const retired = JSON.parse(fs.readFileSync(path.join(poolDir, "retired.json"), "utf8"));
  assert.deepEqual(Object.keys(retired), ["chrono-1705-a1"]);
  assert.equal(retired["chrono-1705-a1"].reason, "operator_seed");
  const again = await run("retire-offers", ["chrono-1705-a1", "chrono-1705-a2"], env);
  assert.match(again.stdout, /^chrono-1705-a1: already retired; invoice cancel: skipped: no payee node configured$/m);
  assert.match(again.stdout, /^chrono-1705-a2: retired; invoice cancel: skipped: no payee node configured$/m);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(poolDir, "retired.json"), "utf8"))).sort(), ["chrono-1705-a1", "chrono-1705-a2"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(poolDir, "retired.json"), "utf8"))["chrono-1705-a1"].at, retired["chrono-1705-a1"].at, "the first retirement is kept");
  await assert.rejects(run("retire-offers", ["chrono-1705-missing", "../pool"], env), (e) => {
    assert.match(e.stdout, /^chrono-1705-missing: no such offer, nothing done$/m);
    assert.match(e.stdout, /^\.\.\/pool: no such offer, nothing done$/m);
    return true;
  });
  await assert.rejects(run("retire-offers", [], env), /usage/);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(poolDir, "retired.json"), "utf8"))).sort(), ["chrono-1705-a1", "chrono-1705-a2"]);
});

test("the server starts serving within the boot budget when the boot sweep hangs on the hub", async (t) => {
  const { env, dirs, maintainer } = await setup(t);
  const offer = path.join(dirs.offers, "chrono-1705-hang");
  fs.mkdirSync(offer);
  fs.writeFileSync(path.join(offer, "invoice.txt"), "fibt1hang");
  fs.writeFileSync(path.join(offer, "meta.json"), JSON.stringify({ challenge_id: "chrono-1705" }));
  const hanging = [];
  const slowHub = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { method } = JSON.parse(body);
    if (method === "parse_invoice") return hanging.push(res);
    const pending = [{ payment_hash: "0x" + "e5".repeat(32), status: { Inbound: "AnnounceWaitAck" } }];
    res.end(JSON.stringify(method === "node_info" ? { result: { pubkey: maintainer.pubkey } }
      : method === "list_channels" ? { result: { channels: [{ state: { state_name: "Closed" }, pending_tlcs: pending }] } }
      : { error: { message: "unsupported by fixture" } }));
  });
  t.after(() => slowHub.closeAllConnections());
  const hub = await listen(t, slowHub);
  const started = Date.now();
  const child = spawn(process.execPath, ["app/server/index.mjs"], { cwd: repo, env: { ...process.env, ...env, PROOFDESK_HUB_RPC: hub, PROOFDESK_PORT: "0" } });
  t.after(() => child.kill());
  let out = "";
  const listening = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 16000);
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (/proofdesk app on http/.test(out)) {
        clearTimeout(timer);
        resolve(true);
      }
    });
  });
  const waited = Date.now() - started;
  assert.ok(listening, "the server never started serving");
  assert.ok(hanging.length >= 1, "the boot sweep never asked the hub to parse the offer");
  assert.ok(waited < 15000, `serving was delayed ${waited} ms by a hanging boot sweep`);
});

test("retire-offers cancels each withdrawn offer's open invoice on the payee node, and refuses to run as root", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-retire-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const offersDir = path.join(dir, "offers");
  const poolDir = path.join(dir, "pool");
  const hashes = { "chrono-1705-b1": "0x" + "e5".repeat(32), "chrono-1705-b2": "0x" + "e6".repeat(32) };
  for (const id of Object.keys(hashes)) {
    fs.mkdirSync(path.join(offersDir, id), { recursive: true });
    fs.writeFileSync(path.join(offersDir, id, "invoice.txt"), `fibt1${id}`);
  }
  fs.mkdirSync(poolDir);
  fs.writeFileSync(path.join(poolDir, "retired.json"), JSON.stringify({ "chrono-1705-b2": { reason: "hub_closed_channel", at: "2026-12-17T00:00:00.000Z" } }));
  fs.writeFileSync(path.join(dir, "m.key"), crypto.randomBytes(32).toString("hex"));
  const payee = "03" + "96".repeat(32);
  const rpc = (answer) => http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { method, params } = JSON.parse(body);
    res.end(JSON.stringify(answer(method, params[0])));
  });
  const hub = await listen(t, rpc((method, p) => method === "parse_invoice"
    ? { result: { invoice: { data: { payment_hash: hashes[p.invoice.slice(5)], attrs: [{ payee_public_key: payee }] } } } }
    : { error: { message: "unsupported by fixture" } }));
  const cancelled = [];
  const researcher = await listen(t, rpc((method, p) => {
    if (method === "get_invoice") return { result: { status: "Open", invoice: { data: { payment_hash: p.payment_hash } } } };
    if (method === "cancel_invoice") {
      cancelled.push(p.payment_hash);
      return { result: { status: "Cancelled" } };
    }
    return { error: { message: "unsupported by fixture" } };
  }));
  const env = {
    ...process.env,
    PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/8238/ws/p2p/Qm",
    PROOFDESK_HUB_RPC: hub,
    PROOFDESK_RESEARCHER_RPC: researcher,
    PROOFDESK_RESEARCHER_PUBKEY: payee,
    PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"),
    PROOFDESK_POOL_DIR: poolDir,
    PROOFDESK_OFFERS_DIR: offersDir,
  };
  const out = await run("retire-offers", ["chrono-1705-b1", "chrono-1705-b2"], env);
  assert.match(out.stdout, /^chrono-1705-b1: retired; invoice cancel: cancelled$/m);
  assert.match(out.stdout, /^chrono-1705-b2: already retired; invoice cancel: cancelled$/m, "an offer retired earlier gets its invoice cancelled too");
  assert.deepEqual(cancelled.sort(), Object.values(hashes).sort());

  const asRoot = "data:text/javascript," + encodeURIComponent('Object.defineProperty(process, "platform", { value: "linux" }); process.getuid = () => 0;');
  const before = fs.readFileSync(path.join(poolDir, "retired.json"), "utf8");
  await assert.rejects(exec(process.execPath, ["--import", asRoot, "deploy/retire-offers.mjs", "chrono-1705-b1"], { cwd: repo, env, timeout: 25000 }), (e) => {
    assert.match(e.stderr, /refusing to run as root: run it as the service user/);
    assert.equal(e.stdout, "");
    return true;
  });
  assert.equal(fs.readFileSync(path.join(poolDir, "retired.json"), "utf8"), before, "nothing written as root");
});

test("the server serves nothing before its boot sweep has finished, when the sweep finishes within the budget", async (t) => {
  const { env, dirs, maintainer } = await setup(t);
  const offer = path.join(dirs.offers, "chrono-1705-slow");
  fs.mkdirSync(offer);
  fs.writeFileSync(path.join(offer, "invoice.txt"), "fibt1slow");
  fs.writeFileSync(path.join(offer, "meta.json"), JSON.stringify({ challenge_id: "chrono-1705", payee: "02" + "11".repeat(32) }));
  fs.writeFileSync(path.join(offer, "receipt.bin"), "r");
  const hash = "0x" + "e5".repeat(32);
  const slowHub = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { method } = JSON.parse(body);
    if (method === "parse_invoice") await new Promise((r) => setTimeout(r, 1500));
    res.end(JSON.stringify(method === "node_info" ? { result: { pubkey: maintainer.pubkey } }
      : method === "list_channels" ? { result: { channels: [{ state: { state_name: "Closed" }, pending_tlcs: [{ payment_hash: hash, status: { Inbound: "AnnounceWaitAck" } }] }] } }
      : method === "parse_invoice" ? { result: { invoice: { data: { payment_hash: hash, attrs: [] } } } }
      : { error: { message: "unsupported by fixture" } }));
  });
  t.after(() => slowHub.closeAllConnections());
  const hub = await listen(t, slowHub);
  const child = spawn(process.execPath, ["app/server/index.mjs"], { cwd: repo, env: { ...process.env, ...env, PROOFDESK_HUB_RPC: hub, PROOFDESK_PORT: "0" } });
  t.after(() => child.kill());
  let out = "";
  const base = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 16000);
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const m = /proofdesk app on (http:\/\/\S+)/.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
  });
  assert.ok(base, "the server never started serving");
  const res = await fetch(`${base}/api/offers/chrono-1705-slow`);
  assert.equal(res.status, 410);
  assert.match((await res.json()).error, /has been withdrawn/, "the offer was served before the boot sweep withdrew it");
});
