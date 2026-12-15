// The browser SDK looks up type-ID contract outpoints during startup. These UI
// suites exercise the real WASM node and invoices, but never submit a transaction.
export async function chainRpc(req, res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "content-type");
  res.setHeader("access-control-allow-methods", "POST, OPTIONS");
  if (req.method === "OPTIONS") return res.writeHead(204).end();

  let body = "";
  for await (const chunk of req) body += chunk;
  const { id, method, params } = JSON.parse(body);
  const { script, script_type, script_search_mode } = params?.[0] ?? {};
  const cell = method === "get_cells" && script_type === "type" && script_search_mode === "exact" &&
    script?.hash_type === "type" && /^0x[0-9a-f]{64}$/.test(script.args);
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(cell ? {
    jsonrpc: "2.0", id,
    result: { last_cursor: "0x", objects: [{
      out_point: { tx_hash: script.args, index: "0x0" },
      output: { capacity: "0x2540be400", lock: script, type: script },
      output_data: "0x", block_number: "0x1", tx_index: "0x0",
    }] },
  } : {
    jsonrpc: "2.0", id, error: { code: -32601, message: "Only type-ID cell lookup is available in this test" },
  }));
}
