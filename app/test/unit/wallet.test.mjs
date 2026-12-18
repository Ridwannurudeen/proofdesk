// Wallet-funded channels (web/js/wallet.js). The stand-in wallet is CCC's private-key signer
// with a random key, over a testnet client whose cells come from its in-memory cache: nothing
// here reaches a network.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { ccc } from "@ckb-ccc/core";
import { cccA } from "@ckb-ccc/core/advanced";
import { TESTNET_FUNDING_LOCK_CODE_HASH } from "../../server/operator.mjs";
import { FUNDING_SHANNONS, MAX_FEE, txFromJson, scriptJson, walletFacts, lockCellDeps, checkWalletFunding, signWalletFunding } from "../../web/js/wallet.js";

const CKB = 100000000n;
const client = new ccc.ClientPublicTestnet({ url: "http://127.0.0.1:9/" });
const wallet = new ccc.SignerCkbPrivateKey(client, "0x" + crypto.randomBytes(32).toString("hex"));
const lock = (await wallet.getRecommendedAddressObj()).script;
const hubLock = ccc.Script.from({ ...lock, args: "0x" + "bb".repeat(20) });
const fundingLock = ccc.Script.from({ codeHash: TESTNET_FUNDING_LOCK_CODE_HASH, hashType: "type", args: "0x" + "cc".repeat(20) });
const someType = ccc.Script.from({ codeHash: "0x" + "dd".repeat(32), hashType: "type", args: "0x01" });
const secpDep = (await client.getKnownScript(ccc.KnownScript.Secp256k1Blake160)).cellDeps[0].cellDep;
const amount = FUNDING_SHANNONS;

// A Fiber-shaped funding tx: one wallet input, one hub input, the funding output, change back to
// each side and a 0.5 CKB fee. Inputs are recorded in the client's cache, as the chain would hold them.
async function fundingJson({ walletIn = 400n * CKB, walletType = null, walletData = "0x", fund = amount, change = null, hubChange = 100n * CKB, deps = [secpDep] } = {}) {
  const fee = CKB / 2n;
  const cells = [
    { outPoint: { txHash: "0x" + crypto.randomBytes(32).toString("hex"), index: 0 }, cellOutput: { lock, capacity: walletIn, type: walletType }, outputData: walletData },
    { outPoint: { txHash: "0x" + crypto.randomBytes(32).toString("hex"), index: 0 }, cellOutput: { lock: hubLock, capacity: 200n * CKB }, outputData: "0x" },
  ];
  await client.cache.recordCells(cells);
  const tx = ccc.Transaction.from({
    cellDeps: deps,
    inputs: cells.map((c) => ({ previousOutput: c.outPoint })),
    outputs: [
      { lock: fundingLock, capacity: fund + 100n * CKB },
      { lock, capacity: change ?? walletIn - fund - fee },
      { lock: hubLock, capacity: hubChange },
    ],
    outputsData: ["0x", "0x", "0x"],
  });
  return cccA.JsonRpcTransformers.transactionFrom(tx);
}

test("wallet funding: Fiber's JSON transaction converts to the same CCC transaction", async () => {
  const json = await fundingJson();
  assert.equal(json.cell_deps[0].dep_type, "dep_group");
  assert.equal(txFromJson(ccc, json).hash(), cccA.JsonRpcTransformers.transactionTo(json).hash());
  assert.throws(() => txFromJson(ccc, { ...json, cell_deps: [{ ...json.cell_deps[0], dep_type: "depgroup" }] }), /unknown cell dep type/);
  assert.deepEqual(scriptJson(lock), { code_hash: lock.codeHash, hash_type: "type", args: lock.args });
});

test("wallet funding: the money rule refuses typed or data cells, overspends and leaks to others", async () => {
  const resolved = async (o) => {
    const tx = txFromJson(ccc, await fundingJson(o));
    await Promise.all(tx.inputs.map((i) => i.completeExtraInfos(client)));
    return tx;
  };
  const check = async (o, extra = {}) => checkWalletFunding(await resolved(o), { lock, amount, fundingCodeHash: TESTNET_FUNDING_LOCK_CODE_HASH, ...extra });
  assert.deepEqual(await check({}), { spent: amount + CKB / 2n, fee: CKB / 2n });
  await assert.rejects(check({ walletType: someType }), /type script/);
  await assert.rejects(check({ walletData: "0x01" }), /carries data/);
  await assert.rejects(check({ fund: amount + 50n * CKB }), /more than the/);
  await assert.rejects(check({ hubChange: 250n * CKB, change: 400n * CKB - amount - CKB / 2n - 150n * CKB }), /other parties' outputs exceed/);
  await assert.rejects(check({ change: 100n * CKB }), /over the limit/);
  await assert.rejects(check({}, { fundingCodeHash: "0x" + "ee".repeat(32) }), /exactly one Fiber funding output, found 0/);
  await assert.rejects(check({}, { lock: ccc.Script.from({ ...lock, args: "0x" + "99".repeat(20) }) }), /no wallet inputs/);
});

test("wallet funding: the stand-in wallet signs only witnesses and Fiber's JSON comes back otherwise unchanged", async () => {
  const json = await fundingJson();
  const signed = await signWalletFunding(ccc, wallet, json, { lock, amount, fundingCodeHash: TESTNET_FUNDING_LOCK_CODE_HASH });
  assert.deepEqual({ ...signed, witnesses: json.witnesses }, json);
  const tx = txFromJson(ccc, signed);
  assert.equal(tx.hash(), txFromJson(ccc, json).hash());
  assert.equal(ccc.bytesFrom(tx.getWitnessArgsAt(0).lock).length, 65);
  // A tx without the lock's cell dep would be changed by the wallet: nothing is signed.
  await assert.rejects(signWalletFunding(ccc, wallet, await fundingJson({ deps: [] }), { lock, amount, fundingCodeHash: TESTNET_FUNDING_LOCK_CODE_HASH }), /would change the funding transaction/);
  // A wallet that hands back another transaction is refused.
  const swapper = { client, prepareTransaction: (t) => wallet.prepareTransaction(t), signOnlyTransaction: async (t) => ccc.Transaction.from({ ...t, outputs: t.outputs.slice(1), outputsData: t.outputsData.slice(1) }) };
  await assert.rejects(signWalletFunding(ccc, swapper, await fundingJson(), { lock, amount, fundingCodeHash: TESTNET_FUNDING_LOCK_CODE_HASH }), /returned a different transaction/);
});

test("wallet funding: cell deps come from the wallet's own signer, none for the plain lock", async () => {
  assert.equal(await lockCellDeps(ccc, wallet, lock), undefined);
  const custom = ccc.Script.from({ codeHash: "0x" + "ab".repeat(32), hashType: "type", args: "0x01" });
  const dep = { outPoint: { txHash: "0x" + "12".repeat(32), index: 3 }, depType: "code" };
  const fake = {
    client: { getKnownScript: (s) => client.getKnownScript(s), async *findCellsByLock() { yield { outPoint: { txHash: "0x" + "34".repeat(32), index: 0 } }; } },
    prepareTransaction: async (t) => { const tx = ccc.Transaction.from(t); tx.addCellDeps(secpDep, dep); return tx; },
  };
  assert.deepEqual(await lockCellDeps(ccc, fake, custom), [
    { dep_type: "dep_group", out_point: { tx_hash: secpDep.outPoint.txHash, index: "0x0" } },
    { dep_type: "code", out_point: { tx_hash: dep.outPoint.txHash, index: "0x3" } },
  ]);
  const empty = { ...fake, client: { ...fake.client, async *findCellsByLock() {} } };
  await assert.rejects(lockCellDeps(ccc, empty, custom), /no CKB cells/);
});

test("wallet funding: the amount needed covers the channel, a change cell and the fee cap", async () => {
  const signer = { getRecommendedAddressObj: () => wallet.getRecommendedAddressObj(), getRecommendedAddress: () => wallet.getRecommendedAddress(), client: { getBalance: async () => 500n * CKB } };
  const facts = await walletFacts(ccc, signer);
  assert.equal(facts.needed, FUNDING_SHANNONS + 61n * CKB + MAX_FEE);
  assert.equal(facts.balance, 500n * CKB);
  assert.ok(facts.address.startsWith("ckt1"));
  assert.ok(facts.lock.eq(lock));
});
