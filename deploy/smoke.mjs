import assert from "node:assert/strict";
import crypto from "node:crypto";
import { wsOriginOf } from "../app/server/config.mjs";
import { PROGRAMS, verifySignature } from "../app/server/visitor.mjs";

let base;
try {
  base = new URL(process.argv[2]);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname);
  assert(base.protocol === "https:" || (base.protocol === "http:" && local));
  assert(!base.username && !base.password && base.pathname === "/" && !base.search && !base.hash);
} catch {
  console.error("Usage: node deploy/smoke.mjs https://<site-host> (HTTP is allowed on loopback for tests)");
  process.exit(2);
}

async function get(route, mime, cacheable = false) {
  const res = await fetch(new URL(route, base), { redirect: "error", signal: AbortSignal.timeout(15000) });
  assert.equal(res.status, 200, `${route}: HTTP ${res.status}`);
  const type = res.headers.get("content-type")?.split(";")[0].trim();
  assert(mime.includes(type), `${route}: expected Content-Type ${mime.join(" or ")}`);
  for (const [header, value] of [
    ["cross-origin-opener-policy", "same-origin"],
    ["cross-origin-embedder-policy", "require-corp"],
    ["cross-origin-resource-policy", "same-origin"],
    ["x-content-type-options", "nosniff"],
    ["referrer-policy", "no-referrer"],
  ]) {
    assert.equal(res.headers.get(header), value, `${route}: expected ${header} = ${value}`);
  }
  const cache = res.headers.get("cache-control");
  if (cacheable) {
    const directives = cache?.toLowerCase().split(",").map((part) => part.trim()).sort() ?? [];
    const maxAge = /^max-age=(\d+)$/.exec(directives[0]);
    assert(directives.length === 2 && directives[1] === "public" && maxAge && Number(maxAge[1]) <= 300,
      `${route}: expected cache-control = public, max-age=0 to 300; got ${JSON.stringify(cache)}`);
  } else {
    assert.equal(cache, "no-store", `${route}: expected cache-control = no-store`);
  }
  assert(res.headers.has("content-security-policy"), `${route}: missing Content-Security-Policy`);
  return res;
}

const json = async (route) => (await get(route, ["application/json"])).json();

async function smoke() {
  const config = await json("/api/config");
  assert.equal(config.network, "testnet", "/api/config: expected testnet");
  assert(/^0[23][0-9a-f]{64}$/i.test(config.hubPubkey), "/api/config: missing compressed hub public key");
  assert(Number.isSafeInteger(config.poolAvailable) && config.poolAvailable >= 0, "/api/config: invalid pool count");
  assert(/^\/wasm\/[a-z0-9_-]+\.js$/i.test(config.wasmEntry), "/api/config: missing or invalid WASM module entry");
  const ws = new URL(wsOriginOf(config.hubWs));
  assert(/\/p2p\/[1-9A-HJ-NP-Za-km-z]+$/.test(config.hubWs), "/api/config: hub multiaddr is missing its peer ID");
  const ckb = new URL(config.ckbRpc);
  assert(!ckb.username && !ckb.password, "/api/config: CKB URL contains credentials");
  if (base.protocol === "https:") {
    assert.equal(ws.protocol, "wss:", "/api/config: HTTPS requires a secure hub WebSocket");
    assert.equal(ckb.protocol, "https:", "/api/config: HTTPS requires an HTTPS CKB RPC");
  }

  const landing = await (await get("/", ["text/html"])).text();
  assert(landing.includes('src="/js/landing.js"') && !landing.includes("/js/app.js"),
    "/: expected the public landing page, which must not start the work desk");
  await (await get("/rehearsal.html", ["text/html"])).arrayBuffer();
  const page = await get("/app", ["text/html"]);
  assert((await page.text()).includes('src="/js/app.js"'), "/app: expected the work desk");
  const directives = new Map(page.headers.get("content-security-policy").split(";").filter((part) => part.trim()).map((part) => {
    const [name, ...values] = part.trim().split(/\s+/);
    return [name, values];
  }));
  assert(directives.get("script-src")?.includes("'wasm-unsafe-eval'"), "/app: CSP does not allow WASM");
  const connections = directives.get("connect-src");
  for (const url of [ws, ckb]) {
    assert(connections?.some((value) => URL.canParse(value) && new URL(value).origin === url.origin),
      `/app: CSP connect-src omits the ${url.protocol} endpoint`);
  }

  const list = await json("/api/challenges");
  assert(Array.isArray(list) && list.length >= PROGRAMS.length, "/api/challenges: missing stock challenges");
  const seen = new Set();
  const maintainerKeys = new Set();
  for (const row of list) {
    const id = row?.id;
    assert(typeof id === "string" && /^[a-z0-9-]+$/.test(id) && !seen.has(id), "/api/challenges: invalid or duplicate ID");
    seen.add(id);
    const route = `/api/challenges/${id}`;
    const file = Buffer.from(await (await get(`${route}/file`, ["application/json"])).arrayBuffer());
    const signature = (await (await get(`${route}/signature`, ["text/plain"])).text()).trim();
    const challenge = JSON.parse(file.toString("utf8"));
    assert(challenge.id === id && challenge.network === "testnet", `${id}: challenge file has the wrong ID or network`);
    assert.equal(crypto.createHash("sha256").update(file).digest("hex"), row.challenge_sha256, `${id}: challenge file hash differs from listing`);
    assert.deepEqual(challenge, row.challenge, `${id}: challenge file differs from listing`);
    assert(verifySignature(file, signature, challenge.maintainer_pubkey), `${id}: challenge signature does not verify`);
    maintainerKeys.add(challenge.maintainer_pubkey);
  }
  for (const program of PROGRAMS) assert(seen.has(program), `/api/challenges: missing stock challenge ${program}`);
  assert.equal(maintainerKeys.size, 1, "/api/challenges: stock challenges disagree on the demo maintainer key");

  const entry = await get(config.wasmEntry, ["text/javascript", "application/javascript"], true);
  const glue = await entry.text();
  const wasmName = /new URL\(['"]([a-z0-9_-]+\.wasm)['"],\s*import\.meta\.url\)/i.exec(glue)?.[1];
  assert(wasmName, `${config.wasmEntry}: no wasm-bindgen binary URL found`);
  const wasmRoute = new URL(wasmName, new URL(config.wasmEntry, base)).pathname;
  const wasm = await WebAssembly.compileStreaming(await get(wasmRoute, ["application/wasm"], true));
  const exports = new Set(WebAssembly.Module.exports(wasm).filter(({ kind }) => kind === "function").map(({ name }) => name));
  for (const name of ["verify_receipt", "open_report", "replay", "verify_challenge_signature", "maintainer_public_key", "sign_challenge", "encode_input"]) {
    assert(exports.has(name), `${wasmRoute}: missing ${name} export`);
  }

  console.log(`Smoke passed. Security headers, ${seen.size} signed challenges and the verifier WASM checked. Ready channels: ${config.poolAvailable}.`);
}

try {
  await smoke();
} catch (e) {
  console.error(`Smoke failed: ${e.message}`);
  process.exitCode = 1;
}
