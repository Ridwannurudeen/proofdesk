// Read-only route health for the public server: can the hub carry this offer's price to its
// researcher right now? Answered by a dry-run keysend on the hub, which counts the hub's real
// outbound balance. No money moves.
//
// The question is keyed by a served offer only (payee and price come from the server's own
// files and the hub's parse of the offer's invoice), so a visitor cannot pick amounts to
// probe the hub's balance or flood it with distinct dry runs. Answers are cached for 10 s,
// and asks that arrive while one is in flight share it. It also reports the last
// self-payment check written by tools/hub-ops.mjs health, re-read only when the file changes.
import fs from "node:fs";

const TTL_MS = 10000;
const LIQUIDITY = /insufficient|outbound liquidity/i;

export class RouteHealth {
  // lookup(offerId) -> {payee, amount} for a served, unpaid offer, or null
  constructor({ hub, statusFile, lookup, now = () => Date.now() }) {
    this.hub = hub;
    this.statusFile = statusFile;
    this.lookup = lookup;
    this.now = now;
    this.cache = new Map();
    this.inflight = new Map();
    this.status = { mtimeMs: -1, value: null };
  }

  lastCheck() {
    let st;
    try {
      st = fs.statSync(this.statusFile);
    } catch {
      return null;
    }
    if (st.mtimeMs !== this.status.mtimeMs) {
      let value = null;
      try {
        const j = JSON.parse(fs.readFileSync(this.statusFile, "utf8"));
        value = { checked_at: j.checked_at, self_payment_ok: j.self_payment?.ok === true, self_payment_skipped: j.self_payment?.skipped === true, channels: j.forecast?.channels ?? null, warn: j.forecast?.warn ?? null };
      } catch {
        value = null;
      }
      this.status = { mtimeMs: st.mtimeMs, value };
    }
    return this.status.value;
  }

  async canCarry(offerId) {
    const hit = this.cache.get(offerId);
    if (hit && this.now() - hit.at < TTL_MS) return hit.value;
    if (this.inflight.has(offerId)) return this.inflight.get(offerId);
    const p = this.ask(offerId).finally(() => this.inflight.delete(offerId));
    this.inflight.set(offerId, p);
    return p;
  }

  async ask(offerId) {
    let target;
    try {
      target = await this.lookup(offerId);
    } catch (e) {
      // e.g. the hub cannot parse the offer's invoice: it cannot carry the payment either
      console.error(`route health lookup ${offerId}: ${e.message}`);
      target = { error: true };
    }
    if (!target) throw Object.assign(new Error("unknown offer"), { status: 404 });
    let value;
    if (target.error) value = { can_carry: false, reason: "unreachable" };
    else {
      try {
        const r = await this.hub.call("send_payment", [{ target_pubkey: target.payee, amount: "0x" + BigInt(target.amount).toString(16), keysend: true, dry_run: true }]);
        value = { can_carry: true, hub_fee: BigInt(r.fee ?? "0x0").toString() };
      } catch (e) {
        value = { can_carry: false, reason: LIQUIDITY.test(e.message) ? "liquidity" : "unreachable" };
        if (value.reason !== "liquidity") console.error(`route health: ${e.message}`);
      }
    }
    value.checked_at = new Date(this.now()).toISOString();
    this.cache.set(offerId, { at: this.now(), value });
    return value;
  }
}
