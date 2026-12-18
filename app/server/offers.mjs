// Challenges (challenges/<id>.json, with the fixed revision in <id>.fix.json) and offers
// (offers/<offer-id>/{receipt.bin,invoice.txt,meta.json}). Offers that were not paid are
// reused; an offer is leased to one visitor at a time while a visit is in progress.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { VISITOR_ID, programOf } from "./visitor.mjs";

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const LEASE_MS = 10 * 60 * 1000;

export const sha256hex = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
export const validId = (id) => typeof id === "string" && ID_RE.test(id);

export class Catalog {
  // `maintainerPubkey`: stock challenges sealed to any other key are not served, since this
  // server's demo maintainer could pay for a report it cannot open. `visitors` (a
  // VisitorStore) holds Version 2 visitor challenges, which carry the visitor's own key
  // (never the demo key) and are served by id but never listed.
  // `retiredFile` (default retired.json beside `consumedFile`) holds offers withdrawn from sale
  // because a hub-closed channel still holds a payment to their payment hash (see retire()).
  // `receiver`: the researcher (payee) node's RPC, whose pubkey is `researcherPubkey`, for
  // cancelling a retired offer's invoice; without it nothing is cancelled.
  constructor({ challengesDir, offersDir, consumedFile, retiredFile = path.join(path.dirname(consumedFile), "retired.json"), hub, maintainerPubkey, visitors = null, receiver = null, researcherPubkey = "", log = console.warn }) {
    this.maintainerPubkey = maintainerPubkey.toLowerCase();
    this.receiver = receiver;
    this.researcherPubkey = researcherPubkey.toLowerCase();
    this.log = log;
    this.cancels = new Map(); // offerId -> the invoice cancel started by retire()
    this.cancelSettled = new Set(); // withdrawn offers whose cancel needs no retry
    this.visitors = visitors;
    this.challengesDir = challengesDir;
    this.offersDir = offersDir;
    this.consumedFile = consumedFile;
    this.hub = hub;
    this.leases = new Map(); // offerId -> lease start
    this.hashes = new Map(); // offerId -> payment hash
    this.consumed = new Set(fs.existsSync(consumedFile) ? JSON.parse(fs.readFileSync(consumedFile, "utf8")) : []);
    this.retiredFile = retiredFile;
    this.retired = new Map(Object.entries(fs.existsSync(retiredFile) ? JSON.parse(fs.readFileSync(retiredFile, "utf8")) : {}));
  }

  challengeIds() {
    if (!fs.existsSync(this.challengesDir)) return [];
    return fs
      .readdirSync(this.challengesDir)
      .filter((f) => f.endsWith(".json") && !f.endsWith(".fix.json"))
      .map((f) => f.slice(0, -5))
      .filter(validId)
      .filter((id) => this.challengeBytes(id) !== null)
      .sort();
  }

  // Challenge files that exist but are refused, with the reason (for the startup log).
  refused() {
    if (!fs.existsSync(this.challengesDir)) return [];
    return fs
      .readdirSync(this.challengesDir)
      .filter((f) => f.endsWith(".json") && !f.endsWith(".fix.json"))
      .map((f) => f.slice(0, -5))
      .filter((id) => validId(id) && this.rawBytes(id) && !this.challengeBytes(id));
  }

  rawBytes(id) {
    if (!validId(id) || id.endsWith(".fix")) return null;
    const file = path.join(this.challengesDir, `${id}.json`);
    return fs.existsSync(file) ? fs.readFileSync(file) : null;
  }

  // The maintainer's signature on the challenge file (challenges/<id>.sig, or the visitor
  // store's copy), 64 bytes as hex, or null. The browser checks it against its own key; the
  // server does not vouch for it.
  signatureHex(id) {
    if (!this.challengeBytes(id)) return null;
    if (this.isVisitor(id)) return this.visitors.signatureHex(id);
    const file = path.join(this.challengesDir, `${id}.sig`);
    if (!fs.existsSync(file)) return null;
    const s = fs.readFileSync(file, "utf8").trim().toLowerCase();
    return /^[0-9a-f]{128}$/.test(s) ? s : null;
  }

  isVisitor(id) {
    return this.visitors != null && VISITOR_ID.test(id ?? "");
  }

  // Raw bytes: the browser hashes exactly these to get challenge_sha256.
  challengeBytes(id) {
    if (this.isVisitor(id)) {
      const b = this.visitors.bytes(id);
      if (!b) return null;
      try {
        const c = JSON.parse(b.toString("utf8"));
        return c.id === id && c.maintainer_pubkey !== this.maintainerPubkey ? b : null;
      } catch {
        return null;
      }
    }
    const bytes = this.rawBytes(id);
    if (!bytes) return null;
    try {
      const c = JSON.parse(bytes.toString("utf8"));
      const pk = String(c.maintainer_pubkey ?? "").replace(/^0x/, "").toLowerCase();
      return c.id === id && pk === this.maintainerPubkey ? bytes : null;
    } catch {
      return null;
    }
  }

  challenge(id) {
    const bytes = this.challengeBytes(id);
    return bytes ? JSON.parse(bytes.toString("utf8")) : null;
  }

  // The fixed revision of the challenge's program (a visitor challenge uses its program's).
  fixFor(id) {
    if (!validId(id)) return null;
    const program = programOf(id);
    if (!validId(program)) return null;
    const file = path.join(this.challengesDir, `${program}.fix.json`);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  }

  offerIds(challengeId) {
    if (!fs.existsSync(this.offersDir)) return [];
    return fs
      .readdirSync(this.offersDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && validId(d.name))
      .map((d) => d.name)
      .filter((id) => this.readMeta(id)?.challenge_id === challengeId)
      .sort();
  }

  readMeta(offerId) {
    const file = path.join(this.offersDir, offerId, "meta.json");
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  }

  readOffer(offerId) {
    if (!validId(offerId)) return null;
    const dir = path.join(this.offersDir, offerId);
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
      return {
        offer_id: offerId,
        meta,
        receipt_b64: fs.readFileSync(path.join(dir, "receipt.bin")).toString("base64"),
        invoice: fs.readFileSync(path.join(dir, "invoice.txt"), "utf8").trim(),
      };
    } catch {
      return null;
    }
  }

  // Raw bytes of one published offer file (only receipt.bin and meta.json are public). Reads
  // only that file.
  offerFile(offerId, name) {
    if (!validId(offerId) || !["receipt.bin", "meta.json"].includes(name)) return null;
    try {
      return fs.readFileSync(path.join(this.offersDir, offerId, name));
    } catch {
      return null;
    }
  }

  isConsumed(offerId) {
    return this.consumed.has(offerId);
  }

  isRetired(offerId) {
    return this.retired.has(offerId);
  }

  // Unpaid and not withdrawn: the offers that may still be sold.
  isOpen(offerId) {
    return !this.consumed.has(offerId) && !this.retired.has(offerId);
  }

  // Withdraws an offer from sale for good: it is never served again, not counted open, and its
  // own GET refuses it. It is never marked paid, and a later settle with the matching preimage
  // still works. Persisted at once; retiring an offer twice keeps the first reason. Then, without
  // waiting, cancels its invoice on the payee node (cancelInvoice()). Returns whether this call
  // retired it.
  retire(offerId, reason) {
    if (!validId(offerId) || this.retired.has(offerId)) return false;
    this.retired.set(offerId, { reason, at: new Date().toISOString() });
    this.leases.delete(offerId);
    const tmp = `${this.retiredFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.retired)), { mode: 0o600 });
    fs.renameSync(tmp, this.retiredFile);
    this.cancels.set(offerId, this.cancelInvoice(offerId).then((outcome) => {
      if (outcome !== "failed") this.cancelSettled.add(offerId);
      return outcome;
    }));
    return true;
  }

  // Best effort: cancels a retired offer's invoice on the payee node, so the payee refuses any
  // later payment to its hash and never releases the preimage that would let the hub claim the
  // payment held on its closed channel. Only an unpaid offer whose invoice names this payee and
  // that the payee reports "Open" (same hash) is cancelled; never a paid one. Errors are logged,
  // never thrown. Returns "cancelled", "failed", or why it was skipped.
  async cancelInvoice(offerId) {
    if (!this.receiver) return "skipped: no payee node configured";
    if (!this.retired.has(offerId) || this.consumed.has(offerId)) return "skipped: not a withdrawn unpaid offer";
    try {
      const invoice = this.invoiceText(offerId);
      if (invoice == null) return "skipped: no invoice";
      const { hash, payee } = await this.invoiceInfo(offerId, invoice);
      if (payee !== this.researcherPubkey) return "skipped: the invoice names another payee";
      const r = await this.receiver.call("get_invoice", [{ payment_hash: "0x" + hash }]);
      const got = String(r?.invoice?.data?.payment_hash ?? "").replace(/^0x/i, "").toLowerCase();
      if (got !== hash) return "skipped: the payee node does not hold this invoice";
      if (r.status !== "Open") return `skipped: the payee reports it ${String(r.status).slice(0, 20)}`;
      if (this.consumed.has(offerId)) return "skipped: paid meanwhile";
      await this.receiver.call("cancel_invoice", [{ payment_hash: "0x" + hash }]);
      return "cancelled";
    } catch (e) {
      this.log(`invoice cancel for withdrawn offer ${offerId} failed: ${String(e.message).slice(0, 200)}`);
      return "failed";
    }
  }

  // Cancels the invoice of every withdrawn unpaid offer whose cancel has not settled yet: at boot all
  // of them, afterwards those whose last attempt failed. One at a time; never throws.
  async cancelRetired() {
    await Promise.all(this.cancels.values()); // the cancels retire() started settle first
    for (const id of [...this.retired.keys()]) {
      if (this.cancelSettled.has(id) || this.consumed.has(id)) continue;
      if (await this.cancelInvoice(id) !== "failed") this.cancelSettled.add(id);
    }
  }

  // An offer's invoice alone (not its receipt), or null; for the quarantine sweep.
  invoiceText(offerId) {
    if (!validId(offerId)) return null;
    try {
      return fs.readFileSync(path.join(this.offersDir, offerId, "invoice.txt"), "utf8").trim();
    } catch {
      return null;
    }
  }

  // Every offer id on disk, for the quarantine sweep.
  allOfferIds() {
    if (!fs.existsSync(this.offersDir)) return [];
    return fs.readdirSync(this.offersDir, { withFileTypes: true }).filter((d) => d.isDirectory() && validId(d.name)).map((d) => d.name);
  }

  summary(id) {
    const bytes = this.challengeBytes(id);
    if (!bytes) return null;
    const ids = this.offerIds(id);
    const paid = ids.filter((o) => this.consumed.has(o)).length;
    return {
      id,
      challenge: JSON.parse(bytes.toString("utf8")),
      challenge_sha256: sha256hex(bytes),
      offers_open: ids.filter((o) => this.isOpen(o)).length,
      offers_paid: paid,
      // A visitor challenge is fulfilled only when its maintainer has signed that they paid
      // (anyone with the link could pay an offer); a stock challenge when any offer was paid.
      fulfilled: this.isVisitor(id) ? this.visitors.fulfilment(id) != null : paid > 0,
    };
  }

  // A visitor challenge has expired and gone: its unpaid offers and cached invoice data go
  // too. Paid offers stay (the buyer may settle again for the fix details).
  dropChallenge(id) {
    for (const o of this.offerIds(id)) {
      this.hashes.delete(o);
      this.leases.delete(o);
      if (!this.consumed.has(o)) fs.rmSync(path.join(this.offersDir, o), { recursive: true, force: true });
    }
  }

  offerCount() {
    if (!fs.existsSync(this.offersDir)) return 0;
    return fs.readdirSync(this.offersDir, { withFileTypes: true }).filter((d) => d.isDirectory() && validId(d.name)).length;
  }

  // Writes a new offer folder from the prover worker, atomically: the files go into a hidden
  // temporary folder that is renamed into place, so a half-written offer is never seen.
  writeOffer(offerId, { receipt, invoice, meta }) {
    if (!validId(offerId)) throw Object.assign(new Error("bad offer id"), { status: 400 });
    const final = path.join(this.offersDir, offerId);
    if (fs.existsSync(final)) throw Object.assign(new Error("an offer with this id already exists"), { status: 409 });
    fs.mkdirSync(this.offersDir, { recursive: true });
    const tmp = path.join(this.offersDir, `.incoming-${offerId}-${crypto.randomBytes(6).toString("hex")}`);
    fs.mkdirSync(tmp);
    try {
      fs.writeFileSync(path.join(tmp, "receipt.bin"), receipt);
      fs.writeFileSync(path.join(tmp, "invoice.txt"), invoice + "\n");
      fs.writeFileSync(path.join(tmp, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
      fs.renameSync(tmp, final);
    } catch (e) {
      fs.rmSync(tmp, { recursive: true, force: true });
      if (fs.existsSync(final)) throw Object.assign(new Error("an offer with this id already exists"), { status: 409 });
      throw e;
    }
  }

  // Next unpaid offer for a challenge. Prefers an offer nobody holds; if every unpaid offer
  // is leased, hands out the oldest lease (the earlier visitor may have walked away).
  // `exclude` lists offers this visitor has already tried to pay; they are never offered again.
  next(challengeId, exclude = [], now = Date.now()) {
    const skip = new Set(exclude);
    const open = this.offerIds(challengeId).filter((o) => this.isOpen(o) && !skip.has(o));
    if (open.length === 0) return null;
    const live = (o) => this.leases.has(o) && now - this.leases.get(o) < LEASE_MS;
    const pick = open.find((o) => !live(o)) ?? open.reduce((a, b) => (this.leases.get(a) <= this.leases.get(b) ? a : b));
    this.leases.set(pick, now);
    const offer = this.readOffer(pick);
    if (!offer) return null;
    const other = open.find((o) => o !== pick);
    const decoy = other ? this.readOffer(other) : null;
    return { offer, decoy_invoice: decoy ? decoy.invoice : null };
  }

  // {hash, payee} from the hub's parse of the offer's invoice, cached per offer.
  async invoiceInfo(offerId, invoice) {
    if (!this.hashes.has(offerId)) {
      const r = await this.hub.call("parse_invoice", [{ invoice }]);
      const attrs = r.invoice.data.attrs ?? [];
      const payee = attrs.find((a) => "payee_public_key" in a)?.payee_public_key ?? null;
      this.hashes.set(offerId, { hash: r.invoice.data.payment_hash.replace(/^0x/, "").toLowerCase(), payee: payee ? payee.replace(/^0x/, "").toLowerCase() : null });
    }
    return this.hashes.get(offerId);
  }

  async hashOf(offerId, invoice) {
    return (await this.invoiceInfo(offerId, invoice)).hash;
  }

  // The visitor proves a payment settled by giving the preimage. Only then does the server
  // mark the offer consumed and release the fixed revision.
  async settle(offerId, preimageHex) {
    const offer = this.readOffer(offerId);
    if (!offer) return { status: 404, error: "unknown offer" };
    if (!/^[0-9a-f]{64}$/.test(preimageHex ?? "")) return { status: 400, error: "preimage must be 64 hex characters" };
    const h = await this.hashOf(offerId, offer.invoice);
    if (sha256hex(Buffer.from(preimageHex, "hex")) !== h) return { status: 403, error: "preimage does not match the offer" };
    if (!this.consumed.has(offerId)) {
      this.consumed.add(offerId);
      const tmp = `${this.consumedFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify([...this.consumed]), { mode: 0o600 });
      fs.renameSync(tmp, this.consumedFile);
    }
    return { status: 200, fix: this.fixFor(offer.meta.challenge_id) };
  }
}
