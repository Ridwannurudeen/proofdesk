// Withdraws offers from sale by id, with the same retire() the server's quarantine sweep uses,
// cancels each one's invoice on the researcher (payee) node where that node is configured, and
// prints what it did with each. For offers known to be tainted (a payment to their hash is held on
// a channel the hub closed) that the sweep can no longer see. Run it as the service user
// (proofdesk), never as root, with the service stopped: the server keeps retired.json in memory
// and rewrites it whole, and a root-owned file would stop the service writing it.
//
//   runuser -u proofdesk -- node --env-file=/etc/proofdesk/server.conf deploy/retire-offers.mjs <offer id> [<offer id> ...]
//
// Reads the offers, pool, hub and researcher settings from the service environment. Exits 1 when
// an id is not an offer on disk.
import path from "node:path";
import { COMPRESSED_PUBKEY, loadConfig } from "../app/server/config.mjs";
import { Hub } from "../app/server/hub.mjs";
import { Catalog } from "../app/server/offers.mjs";

if (process.platform !== "win32" && process.getuid() === 0) {
  console.error("refusing to run as root: run it as the service user, e.g. runuser -u proofdesk -- node ...");
  process.exit(1);
}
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
  hub: new Hub(cfg.hubRpc),
  maintainerPubkey: "",
  receiver: cfg.researcherRpc && COMPRESSED_PUBKEY.test(cfg.researcherPubkey) ? new Hub(cfg.researcherRpc, { timeoutMs: 5000, redirect: "error" }) : null,
  researcherPubkey: cfg.researcherPubkey,
  log: (line) => console.error(line),
});
const onDisk = new Set(catalog.allOfferIds());
for (const id of ids) {
  if (!onDisk.has(id)) {
    console.log(`${id}: no such offer, nothing done`);
    process.exitCode = 1;
  } else if (catalog.isConsumed(id)) {
    console.log(`${id}: already paid, not retired`);
  } else if (catalog.retire(id, "operator_seed")) {
    console.log(`${id}: retired; invoice cancel: ${await catalog.cancels.get(id)}`);
  } else {
    console.log(`${id}: already retired; invoice cancel: ${await catalog.cancelInvoice(id)}`);
  }
}
