// Minimal JSON-RPC client for the Proofdesk hub's native Fiber node.
export class Hub {
  constructor(rpcUrl, { timeoutMs = 20000, redirect = "follow" } = {}) {
    this.url = rpcUrl;
    this.timeoutMs = timeoutMs;
    this.redirect = redirect;
  }

  async call(method, params = []) {
    const res = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: this.redirect,
    });
    const body = await res.json();
    if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
    return body.result;
  }

  nodeInfo() {
    return this.call("node_info");
  }

  // Payment hash (0x-less lowercase hex) of an invoice string.
  async invoiceHash(invoice) {
    const r = await this.call("parse_invoice", [{ invoice }]);
    return r.invoice.data.payment_hash.replace(/^0x/, "").toLowerCase();
  }
}
