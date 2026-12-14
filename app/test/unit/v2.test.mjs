// Version 2: programs, visitor challenges, proving jobs and the worker routes.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../server/config.mjs";
import { VisitorStore, validateVisitorChallenge, canonicalBytes, verifySignature, programOf } from "../../server/visitor.mjs";
import { JobQueue, validateInput } from "../../server/jobs.mjs";
import { loadKey, sign } from "../../../challenges/sign.mjs";

const repo = path.resolve(import.meta.dirname, "..", "..", "..");
const stock = (id) => JSON.parse(fs.readFileSync(path.join(repo, "challenges", `${id}.json`), "utf8"));
const programs = { "molecule-117": stock("molecule-117"), "chrono-1705": stock("chrono-1705") };
const DAY = 86400000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-v2-"));

function visitorKey() {
  const d = crypto.randomBytes(32).toString("hex");
  return { hex: d, ...loadKey(d) };
}

// What the maintainer screen builds: fields in the SPEC's order, canonical bytes, signature.
function makeChallenge(key, over = {}, now = Date.now()) {
  const p = over.program ?? "chrono-1705";
  const s = programs[p];
  const c = {
    id: over.id ?? `${p}-u${crypto.randomBytes(8).toString("hex")}`,
    title: over.title ?? s.title,
    repo: s.repo,
    old_rev: s.old_rev,
    rule: s.rule,
    image_id: s.image_id,
    price_shannons: over.price ?? 200000000,
    network: "testnet",
    maintainer_pubkey: over.pubkey ?? key.pubkey,
    expires_at: over.expires_at ?? new Date(now + 7 * DAY).toISOString(),
  };
  if (over.mutate) over.mutate(c);
  const bytes = over.bytes ? over.bytes(c) : canonicalBytes(c);
  return { c, bytes, sig: over.sig ?? sign(bytes, key.key) };
}

const demo = visitorKey();
const opts = { programs, demoPubkey: demo.pubkey };

test("v2: a challenge as the maintainer screen makes it is accepted", () => {
  const k = visitorKey();
  const { c, bytes, sig } = makeChallenge(k);
  assert.equal(validateVisitorChallenge(bytes, sig, opts).id, c.id);
  assert.equal(programOf(c.id), "chrono-1705");
  assert.equal(programOf("molecule-117"), "molecule-117");
  const named = makeChallenge(k, { title: "My first bounty", program: "molecule-117", price: 500000000 });
  validateVisitorChallenge(named.bytes, named.sig, opts);
});

test("v2: every field of a visitor challenge is checked", () => {
  const k = visitorKey();
  const refuse = (over, re) => {
    const { bytes, sig } = makeChallenge(k, over);
    assert.throws(() => validateVisitorChallenge(bytes, sig, opts), re);
  };
  refuse({ mutate: (c) => (c.rule = "anything goes") }, /rule must be the program's own/);
  refuse({ mutate: (c) => (c.image_id = "00".repeat(32)) }, /image_id/);
  refuse({ mutate: (c) => (c.old_rev = "deadbeef") }, /old_rev/);
  refuse({ mutate: (c) => (c.repo = "evil/repo") }, /repo/);
  refuse({ id: "chrono-1705" }, /id must be/);
  refuse({ id: "chrono-1705-uABCDEF0123456789" }, /id must be/);
  refuse({ id: "other-1-u0123456789abcdef" }, /id must be/);
  refuse({ price: 99999999 }, /price_shannons/);
  refuse({ price: 500000001 }, /price_shannons/);
  refuse({ price: 1.5e8 + 0.5 }, /price_shannons/);
  refuse({ title: "x".repeat(61) }, /title/);
  refuse({ title: "" }, /title/);
  refuse({ title: "tab\there" }, /title/);
  refuse({ title: " padded" }, /title/);
  refuse({ pubkey: demo.pubkey, sig: undefined }, /demo maintainer key/);
  refuse({ expires_at: new Date(Date.now() - 1000).toISOString() }, /1 to 30 days/);
  refuse({ expires_at: new Date(Date.now() + 31 * DAY + 2 * 3600000).toISOString() }, /1 to 30 days/);
  refuse({ expires_at: "next week" }, /ISO 8601/);
  refuse({ mutate: (c) => (c.network = "mainnet") }, /testnet/);
  refuse({ mutate: (c) => (c.extra = 1) }, /exactly, in this order/);
  refuse({ mutate: (c) => delete c.title }, /exactly, in this order/);
  refuse({ bytes: (c) => Buffer.from(JSON.stringify(c)) }, /canonical/);
  refuse({ bytes: (c) => Buffer.from(JSON.stringify({ title: c.title, ...c }, null, 2) + "\n") }, /exactly, in this order|canonical/);
  // a signature by someone else, a broken one, and the high-s twin of a valid one
  const other = visitorKey();
  const good = makeChallenge(k);
  assert.throws(() => validateVisitorChallenge(good.bytes, sign(good.bytes, other.key), opts), /signature/);
  assert.throws(() => validateVisitorChallenge(good.bytes, "zz", opts), /signature/);
  const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const s = BigInt("0x" + good.sig.slice(64));
  const high = good.sig.slice(0, 64) + (N - s).toString(16).padStart(64, "0");
  assert.equal(verifySignature(good.bytes, good.sig, k.pubkey), true);
  assert.equal(verifySignature(good.bytes, high, k.pubkey), false, "high-s signatures are refused");
  assert.throws(() => validateVisitorChallenge(Buffer.alloc(5000, 0x20), good.sig, opts), /1 to 4096 bytes/);
  assert.throws(() => validateVisitorChallenge(Buffer.from([0xff, 0xfe]), good.sig, opts), /UTF-8 JSON/);
});

test("v2: the visitor store keeps exact bytes, refuses duplicates, caps the total and drops expired ones", () => {
  const dir = tmp();
  try {
    let t = Date.now();
    const store = new VisitorStore({ dir, maxTotal: 2, now: () => t });
    const k = visitorKey();
    const a = makeChallenge(k, {}, t);
    const b = makeChallenge(k, { expires_at: new Date(t + 2 * DAY).toISOString() }, t);
    store.add(a.c.id, a.bytes, a.sig);
    assert.ok(store.bytes(a.c.id).equals(a.bytes));
    assert.equal(store.signatureHex(a.c.id), a.sig);
    assert.throws(() => store.add(a.c.id, a.bytes, a.sig), (e) => e.status === 409);
    store.add(b.c.id, b.bytes, b.sig);
    const c = makeChallenge(k, {}, t);
    assert.throws(() => store.add(c.c.id, c.bytes, c.sig), (e) => e.status === 507);
    assert.equal(store.bytes("../" + a.c.id), null);
    assert.equal(store.bytes("chrono-1705"), null);
    t += 3 * DAY; // b has expired
    assert.equal(store.bytes(b.c.id), null, "an expired challenge is not served");
    assert.deepEqual(store.sweep(), [b.c.id]);
    store.add(c.c.id, c.bytes, c.sig);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("v2: researcher input in the CLI's shapes, nothing else", () => {
  assert.deepEqual(validateInput("chrono-1705", { format: "%Y", text: "2025" }), { format: "%Y", text: "2025" });
  assert.deepEqual(validateInput("molecule-117", { buffer_hex: "10000000 0c000000" }), { buffer_hex: "10000000 0c000000" });
  const no = (p, i, re) => assert.throws(() => validateInput(p, i), re);
  no("chrono-1705", { format: "", text: "x" }, /empty/);
  no("chrono-1705", { format: "%Y\0", text: "x" }, /NUL/);
  no("chrono-1705", { format: "%Y", text: "x".repeat(1022) }, /1022/);
  no("chrono-1705", { format: "%Y", text: 5 }, /strings/);
  no("chrono-1705", { format: "%Y", text: "x", extra: 1 }, /format/);
  no("molecule-117", { buffer_hex: "zz" }, /hex/);
  no("molecule-117", { buffer_hex: "abc" }, /hex/);
  no("molecule-117", { buffer_hex: "00".repeat(1023) }, /1022/);
  no("molecule-117", { buffer_hex: "00".repeat(2100) }, /4096|1022/);
  no("molecule-117", ["10"], /object/);
  no("nope", { a: 1 }, /unknown program/);
});

test("v2: job queue: positions, the 10 waiting cap, the 10-minute and 2-hour timeouts", () => {
  const dir = tmp();
  try {
    let t = 1000000;
    const q = new JobQueue({ file: path.join(dir, "jobs.json"), maxWaiting: 3, now: () => t });
    const ids = [1, 2, 3].map(() => q.add("chrono-1705", { format: "%Y", text: "1" }));
    assert.deepEqual(ids.map((i) => q.view(i).position), [1, 2, 3]);
    assert.throws(() => q.add("chrono-1705", { format: "%Y", text: "1" }), (e) => e.status === 503 && /full/.test(e.message));
    const j = q.next();
    assert.equal(j.job_id, ids[0]);
    assert.equal(q.view(ids[0]).status, "proving");
    assert.deepEqual([q.view(ids[1]).position, q.view(ids[2]).position], [1, 2]);
    t += 5000;
    assert.equal(q.view(ids[0]).elapsed_ms, 5000);
    t += 10 * 60000;
    assert.equal(q.view(ids[0]).status, "failed", "a job taken and not finished within 10 minutes fails");
    assert.match(q.view(ids[0]).error, /10 minutes/);
    assert.throws(() => q.done(ids[0], "x"), (e) => e.status === 409);
    t += 2 * 3600000;
    assert.equal(q.view(ids[1]).status, "failed", "a job nobody takes within 2 hours fails");
    // persists across a restart
    const q2 = new JobQueue({ file: path.join(dir, "jobs.json"), now: () => t });
    assert.equal(q2.view(ids[1]).status, "failed");
    assert.equal(q2.view("nothex"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- the HTTP API against a server with a stand-in hub ----------

async function server(env = {}) {
  const dir = tmp();
  const researcher = "03" + "96".repeat(32);
  const invoices = new Map();
  const hub = http.createServer(async (req, res) => {
    let b = "";
    for await (const c of req) b += c;
    const { method, params } = JSON.parse(b);
    if (method === "node_info") return res.end(JSON.stringify({ result: { pubkey: "02" + "11".repeat(32), tlc_fee_proportional_millionths: "0x3e8" } }));
    if (method === "parse_invoice" && invoices.has(params[0].invoice)) return res.end(JSON.stringify({ result: { invoice: invoices.get(params[0].invoice) } }));
    res.end(JSON.stringify({ error: { message: "cannot parse" } }));
  });
  await new Promise((r) => hub.listen(0, "127.0.0.1", r));
  fs.writeFileSync(path.join(dir, "m.key"), demo.hex);
  const challengesDir = path.join(dir, "challenges");
  fs.mkdirSync(challengesDir);
  // stock challenges re-sealed to this test's demo key
  for (const id of ["molecule-117", "chrono-1705"]) {
    const c = { ...stock(id), maintainer_pubkey: demo.pubkey };
    const bytes = canonicalBytes(c);
    fs.writeFileSync(path.join(challengesDir, `${id}.json`), bytes);
    fs.writeFileSync(path.join(challengesDir, `${id}.sig`), sign(bytes, demo.key) + "\n");
    fs.copyFileSync(path.join(repo, "challenges", `${id}.fix.json`), path.join(challengesDir, `${id}.fix.json`));
  }
  const { createApp } = await import("../../server/index.mjs");
  const cfg = loadConfig({
    PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/1/ws/p2p/Qm",
    PROOFDESK_HUB_RPC: `http://127.0.0.1:${hub.address().port}`,
    PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"),
    PROOFDESK_POOL_DIR: path.join(dir, "pool"),
    PROOFDESK_CHALLENGES_DIR: challengesDir,
    PROOFDESK_OFFERS_DIR: path.join(dir, "offers"),
    ...env,
  });
  const { server: srv } = await createApp(cfg);
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${srv.address().port}`;
  const same = { origin, "content-type": "application/json" };
  return {
    dir,
    origin,
    researcher,
    invoices,
    post: (p, body, headers = same) => fetch(origin + p, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }),
    get: (p, headers = {}) => fetch(origin + p, { headers }),
    close() {
      srv.closeAllConnections();
      srv.close();
      hub.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const publish = (s, ch) => s.post("/api/challenges", { challenge_b64: ch.bytes.toString("base64"), signature: ch.sig });

test("v2 API: programs, publish, unlisted, served by id with exact bytes and signature", async () => {
  const s = await server();
  try {
    const progs = await (await s.get("/api/programs")).json();
    assert.deepEqual(progs.map((p) => p.program).sort(), ["chrono-1705", "molecule-117"]);
    assert.deepEqual(Object.keys(progs[0]).sort(), ["example", "image_id", "old_rev", "program", "repo", "rule", "title"]);
    assert.ok(progs.find((p) => p.program === "chrono-1705").example.format, "the known public example comes with the program");
    const k = visitorKey();
    const ch = makeChallenge(k);
    assert.equal((await s.post("/api/challenges", { challenge_b64: ch.bytes.toString("base64"), signature: ch.sig }, { "content-type": "application/json" })).status, 403, "no Origin");
    const r = await publish(s, ch);
    assert.equal(r.status, 201);
    assert.deepEqual(await r.json(), { id: ch.c.id });
    assert.equal((await publish(s, ch)).status, 409);
    const listed = await (await s.get("/api/challenges")).json();
    assert.ok(!listed.some((x) => x.id === ch.c.id), "visitor challenges are unlisted");
    const one = await (await s.get(`/api/challenges/${ch.c.id}`)).json();
    assert.deepEqual(Object.keys(one).sort(), ["challenge", "challenge_sha256", "fulfilled", "id", "offers_open", "offers_paid"]);
    assert.equal(one.fulfilled, false);
    assert.equal(one.challenge_sha256, crypto.createHash("sha256").update(ch.bytes).digest("hex"));
    assert.ok(Buffer.from(await (await s.get(`/api/challenges/${ch.c.id}/file`)).arrayBuffer()).equals(ch.bytes));
    assert.equal((await (await s.get(`/api/challenges/${ch.c.id}/signature`)).text()).trim(), ch.sig);
    assert.equal((await s.get(`/api/challenges/chrono-1705-u${"0".repeat(16)}`)).status, 404);
    // stored outside the repository, in the pool dir
    assert.ok(fs.existsSync(path.join(s.dir, "pool", "visitor-challenges", `${ch.c.id}.json`)));
    // bad bodies
    assert.equal((await s.post("/api/challenges", { challenge_b64: ch.bytes.toString("base64") })).status, 400);
    assert.equal((await s.post("/api/challenges", { challenge_b64: "!!!", signature: ch.sig })).status, 400);
    assert.equal((await s.post("/api/challenges", "x".repeat(20000))).status, 413);
    const demoSigned = makeChallenge(demo, { pubkey: demo.pubkey });
    const dr = await publish(s, demoSigned);
    assert.equal(dr.status, 400);
    assert.match((await dr.json()).error, /demo maintainer key/);
  } finally {
    s.close();
  }
});

test("v2 API: publishing is rate limited per address", async () => {
  const s = await server({ PROOFDESK_CHALLENGES_PER_IP_HOUR: "2" });
  try {
    const k = visitorKey();
    assert.equal((await publish(s, makeChallenge(k))).status, 201);
    assert.equal((await publish(s, makeChallenge(k))).status, 201);
    assert.equal((await publish(s, makeChallenge(k))).status, 429);
  } finally {
    s.close();
  }
});

test("v2 API: jobs, the worker routes, and an offer written atomically", async () => {
  const token = "w".repeat(32);
  const s = await server({ PROOFDESK_WORKER_TOKEN: token, PROOFDESK_JOBS_PER_IP_HOUR: "4" });
  try {
    const auth = { authorization: `Bearer ${token}` };
    const k = visitorKey();
    const ch = makeChallenge(k, { program: "molecule-117", price: 300000000 });
    assert.equal((await publish(s, ch)).status, 201);
    const input = { buffer_hex: "10000000 0c000000 64000000 00000000" };
    assert.equal((await s.post("/api/jobs", { challenge_id: ch.c.id, input }, { "content-type": "application/json" })).status, 403);
    assert.equal((await s.post("/api/jobs", { challenge_id: ch.c.id, input: { format: "%Y", text: "1" } })).status, 400, "wrong shape for the program");
    assert.equal((await s.post("/api/jobs", { challenge_id: "nope-u0000000000000000", input })).status, 404);
    assert.equal((await s.post("/api/jobs", { challenge_id: ch.c.id, input: { buffer_hex: "ab".repeat(4500) } })).status, 413, "over 8 KB body");
    const r = await s.post("/api/jobs", { challenge_id: ch.c.id, input });
    assert.equal(r.status, 201);
    const { job_id } = await r.json();
    let v = await (await s.get(`/api/jobs/${job_id}`)).json();
    assert.equal(v.status, "queued");
    assert.equal(v.position, 1);
    assert.equal(v.prover_online, false, "no worker has polled yet");
    assert.equal((await (await s.get("/api/prover")).json()).online, false);
    // worker routes need the token
    assert.equal((await s.get("/api/worker/next")).status, 404);
    assert.equal((await s.get("/api/worker/next", { authorization: "Bearer " + "x".repeat(32) })).status, 404);
    const taken = await (await s.get("/api/worker/next", auth)).json();
    assert.deepEqual(Object.keys(taken).sort(), ["challenge_b64", "challenge_id", "input", "job_id", "signature"]);
    assert.ok(Buffer.from(taken.challenge_b64, "base64").equals(ch.bytes));
    assert.equal(taken.signature, ch.sig);
    assert.deepEqual(taken.input, input);
    assert.equal((await s.get("/api/worker/next", auth)).status, 204);
    assert.equal((await (await s.get("/api/prover")).json()).online, true);
    v = await (await s.get(`/api/jobs/${job_id}`)).json();
    assert.equal(v.status, "proving");
    // a finished proof: the server checks every field and the invoice through the hub
    const offerId = `${ch.c.id}-${"a1".repeat(8)}`;
    s.invoices.set("fibt1" + "q".repeat(40), { currency: "Fibt", amount: "0x" + (300000000).toString(16), data: { payment_hash: "0x" + "ab".repeat(32), attrs: [{ hash_algorithm: "sha256" }, { payee_public_key: s.researcher }] } });
    s.invoices.set("fibt1" + "w".repeat(40), { currency: "Fibt", amount: "0x" + (100000000).toString(16), data: { payment_hash: "0x" + "ab".repeat(32), attrs: [{ hash_algorithm: "sha256" }, { payee_public_key: s.researcher }] } });
    const good = { offer_id: offerId, receipt_b64: Buffer.from("receipt bytes").toString("base64"), invoice: "fibt1" + "q".repeat(40), meta: { challenge_id: ch.c.id, payee: s.researcher } };
    const done = (body) => s.post(`/api/worker/jobs/${job_id}/done`, body, { ...auth, "content-type": "application/json" });
    const fails = async (body, re) => {
      const x = await done(body);
      assert.equal(x.status, 400, JSON.stringify(body).slice(0, 80));
      assert.match((await x.json()).error, re);
    };
    await fails({ ...good, offer_id: `chrono-1705-${"a1".repeat(8)}` }, /offer_id must be/);
    await fails({ ...good, offer_id: `${ch.c.id}-../../x` }, /offer_id must be/);
    await fails({ ...good, meta: { challenge_id: "chrono-1705", payee: s.researcher } }, /meta.challenge_id/);
    await fails({ ...good, meta: { ...good.meta, extra: 1 } }, /meta is/);
    await fails({ ...good, invoice: "fibt1" + "w".repeat(40) }, /amount/);
    await fails({ ...good, invoice: "fibt1" + "z".repeat(40) }, /cannot parse/);
    await fails({ ...good, meta: { ...good.meta, payee: "02" + "77".repeat(32) } }, /someone other/);
    await fails({ ...good, receipt_b64: "!!" }, /base64/);
    const ok = await done(good);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { offer_id: offerId });
    assert.deepEqual(fs.readdirSync(path.join(s.dir, "offers")), [offerId], "no half-written folder left");
    assert.equal(fs.readFileSync(path.join(s.dir, "offers", offerId, "receipt.bin"), "utf8"), "receipt bytes");
    v = await (await s.get(`/api/jobs/${job_id}`)).json();
    assert.deepEqual([v.status, v.offer_id, v.offer_paid], ["ready", offerId, false]);
    assert.equal((await done(good)).status, 409, "a job is finished once");
    // the new offer is for sale on the challenge
    const next = await (await s.get(`/api/offers/next?challenge=${ch.c.id}`)).json();
    assert.equal(next.offer.offer_id, offerId);
    assert.equal((await (await s.get(`/api/challenges/${ch.c.id}`)).json()).offers_open, 1);
    // a second job fails through the worker
    const { job_id: j2 } = await (await s.post("/api/jobs", { challenge_id: ch.c.id, input })).json();
    await s.get("/api/worker/next", auth);
    assert.equal((await s.post(`/api/worker/jobs/${j2}/fail`, { error: "the input does not break the rule" }, { ...auth, "content-type": "application/json" })).status, 200);
    v = await (await s.get(`/api/jobs/${j2}`)).json();
    assert.deepEqual([v.status, v.error], ["failed", "the input does not break the rule"]);
  } finally {
    s.close();
  }
});

test("v2 API: job limits: 5 per address per hour by default, 10 waiting in total, 3 per challenge", async () => {
  const s = await server({ PROOFDESK_JOBS_PER_IP_HOUR: "100", PROOFDESK_JOBS_MAX_WAITING: "4", PROOFDESK_TRUST_PROXY: "1" });
  try {
    const k = visitorKey();
    const chs = [makeChallenge(k), makeChallenge(k)];
    // different visitors, as the trusted local proxy reports them
    const from = (n) => ({ origin: s.origin, "content-type": "application/json", "x-forwarded-for": `198.51.100.${n}`, "x-forwarded-proto": "http" });
    for (const [i, ch] of chs.entries()) assert.equal((await s.post("/api/challenges", { challenge_b64: ch.bytes.toString("base64"), signature: ch.sig }, from(200 + i))).status, 201);
    const input = { format: "%Y-%m-%dT%H:%M:%S%.3fZ", text: "2025-06-03T13:48:36.1234Z" }; // breaks the rule
    const job = (ch, n) => s.post("/api/jobs", { challenge_id: ch.c.id, input }, from(n));
    for (let i = 1; i <= 3; i++) assert.equal((await job(chs[0], i)).status, 201);
    assert.equal((await job(chs[0], 4)).status, 429, "a 4th job in progress on one challenge");
    assert.equal((await job(chs[1], 5)).status, 201);
    const full = await job(chs[1], 6);
    assert.equal(full.status, 503);
    assert.match((await full.json()).error, /queue is full/, "a deliberate 503 says why");
  } finally {
    s.close();
  }
  const d = await server();
  try {
    const k = visitorKey();
    const ch = makeChallenge(k);
    await publish(d, ch);
    const input = { format: "%Y-%m-%dT%H:%M:%S%.3fZ", text: "2025-06-03T13:48:36.1234Z" };
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await d.post("/api/jobs", { challenge_id: ch.c.id, input })).status);
    assert.deepEqual(codes, [201, 429, 429], "one active job per address");
  } finally {
    d.close();
  }
});

test("v2: a visitor challenge uses its program's fix file", async () => {
  const { Catalog } = await import("../../server/offers.mjs");
  const cat = new Catalog({ challengesDir: path.join(repo, "challenges"), offersDir: tmp(), consumedFile: path.join(os.tmpdir(), "none.json"), hub: {}, maintainerPubkey: demo.pubkey });
  assert.equal(cat.fixFor(`chrono-1705-u${"ab".repeat(8)}`).fixed_rev, stock("chrono-1705") && JSON.parse(fs.readFileSync(path.join(repo, "challenges", "chrono-1705.fix.json"), "utf8")).fixed_rev);
  assert.equal(cat.fixFor("../x"), null);
  fs.rmSync(cat.offersDir, { recursive: true, force: true });
});
