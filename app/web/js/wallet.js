// Funding a payment channel from the visitor's own CKB testnet wallet instead of the operator.
// The open is the pool fill tool's (openChannelWithExternalFunding), with the wallet's lock as
// the funding and shutdown script; the wallet signs its own inputs. `ccc` is passed in (the
// page's /vendor/ccc.js bundle, or @ckb-ccc/core in Node), so the page, the tests and
// tools/wallet-fund-check.mjs run this same code.

const CKB = 100000000n;

// The hub auto-accepts channels of at least 100 CKB and keeps a 100 CKB reserve on the opener's
// side (measured on pool channels: 300 CKB funded, 200 CKB spendable). 200 CKB leaves about
// 100 CKB to spend, far above a 1 CKB bounty plus its routing fee cap.
export const FUNDING_SHANNONS = 200n * CKB;
export const MAX_FEE = CKB;

const reject = (msg) => Object.assign(new Error(msg), { refused: true });

const scriptFrom = (s) => ({ codeHash: s.code_hash, hashType: s.hash_type, args: s.args });
const outPointFrom = (p) => ({ txHash: p.tx_hash, index: p.index });
const DEP_TYPES = { code: "code", dep_group: "depGroup" };

function depTypeFrom(t) {
  const depType = DEP_TYPES[t];
  if (!depType) throw reject(`unknown cell dep type ${t}`);
  return depType;
}

export const scriptJson = (s) => ({ code_hash: s.codeHash, hash_type: s.hashType, args: s.args });

// Fiber's CKB JSON-RPC transaction as a ccc.Transaction.
export function txFromJson(ccc, json) {
  return ccc.Transaction.from({
    version: json.version,
    cellDeps: json.cell_deps.map((d) => ({ outPoint: outPointFrom(d.out_point), depType: depTypeFrom(d.dep_type) })),
    headerDeps: json.header_deps,
    inputs: json.inputs.map((i) => ({ previousOutput: outPointFrom(i.previous_output), since: i.since })),
    outputs: json.outputs.map((o) => ({ capacity: o.capacity, lock: scriptFrom(o.lock), type: o.type ? scriptFrom(o.type) : null })),
    outputsData: json.outputs_data,
    witnesses: json.witnesses,
  });
}

// What the page shows before anything is signed: the wallet's lock and address, its plain CKB
// balance and what this funding needs (the channel, a change cell for this lock, the fee cap).
export async function walletFacts(ccc, signer) {
  const { script: lock } = await signer.getRecommendedAddressObj();
  const address = await signer.getRecommendedAddress();
  const balance = await signer.client.getBalance([lock]);
  const change = BigInt(ccc.CellOutput.from({ capacity: 0, lock }).occupiedSize) * CKB;
  return { lock, address, balance, needed: FUNDING_SHANNONS + change + MAX_FEE };
}

// Cell deps Fiber needs to spend this lock. The plain secp256k1 lock needs none: Fiber adds it,
// and the pool path passes none. For any other lock the wallet's own signer says: it prepares
// a probe transaction spending one of its cells, and the cell deps it adds are the answer.
export async function lockCellDeps(ccc, signer, lock) {
  const secp = await signer.client.getKnownScript(ccc.KnownScript.Secp256k1Blake160);
  if (lock.codeHash === secp.codeHash && lock.hashType === secp.hashType) return undefined;
  for await (const cell of signer.client.findCellsByLock(lock, null, false, "asc", 1)) {
    const probe = await signer.prepareTransaction(ccc.Transaction.from({ inputs: [{ previousOutput: cell.outPoint }] }));
    return probe.cellDeps.map((d) => ({
      dep_type: d.depType === "depGroup" ? "dep_group" : "code",
      out_point: { tx_hash: d.outPoint.txHash, index: ccc.numToHex(d.outPoint.index) },
    }));
  }
  throw reject("the wallet has no CKB cells on testnet");
}

// The pool's money rule (server/operator.mjs checkFunding) from the wallet's side. `tx` has
// resolved inputs; `fundingCodeHash` is the FundingLock of the node's own Fiber config. The
// wallet's net spend, walletIn - walletOut = amount + fee + (otherOut - otherIn), may not pass
// `amount` plus the fee, and no typed or data-carrying wallet cell (a token, a DAO deposit) may
// be spent as plain CKB.
export function checkWalletFunding(tx, { lock, amount, fundingCodeHash, maxFee = MAX_FEE }) {
  const mine = (s) => s.eq(lock);
  let walletIn = 0n;
  let otherIn = 0n;
  for (const input of tx.inputs) {
    if (!input.cellOutput) throw reject("an input is not resolved");
    if (!mine(input.cellOutput.lock)) {
      otherIn += input.cellOutput.capacity;
      continue;
    }
    if (input.cellOutput.type) throw reject("a wallet input has a type script (a token or a deposit); it is not spent as plain CKB");
    if ((input.outputData ?? "0x") !== "0x") throw reject("a wallet input carries data; it is not spent as plain CKB");
    walletIn += input.cellOutput.capacity;
  }
  if (walletIn === 0n) throw reject("no wallet inputs to sign");

  let walletOut = 0n;
  let otherOut = 0n;
  let fundOut = 0n;
  const funding = [];
  tx.outputs.forEach((out, i) => {
    const data = tx.outputsData[i] ?? "0x";
    if (mine(out.lock)) {
      if (out.type) throw reject("an output to the wallet has a type script");
      if (data !== "0x") throw reject("an output to the wallet carries data");
      walletOut += out.capacity;
    } else if (out.lock.codeHash === fundingCodeHash && out.lock.hashType === "type") {
      funding.push({ out, data });
      fundOut += out.capacity;
    } else {
      otherOut += out.capacity;
    }
  });
  if (funding.length !== 1) throw reject(`a channel funding must have exactly one Fiber funding output, found ${funding.length}`);
  if (funding[0].out.type || funding[0].data !== "0x") throw reject("the funding output must be plain CKB (no type script, no data)");
  if (otherOut > otherIn) throw reject("other parties' outputs exceed their inputs: wallet CKB would leave to them");

  const fee = walletIn + otherIn - walletOut - otherOut - fundOut;
  if (fee < 0n) throw reject("outputs exceed inputs");
  if (fee > maxFee) throw reject(`fee of ${fee} shannons is over the limit of ${maxFee}`);
  const spent = walletIn - walletOut;
  if (spent > amount + fee) throw reject(`the wallet would spend ${spent} shannons, more than the ${amount} asked for plus the fee`);
  return { spent, fee };
}

// Checks Fiber's unsigned funding tx and has the wallet sign it. The transaction may not change
// apart from witnesses (Fiber refuses anything else): its hash is compared before and after the
// wallet prepares and signs it. Returns Fiber's exact JSON with only the witnesses replaced.
export async function signWalletFunding(ccc, signer, json, { lock, amount, fundingCodeHash }) {
  const tx = txFromJson(ccc, json);
  await Promise.all(tx.inputs.map((i) => i.completeExtraInfos(signer.client)));
  checkWalletFunding(tx, { lock, amount, fundingCodeHash });
  const hash = tx.hash();
  const prepared = await signer.prepareTransaction(tx);
  if (prepared.hash() !== hash) throw reject("the wallet would change the funding transaction; nothing was signed");
  const signed = await signer.signOnlyTransaction(prepared);
  if (signed.hash() !== hash) throw reject("the wallet returned a different transaction; it was not submitted");
  return { ...json, witnesses: signed.witnesses };
}
