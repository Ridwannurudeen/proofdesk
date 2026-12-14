// A small stand-in for the server's worker routes (SPEC, "Version 2"), for tests only.
// GET /api/worker/next, POST /api/worker/jobs/<id>/done and /fail, bearer token in constant
// time, 404 for anything else or a wrong token. Records what the worker sent.
import crypto from "node:crypto";
import http from "node:http";

export async function startFakeServer(token) {
  const queue = [];
  const results = new Map(); // job_id -> {done?, fail?}
  const seenAuth = [];
  const okToken = (req) => {
    const given = crypto.createHash("sha256").update(String(req.headers.authorization ?? "").replace(/^Bearer /, "")).digest();
    const want = crypto.createHash("sha256").update(token).digest();
    return crypto.timingSafeEqual(given, want);
  };
  const json = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer(async (req, res) => {
    seenAuth.push(req.headers.authorization ?? "");
    if (!okToken(req)) return json(res, 404, { error: "not found" });
    if (req.method === "GET" && req.url === "/api/worker/next") {
      const j = queue.shift();
      if (!j) {
        res.writeHead(204);
        return res.end();
      }
      results.set(j.job_id, {});
      return json(res, 200, j);
    }
    const m = /^\/api\/worker\/jobs\/([^/]+)\/(done|fail)$/.exec(req.url);
    if (req.method === "POST" && m) {
      let body = "";
      for await (const c of req) {
        body += c;
        if (body.length > 2 * 1024 * 1024) return json(res, 413, { error: "too large" });
      }
      const r = results.get(decodeURIComponent(m[1]));
      if (!r) return json(res, 404, { error: "unknown job" });
      r[m[2]] = JSON.parse(body);
      return m[2] === "done" ? json(res, 200, { offer_id: r.done.offer_id }) : json(res, 200, { ok: true });
    }
    json(res, 404, { error: "not found" });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    queue,
    results,
    seenAuth,
    close: () => new Promise((r) => server.close(r)),
  };
}
