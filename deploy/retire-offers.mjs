// Withdraws offers from sale by id, with the same retire() the server's quarantine sweep uses, and
// prints what it did with each. For offers known to be tainted (a payment to their hash is held on
// a channel the hub closed) that the sweep can no longer see. Run it with the service stopped:
// the server keeps retired.json in memory and rewrites it whole.
//
//   node deploy/retire-offers.mjs <offer id> [<offer id> ...]
//
// Reads PROOFDESK_OFFERS_DIR and PROOFDESK_POOL_DIR from the service environment. Exits 1 when an
// id is not an offer on disk.
import path from "node:path";
import { loadConfig } from "../app/server/config.mjs";
import { Catalog } from "../app/server/offers.mjs";

const ids = process.argv.slice(2);
if (ids.length === 0) {
  console.error("usage: node deploy/retire-offers.mjs <offer id> [<offer id> ...]");
  process.exit(1);
}
const cfg = loadConfig();
const catalog = new Catalog({
  challengesDir: cfg.challengesDir,
  offersDir: cfg.offersDir,
  consumedFile: path.join(cfg.poolDir, "consumed.json"),
  hub: null,
  maintainerPubkey: "",
});
const onDisk = new Set(catalog.allOfferIds());
for (const id of ids) {
  if (!onDisk.has(id)) {
    console.log(`${id}: no such offer, nothing done`);
    process.exitCode = 1;
  } else if (catalog.isConsumed(id)) {
    console.log(`${id}: already paid, not retired`);
  } else if (catalog.retire(id, "operator_seed")) {
    console.log(`${id}: retired`);
  } else {
    console.log(`${id}: already retired, nothing done`);
  }
}
