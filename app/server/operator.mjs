// The operator pays for visitors' channels. This module signs only the operator's own
// inputs of a channel funding transaction, after checking that the transaction is a plain
// CKB channel funding with a bounded cost to the operator. It is used only by the pool fill
// tool, on a loopback-only server; the public server never loads the operator key.
//
// The visitor's browser node is the visitor's: whatever shutdown script or close the node
// asks for, a hostile visitor can keep the sponsored CKB of one channel. These checks, the
// per-channel cap, the total cap and the rate limit bound that loss; nothing on the
// browser side is relied on.
import { ccc } from "@ckb-ccc/core";
import { cccA } from "@ckb-ccc/core/advanced";
import crypto from "node:crypto";
import fs from "node:fs";

// Fiber's FundingLock on testnet (fiber-scripts deployment/testnet, 2025-02-28).
export const TESTNET_FUNDING_LOCK_CODE_HASH = "0x6c67887fe201ee0c7853f1682c0b77c0e6214044c156c7558269390a8afa6d7c";

const reject = (msg) => Object.assign(new Error(msg), { status: 400 });

// `tx` is a ccc.Transaction whose inputs carry cellOutput and outputData (as set by
// completeExtraInfos). Returns {sponsored} in shannons, or throws.
//
// Money rule: other parties' outputs (anything not the operator's and not the funding
// output) may not exceed other parties' inputs. Then the operator's net spend,
// opIn - opOut = funding + fee + (otherOut - otherIn), is at most funding + fee: nothing of
// the operator's can leave except into the one funding output, the fee and change back.
// The sponsorship must be positive (a tx the operator does not pay for is refused, so the
// ledger total can never go down), and the fee is capped.
export function checkFunding(tx, { operatorLock, fundingCodeHash, maxSponsor, maxFee = 100000000n }) {
  const mine = (lock) => ccc.Script.from(lock).eq(operatorLock);
  let opIn = 0n;
  let otherIn = 0n;
  for (const input of tx.inputs) {
    if (!input.cellOutput) throw reject("an input is not resolved");
    if (!mine(input.cellOutput.lock)) {
      otherIn += input.cellOutput.capacity;
      continue;
    }
    if (input.cellOutput.type) throw reject("an operator input has a type script");
    if ((input.outputData ?? "0x") !== "0x") throw reject("an operator input carries data");
    opIn += input.cellOutput.capacity;
  }
  if (opIn === 0n) throw reject("no operator inputs to sign");

  let opOut = 0n;
  let otherOut = 0n;
  let fundOut = 0n;
  const funding = [];
  tx.outputs.forEach((out, i) => {
    const data = tx.outputsData[i] ?? "0x";
    if (mine(out.lock)) {
      if (out.type) throw reject("an output to the operator has a type script");
      if (data !== "0x") throw reject("an output to the operator carries data");
      opOut += out.capacity;
    } else if (out.lock.codeHash === fundingCodeHash && out.lock.hashType === "type") {
      funding.push({ out, data });
      fundOut += out.capacity;
    } else {
      otherOut += out.capacity;
    }
  });
  if (funding.length !== 1) throw reject(`a channel funding must have exactly one Fiber funding output, found ${funding.length}`);
  if (funding[0].out.type || funding[0].data !== "0x") throw reject("the funding output must be plain CKB (no type script, no data)");
  if (otherOut > otherIn) throw reject(`other parties' outputs (${otherOut}) exceed their inputs (${otherIn}): operator money would leave to them`);

  const fee = opIn + otherIn - opOut - otherOut - fundOut;
  if (fee < 0n) throw reject("outputs exceed inputs");
  if (fee > maxFee) throw reject(`fee of ${fee} shannons is over the limit of ${maxFee}`);
  const sponsored = opIn - opOut;
  if (sponsored <= 0n) throw reject("the operator does not pay for this channel; nothing to sign");
  if (sponsored > maxSponsor) throw reject(`sponsorship of ${sponsored} shannons is over the per-channel limit of ${maxSponsor}`);
  return { sponsored, fee };
}

// Total spend cap and rate limit, kept in a file so a restart does not reset them. Writers
// (several slots, several processes) take an exclusive lock file around read-modify-write.
export class SponsorLedger {
  constructor({ file, totalCap, perHour, lockWaitMs = 5000 }) {
    this.file = file;
    this.totalCap = totalCap;
    this.perHour = perHour;
    this.lockWaitMs = lockWaitMs;
  }

  read() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return { total: BigInt(j.total), times: j.times };
    } catch (e) {
      if (e.code === "ENOENT") return { total: 0n, times: [] };
      throw e;
    }
  }

  withLock(fn) {
    const lock = `${this.file}.lock`;
    const end = Date.now() + this.lockWaitMs;
    let fd;
    for (;;) {
      try {
        fd = fs.openSync(lock, "wx");
        break;
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
        if (Date.now() >= end) throw new Error(`sponsor ledger is locked (${lock}); if no filler is running, remove that file`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
    try {
      fs.writeSync(fd, String(process.pid));
      return fn();
    } finally {
      fs.closeSync(fd);
      fs.rmSync(lock, { force: true });
    }
  }

  // Records the spend before the signature is given; a tx that is never sent still counts.
  authorize(amount, now = Date.now()) {
    if (typeof amount !== "bigint" || amount <= 0n) throw reject("a sponsorship must be a positive amount");
    return this.withLock(() => {
      const l = this.read();
      const recent = l.times.filter((t) => now - t < 3600000);
      if (recent.length >= this.perHour) throw Object.assign(new Error(`rate limit: ${this.perHour} sponsored channels per hour`), { status: 429 });
      if (l.total + amount > this.totalCap) throw reject(`total sponsorship cap of ${this.totalCap} shannons reached (spent ${l.total})`);
      const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ total: (l.total + amount).toString(), times: [...recent, now] }), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    });
  }
}

export class Operator {
  constructor({ keyFile, ckbRpc, maxSlot, maxSponsorCkb, fundingCodeHash = TESTNET_FUNDING_LOCK_CODE_HASH, ledger }) {
    this.client = new ccc.ClientPublicTestnet({ url: ckbRpc });
    this.maxSlot = maxSlot;
    this.maxSponsor = maxSponsorCkb * 100000000n;
    this.fundingCodeHash = fundingCodeHash;
    this.ledger = ledger;
    const key = fs.readFileSync(keyFile, "utf8").trim();
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error("operator key file must hold 64 hex characters");
    this.key = key;
    this.slots = new Map();
  }

  // Slot 0 is the operator key; slot n > 0 is a sub-key derived from it. Concurrent opens
  // use separate slots so they never choose the same cell.
  async slot(n) {
    const s = Number(n ?? 0);
    if (!Number.isInteger(s) || s < 0 || s > this.maxSlot) throw reject("bad slot");
    if (!this.slots.has(s)) {
      const k = s === 0 ? this.key : crypto.createHash("sha256").update(`${this.key}:${s}`).digest("hex");
      const signer = new ccc.SignerCkbPrivateKey(this.client, k);
      this.slots.set(s, { signer, lock: (await signer.getRecommendedAddressObj()).script });
    }
    return this.slots.get(s);
  }

  async lockJson(n) {
    return cccA.JsonRpcTransformers.scriptFrom((await this.slot(n)).lock);
  }

  async signFunding(json, n) {
    const { signer, lock } = await this.slot(n);
    const tx = cccA.JsonRpcTransformers.transactionTo(json);
    await Promise.all(tx.inputs.map((i) => i.completeExtraInfos(this.client)));
    const { sponsored } = checkFunding(tx, { operatorLock: lock, fundingCodeHash: this.fundingCodeHash, maxSponsor: this.maxSponsor });
    this.ledger.authorize(sponsored);
    await tx.prepareSighashAllWitness(lock, 65, this.client);
    const signed = await signer.signOnlyTransaction(tx);
    // Hand back the caller's exact JSON with only the witnesses replaced.
    return { ...json, witnesses: cccA.JsonRpcTransformers.transactionFrom(signed).witnesses };
  }
}
