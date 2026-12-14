// Review 4 (neon-review-4.md) and the three screen findings. Each test failed before its fix.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../server/config.mjs";
import { canonicalBytes, VisitorStore } from "../../server/visitor.mjs";
import { loadKey, sign } from "../../../challenges/sign.mjs";
import * as purchases from "../../web/js/purchases.js";
import { checkChallenge } from "../../web/js/checks.js";

const repo = path.resolve(import.meta.dirname, "..", "..", "..");
const stock = (id) => JSON.parse(fs.readFileSync(path.join(repo, "challenges", `${id}.json`), "utf8"));
const DAY = 86400000;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-r4-"));
const key = () => {
  const d = crypto.randomBytes(32).toString("hex");
  return { hex: d, ...loadKey(d) };
};
const demo = key();
const EXAMPLE = { "chrono-1705": { format: "%Y-%m-%dT%H:%M:%S%.3fZ", text: "2025-06-03T13:48:36.1234Z" }, "molecule-117": { buffer_hex: "10000000 0c000000 64000000 00000000" } };
const GOOD = { "chrono-1705": { format: "%Y-%m-%dT%H:%M:%S%.3fZ", text: "2025-06-03T13:48:36.123Z" } };

function challenge(k, over = {}) {
  const p = over.program ?? "chrono-1705";
  const s = stock(p);
  const c = { id: `${p}-u${crypto.randomBytes(8).toString("hex")}`, title: s.title, repo: s.repo, old_rev: s.old_rev, rule: s.rule, image_id: s.image_id, price_shannons: 100000000, network: "testnet", maintainer_pubkey: k.pubkey, expires_at: new Date(Date.now() + (over.days ?? 3) * DAY).toISOString(), ...over.fields };
  if (over.id) c.id = over.id;
  const bytes = canonicalBytes(c);
  return { c, bytes, sig: sign(bytes, k.key) };
}

async function app(env = {}) {
  const dir = tmp();
  const researcher = "03" + "96".repeat(32);
  const invoices = new Map();
  const hub = http.createServer(async (req, res) => {
    let b = "";
    for await (const c of req) b += c;
    const { method, params } = JSON.parse(b);
    if (method === "node_info") return res.end(JSON.stringify({ result: { pubkey: "02" + "11".repeat(32), tlc_fee_proportional_millionths: "0x3e8" } }));
    if (method === "parse_invoice" && invoices.has(params[0].invoice)) {
      if (app.slowParse) await new Promise((r) => setTimeout(r, app.slowParse));
      return res.end(JSON.stringify({ result: { invoice: invoices.get(params[0].invoice) } }));
    }
    res.end(JSON.stringify({ error: { message: "cannot parse" } }));
  });
  await new Promise((r) => hub.listen(0, "127.0.0.1", r));
  fs.writeFileSync(path.join(dir, "m.key"), demo.hex);
  const cdir = path.join(dir, "challenges");
  fs.mkdirSync(cdir);
  for (const id of ["molecule-117", "chrono-1705"]) {
    const bytes = canonicalBytes({ ...stock(id), maintainer_pubkey: demo.pubkey });
    fs.writeFileSync(path.join(cdir, `${id}.json`), bytes);
    fs.writeFileSync(path.join(cdir, `${id}.sig`), sign(bytes, demo.key) + "\n");
    fs.copyFileSync(path.join(repo, "challenges", `${id}.fix.json`), path.join(cdir, `${id}.fix.json`));
  }
  const { createApp } = await import("../../server/index.mjs");
  const token = "t".repeat(32);
  const cfg = loadConfig({ PROOFDESK_HUB_WS: "/ip4/127.0.0.1/tcp/1/ws/p2p/Qm", PROOFDESK_HUB_RPC: `http://127.0.0.1:${hub.address().port}`, PROOFDESK_MAINTAINER_KEY_FILE: path.join(dir, "m.key"), PROOFDESK_POOL_DIR: path.join(dir, "pool"), PROOFDESK_CHALLENGES_DIR: cdir, PROOFDESK_OFFERS_DIR: path.join(dir, "offers"), PROOFDESK_WORKER_TOKEN: token, PROOFDESK_JOBS_PER_IP_HOUR: "100", ...env });
  const made = await createApp(cfg);
  await new Promise((r) => made.server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${made.server.address().port}`;
  const same = { origin, "content-type": "application/json" };
  const auth = { authorization: `Bearer ${token}` };
  const s = {
    dir,
    origin,
    researcher,
    invoices,
    made,
    post: (p, body, headers = same) => fetch(origin + p, { method: "POST", headers, body: JSON.stringify(body) }),
    get: (p, headers = {}) => fetch(origin + p, { headers }),
    publish: (ch) => s.post("/api/challenges", { challenge_b64: ch.bytes.toString("base64"), signature: ch.sig }),
    job: (ch, input = EXAMPLE[ch.c.id.split("-u")[0]], headers = same) => s.post("/api/jobs", { challenge_id: ch.c.id, input }, headers),
    take: () => fetch(origin + "/api/worker/next", { headers: auth }),
    done: (jobId, body) => fetch(`${origin}/api/worker/jobs/${jobId}/done`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body) }),
    fail: (jobId, error) => fetch(`${origin}/api/worker/jobs/${jobId}/fail`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ error }) }),
    // a worker-made offer for `ch`, accepted by the server (invoice known to the stand-in hub)
    async offer(ch) {
      const r = await s.job(ch);
      assert.equal(r.status, 201, await r.clone().text());
      const t = await (await s.take()).json();
      const inv = "fibt1" + crypto.randomBytes(20).toString("hex").replace(/[^a-z0-9]/g, "a");
      const k = crypto.randomBytes(32);
      invoices.set(inv, { currency: "Fibt", amount: "0x" + BigInt(ch.c.price_shannons).toString(16), data: { payment_hash: "0x" + crypto.createHash("sha256").update(k).digest("hex"), attrs: [{ hash_algorithm: "sha256" }, { payee_public_key: researcher }] } });
      const offerId = `${ch.c.id}-${crypto.randomBytes(8).toString("hex")}`;
      const d = await s.done(t.job_id, { offer_id: offerId, receipt_b64: crypto.randomBytes(40).toString("base64"), invoice: inv, meta: { challenge_id: ch.c.id, payee: researcher } });
      return { status: d.status, offerId, k: k.toString("hex"), jobId: t.job_id, body: await d.json() };
    },
    close() {
      made.server.closeAllConnections();
      made.server.close();
      hub.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return s;
}

// ---------- 1: the key follows the challenge id ----------

test("r4-1: keyFor follows the challenge id, never the file's key", async () => {
  const { keyFor } = await import("../../web/js/keys.js");
  const d = { privkey: "d".repeat(64), pubkey: "02" + "dd".repeat(32) };
  const m = { privkey: "e".repeat(64), pubkey: "03" + "ee".repeat(32) };
  const vid = `chrono-1705-u${"ab".repeat(8)}`;
  assert.equal(keyFor("chrono-1705", d, m).pubkey, d.pubkey, "stock id: the demo key");
  assert.equal(keyFor(vid, d, m).pubkey, m.pubkey, "visitor id: your key");
  const none = keyFor(vid, d, null);
  assert.equal(none.held, false);
  assert.equal(none.pubkey, null, "a visitor id never falls back to the demo key");
  assert.equal(none.privkey, null);
});

test("r4-1: a visitor challenge without expires_at fails the buyer check", () => {
  const vid = `chrono-1705-u${"ab".repeat(8)}`;
  const rows = checkChallenge({ id: vid, network: "testnet" }, vid);
  const r = rows.find((x) => x.id === "challenge_expiry");
  assert.ok(r, "an expiry row must be there for a visitor id");
  assert.equal(r.ok, false);
});

// ---------- 2: expiry while paying ----------

test("r4-2: a challenge with under 5 minutes left cannot be paid", () => {
  const vid = `chrono-1705-u${"ab".repeat(8)}`;
  const now = Date.now();
  const soon = checkChallenge({ id: vid, network: "testnet", expires_at: new Date(now + 60000).toISOString() }, vid, now).find((x) => x.id === "challenge_expiry");
  assert.equal(soon.ok, false);
  assert.match(soon.detail, /5 minutes/);
  const fine = checkChallenge({ id: vid, network: "testnet", expires_at: new Date(now + 3600000).toISOString() }, vid, now).find((x) => x.id === "challenge_expiry");
  assert.equal(fine.ok, true);
});

test("r4-2: a purchase keeps the exact challenge and offer it paid for", () => {
  const m = new Map();
  const s = { get length() { return m.size; }, key: (i) => [...m.keys()][i], getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  const snap = { challenge_b64: "e30K", signature: "ab".repeat(64), offer: { offer_id: "o1", meta: {}, receipt_b64: "AA==", invoice: "fibt1x" } };
  purchases.begin(s, { offer_id: "o1", challenge_id: "c1", payment_hash: "11".repeat(32), invoice: "fibt1x", route: "browser", snapshot: snap });
  assert.deepEqual(purchases.snapshot(s, "o1"), snap);
});

// ---------- 3: fulfilled needs the maintainer ----------

test("r4-3: a third party's payment does not make a challenge fulfilled; the maintainer's signature does", async () => {
  const s = await app();
  try {
    const k = key();
    const ch = challenge(k);
    assert.equal((await s.publish(ch)).status, 201);
    const o = await s.offer(ch);
    assert.equal(o.status, 200, JSON.stringify(o.body));
    // anyone who paid can settle (it releases the fix details), but that is not "fulfilled"
    assert.equal((await s.post(`/api/offers/${o.offerId}/settled`, { preimage: o.k })).status, 200);
    let sum = await (await s.get(`/api/challenges/${ch.c.id}`)).json();
    assert.equal(sum.fulfilled, false, "a payment alone must not mark it fulfilled");
    assert.equal(sum.offers_paid, 1);
    assert.equal((await s.job(ch)).status, 201, "jobs stay open");
    const statement = Buffer.from(`proofdesk/v1/fulfilled\n${ch.c.id}\n${o.offerId}\n`);
    const other = key();
    assert.equal((await s.post(`/api/challenges/${ch.c.id}/fulfilled`, { offer_id: o.offerId, signature: sign(statement, other.key) })).status, 400, "someone else's signature");
    assert.equal((await s.post(`/api/challenges/${ch.c.id}/fulfilled`, { offer_id: o.offerId, signature: sign(statement, k.key) }, { "content-type": "application/json" })).status, 403, "same-origin only");
    assert.equal((await s.post(`/api/challenges/${ch.c.id}/fulfilled`, { offer_id: o.offerId, signature: sign(statement, k.key) })).status, 200);
    sum = await (await s.get(`/api/challenges/${ch.c.id}`)).json();
    assert.equal(sum.fulfilled, true);
    assert.equal((await s.job(ch, EXAMPLE["chrono-1705"], { origin: s.origin, "content-type": "application/json", "x-forwarded-for": "1" })).status, 409, "a fulfilled challenge takes no more jobs");
  } finally {
    s.close();
  }
});

// ---------- 4: jobs ----------

test("r4-4: the server replays the input and refuses one that does not break the rule", async () => {
  const s = await app();
  try {
    const ch = challenge(key());
    await s.publish(ch);
    const r = await s.job(ch, GOOD["chrono-1705"]);
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /does not break the rule/);
  } finally {
    s.close();
  }
});

test("r4-4: one active job per address; capacity is checked before the hourly quota is used", async () => {
  const s = await app({ PROOFDESK_JOBS_PER_IP_HOUR: "2", PROOFDESK_JOBS_MAX_WAITING: "1" });
  try {
    const a = challenge(key());
    const b = challenge(key());
    await s.publish(a);
    await s.publish(b);
    assert.equal((await s.job(a)).status, 201);
    const second = await s.job(b);
    assert.equal(second.status, 429);
    assert.match((await second.json()).error, /already have a job/);
    // the queue is full for everyone now (1 waiting): refused without using the quota
    const t = await (await s.take()).json();
    await s.fail(t.job_id, "x");
    assert.equal((await s.job(b)).status, 201, "quota 2: the refused attempt above did not count");
  } finally {
    s.close();
  }
});

// ---------- 5: expired challenges, id reuse, caps ----------

test("r4-5: an expired challenge's unpaid offers and caches go, its id cannot be reused, offers are capped", async () => {
  const s = await app({ PROOFDESK_OFFERS_PER_CHALLENGE: "1" });
  try {
    const k = key();
    const ch = challenge(k);
    await s.publish(ch);
    const o = await s.offer(ch);
    assert.equal(o.status, 200);
    // a second unpaid offer for the same challenge is over the cap
    const r2 = await s.job(ch);
    assert.equal(r2.status, 409, "enough offers waiting");
    // expire it and sweep
    const store = s.made.visitors;
    const f = path.join(store.dir, `${ch.c.id}.json`);
    const c = JSON.parse(fs.readFileSync(f, "utf8"));
    c.expires_at = new Date(Date.now() - 1000).toISOString();
    fs.writeFileSync(f, canonicalBytes(c));
    s.made.sweep();
    assert.equal(fs.existsSync(path.join(s.dir, "offers", o.offerId)), false, "the unpaid offer of an expired challenge is deleted");
    assert.equal(s.made.catalog.hashes.has(o.offerId), false);
    // the same id again (a new file, new expiry, same signer): refused
    const again = challenge(k, { id: ch.c.id });
    const r = await s.publish(again);
    assert.equal(r.status, 409);
  } finally {
    s.close();
  }
});

test("r4-5: at most 3 open challenges per address", async () => {
  const s = await app({ PROOFDESK_CHALLENGES_PER_IP_HOUR: "100" });
  try {
    const k = key();
    for (let i = 0; i < 3; i++) assert.equal((await s.publish(challenge(k))).status, 201);
    const r = await s.publish(challenge(k));
    assert.equal(r.status, 429);
    assert.match((await r.json()).error, /3 open challenges/);
  } finally {
    s.close();
  }
});

test("r4-5: a fulfilled challenge no longer counts as open", () => {
  const dir = tmp();
  try {
    const store = new VisitorStore({ dir });
    const k = key();
    const add = () => {
      const ch = challenge(k);
      store.add(ch.c.id, ch.bytes, ch.sig, { client: "a", maxOpenPerClient: 1 });
      return ch.c.id;
    };
    const first = add();
    assert.throws(add, /open challenges/);
    store.setFulfilment(first, `${first}-0123456789abcdef`, "ab".repeat(64));
    assert.equal(store.openFor("a"), 0);
    add();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("r4-5: the visitor store refuses a retired id", () => {
  const dir = tmp();
  try {
    let t = Date.now();
    const store = new VisitorStore({ dir, now: () => t });
    const ch = challenge(key(), { days: 1 });
    store.add(ch.c.id, ch.bytes, ch.sig);
    t += 2 * DAY;
    assert.deepEqual(store.sweep(), [ch.c.id]);
    assert.throws(() => store.add(ch.c.id, ch.bytes, ch.sig), (e) => e.status === 409);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- 6: worker routes ----------

test("r4-6: the worker token needs the Bearer prefix", async () => {
  const s = await app();
  try {
    assert.equal((await s.get("/api/worker/next", { authorization: "t".repeat(32) })).status, 404);
    assert.equal((await s.get("/api/worker/next", { authorization: `Bearer ${"t".repeat(32)}` })).status, 204);
  } finally {
    s.close();
  }
});

test("r4-6: a job that timed out while its offer was being checked writes no offer", async () => {
  const s = await app();
  try {
    const ch = challenge(key());
    await s.publish(ch);
    assert.equal((await s.job(ch)).status, 201);
    const t = await (await s.take()).json();
    const inv = "fibt1" + "q".repeat(40);
    s.invoices.set(inv, { currency: "Fibt", amount: "0x5f5e100", data: { payment_hash: "0x" + "ab".repeat(32), attrs: [{ hash_algorithm: "sha256" }, { payee_public_key: s.researcher }] } });
    app.slowParse = 300;
    const offerId = `${ch.c.id}-${"cd".repeat(8)}`;
    const pending = s.done(t.job_id, { offer_id: offerId, receipt_b64: "cmVjZWlwdA==", invoice: inv, meta: { challenge_id: ch.c.id, payee: s.researcher } });
    // while the hub parses, the job times out
    await new Promise((r) => setTimeout(r, 50));
    const j = s.made.jobs.find(t.job_id);
    j.taken_at -= 11 * 60000;
    s.made.jobs.sweep();
    const r = await pending;
    app.slowParse = 0;
    assert.equal(r.status, 409);
    assert.equal(fs.existsSync(path.join(s.dir, "offers", offerId)), false);
  } finally {
    s.close();
  }
});

test("r4-6: a worker error is stored without file paths", async () => {
  const s = await app();
  try {
    const ch = challenge(key());
    await s.publish(ch);
    const { job_id } = await (await s.job(ch)).json();
    await s.take();
    await s.fail(job_id, "proving failed: cannot write /home/researcher/proofdesk-secrets/k/x.k.hex (staging C:\\Users\\researcher\\AppData\\Local\\Temp\\job-1)");
    const v = await (await s.get(`/api/jobs/${job_id}`)).json();
    assert.doesNotMatch(v.error, /researcher|researcher|\/home\/|C:\\/);
    assert.match(v.error, /proving failed: cannot write <path>/);
  } finally {
    s.close();
  }
});
