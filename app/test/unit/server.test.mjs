import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Pool, RateLimit } from "../../server/pool.mjs";
import { Catalog, sha256hex } from "../../server/offers.mjs";
import { wsOriginOf } from "../../server/config.mjs";

const MK = "02" + "44".repeat(32);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "proofdesk-unit-"));

test("a pool entry is handed out once", () => {
  const dir = tmp();
  try {
    fs.mkdirSync(path.join(dir, "ready"));
    fs.mkdirSync(path.join(dir, "handed"));
    const pool = new Pool(dir);
    pool.add({ channel_id: "0x1" }, { keys: "k", dbs: [] });
    pool.add({ channel_id: "0x2" }, { keys: "k2", dbs: [] });
    assert.equal(pool.count(), 2);
    const a = pool.claim();
    const b = pool.claim();
    assert.notEqual(a.id, b.id);
    assert.equal(pool.claim(), null);
    assert.equal(fs.readdirSync(path.join(dir, "handed")).length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("rate limit", () => {
  const r = new RateLimit(2, 1000);
  assert.ok(r.take("a", 0));
  assert.ok(r.take("a", 10));
  assert.equal(r.take("a", 20), false);
  assert.ok(r.take("b", 20));
  assert.ok(r.take("a", 1500));
});

test("ws multiaddr to origin", () => {
  assert.equal(wsOriginOf("/ip4/127.0.0.1/tcp/8238/ws/p2p/Qm"), "ws://127.0.0.1:8238");
  assert.equal(wsOriginOf("/dns4/hub.example.org/tcp/443/wss/p2p/Qm"), "wss://hub.example.org:443");
  assert.throws(() => wsOriginOf("/ip4/1.2.3.4/tcp/8228/p2p/Qm"));
});

test("catalog: offers, reuse, settle with the right preimage only", async () => {
  const root = tmp();
  try {
    const challengesDir = path.join(root, "challenges");
    const offersDir = path.join(root, "offers");
    fs.mkdirSync(challengesDir);
    fs.writeFileSync(path.join(challengesDir, "demo.json"), JSON.stringify({ id: "demo", price_shannons: 100, maintainer_pubkey: MK }));
    fs.writeFileSync(path.join(challengesDir, "demo.fix.json"), JSON.stringify({ fixed_rev: "e2895756" }));
    const ks = {};
    for (const id of ["a1", "a2"]) {
      const k = crypto.randomBytes(32);
      ks[id] = k.toString("hex");
      fs.mkdirSync(path.join(offersDir, id), { recursive: true });
      fs.writeFileSync(path.join(offersDir, id, "receipt.bin"), Buffer.from([1, 2, 3]));
      fs.writeFileSync(path.join(offersDir, id, "invoice.txt"), `inv-${id}\n`);
      fs.writeFileSync(path.join(offersDir, id, "meta.json"), JSON.stringify({ challenge_id: "demo", payee: "02aa" }));
      ks[`h-${id}`] = sha256hex(k);
    }
    const hub = { call: async (method, [{ invoice }]) => ({ invoice: { data: { payment_hash: "0x" + ks[`h-${invoice.slice(4)}`], attrs: [] } } }) };
    const cat = new Catalog({ challengesDir, offersDir, consumedFile: path.join(root, "consumed.json"), hub, maintainerPubkey: MK });
    assert.deepEqual(cat.challengeIds(), ["demo"]);
    assert.equal(cat.challengeBytes("demo.fix"), null);
    assert.equal(cat.challengeBytes("../x"), null);
    const first = cat.next("demo");
    assert.equal(first.offer.offer_id, "a1");
    assert.equal(first.decoy_invoice, "inv-a2");
    assert.equal(cat.next("demo").offer.offer_id, "a2", "a leased offer is skipped while another is free");
    assert.equal(cat.next("demo", ["a1"]).offer.offer_id, "a2");
    assert.equal((await cat.settle("a1", ks.a2)).status, 403);
    const ok = await cat.settle("a1", ks.a1);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.fix, { fixed_rev: "e2895756" });
    assert.equal(cat.summary("demo").offers_open, 1);
    assert.equal(cat.next("demo", ["a2"]), null);
    const reloaded = new Catalog({ challengesDir, offersDir, consumedFile: path.join(root, "consumed.json"), hub, maintainerPubkey: MK });
    assert.equal(reloaded.summary("demo").offers_open, 1, "consumed offers persist");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
