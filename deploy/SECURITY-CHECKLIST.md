# Before opening Proofdesk to visitors

## Public surface

- [ ] Expose nginx HTTPS for the app and for the hub's **P2P** WebSocket. The
  hub also needs native P2P connectivity from the researcher. Keep app HTTP,
  both Fiber JSON-RPC ports, and the filler's signing listener private. The
  worker makes outbound HTTPS requests, and the researcher dials the hub.
- [ ] Confirm the upstream app provides COOP `same-origin`, COEP
  `require-corp`, CORP `same-origin`, CSP, `nosniff` and `no-referrer`.
  Require `Cache-Control: no-store` on HTML and all API responses.
  Cacheable static assets use `Cache-Control: public, max-age=300`.
  The outside smoke test checks the page, its API requests, and the verifier
  JavaScript and WASM. For the verifier assets it requires exactly `public`
  and a `max-age` of at most 300 seconds. Keep
  `PROOFDESK_TRUST_PROXY=1` with nginx on loopback. Have the last trusted
  proxy supply the real client address and HTTPS scheme. If another proxy or
  CDN is introduced, check the address chain before opening the site.
- [ ] Treat the stock challenge list, public examples, offers and receipts,
  diagnostic status, and `/api/demo-maintainer-key` as public. Use a
  disposable Testnet demo key. Visitor challenges and jobs are accessible
  by ID. The app omits visitor challenges from the stock list. Job status
  exposes progress, a sanitized failure reason and the offer ID.
- [ ] Treat all hand-off state and the GPU payment secrets as private. The
  app returns one funded browser state per successful hand-off. Jobs carry
  raw researcher input to the server and GPU worker and save it in the
  pool's `jobs.json`. Keep those files, backups, worker scratch, the
  researcher node database and `SECRETS_DIR` away from public file roots.
  Leave recording off unless it is an approved real purchase whose offer
  is already marked consumed by this instance.
- [ ] Keep the sponsorship key in the filler-only directory. The public
  server returns 404 on its admin API even though it serves the filler
  frontend assets. Worker endpoints use a separate bearer credential of
  at least 24 characters, compared in constant time over SHA-256 digests.
  The worker claim endpoint uses GET and **takes a job**. Exclude it from
  probes, caches and logs that capture credentials or request bodies.

[App routes and headers](../app/server/index.mjs) ·
[Pool and proxy rules](../app/server/pool.mjs) ·
[Worker transport and job files](../prover/worker/lib.mjs)

## Default limits

Per-address limits apply to IPv4 addresses and IPv6 /64 blocks. Hourly HTTP
quotas are sliding windows in memory and reset on app restarts. The sponsor
ledger persists its separate limits. Handoff, publish, fulfilment and job
submission require same-origin JSON. Address-based limits and Origin checks
give the public demo no user identity.

| Surface | Default behavior |
| --- | --- |
| Funded hand-off | 3 attempts per address per hour. Atomic move to `handed/` before return. Empty pool returns 503. |
| Publish | 10 attempts per address per hour, 3 open visitor challenges per address and 200 stored visitor challenges total. Request limit 16 KiB, signed challenge 4 KiB. Whole-number 1–5 CKB price, expiry 1–30 days with one hour of validation slack, title up to 60 characters. |
| Mark fulfilled | 30 attempts per address per hour, request limit 4 KiB. Requires a settled offer for the challenge and the maintainer's valid signature. |
| Queue proving | 5 accepted jobs per address per hour, 1 active per address, 10 waiting total and up to 3 queued or proving for the same challenge. The old-rule replay runs before the job quota is charged. Request limit 8 KiB, input JSON limit 4 KiB, decoded Molecule bytes or combined Chrono text and format limited to 1022 bytes. |
| Job time limits | 2 hours to be taken, 10 minutes to finish after claim, and 6 minutes for the worker prove call. Worker requests time out after 60 seconds and follow no redirects. A worker is shown online if it contacted the app within the last 30 seconds. |
| Worker finish | 2 MiB JSON body and a separate 1.5 MiB decoded receipt cap. JSON and base64 overhead reduce the usable receipt size. 3 unpaid offers per challenge and 500 offers total are checked at worker completion. Worker failure route accepts up to 8 KiB of JSON and stored failure reasons are capped at 300 characters. |
| Offer access and route checks | Next-offer requests can lease an offer for 10 minutes and may reuse the oldest lease when all are leased. Public offer, settle and route-health routes have no dedicated per-address rate limit in the app. Route checks accept a served, unpaid offer ID and cache the dry-run result for 10 seconds while sharing in-flight work. Settle bodies have a 2 MiB limit and a matching preimage is required to mark an offer consumed. |
| Filler signatures | 450 CKB per sponsorship, 9,000 CKB lifetime total, 10 signatures per hour, slots 0 through 20, with a 1 CKB transaction-fee ceiling. The ledger authorizes spend before signing. Only plain CKB funding with checked inputs, change and one Fiber funding output is allowed. |

[Config defaults](../app/server/config.mjs) ·
[Visitor store](../app/server/visitor.mjs) · [Job queue](../app/server/jobs.mjs) ·
[Offer catalogue](../app/server/offers.mjs) · [Route health](../app/server/health.mjs) ·
[Funding signer and ledger](../app/server/operator.mjs)

## What can be exhausted

- [ ] **Sponsor wallet and channel inventory.** Once handed a funded state,
  a visitor controls that browser node and can keep its sponsored Testnet
  CKB. A drained pool lasts until the operator refills it. Monitor
  `/api/config` `poolAvailable`, successful and rejected hand-offs, ready and
  handed counts, pending funding and the sponsorship ledger. Budget refills
  against the wallet and set a cumulative cap before filling. Never reissue
  handed state or restore a stale pool backup over the active pool.
- [ ] **Hub funds and route liquidity.** The public P2P listener is separate
  from the signing service and is governed by fnn's channel policy. Monitor
  automatic channel acceptance, pending commitments, on-chain CKB cells,
  outbound route capacity, disconnects and channel closures. The app's
  route-health endpoint runs a dry-run. The operator's self-payment and
  rebalance commands can move Testnet funds. Keep them out of HTTP health
  probes. [Fiber channel acceptance settings](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-lib/src/fiber/config.rs)
- [ ] **Disk and CPU.** Monitor free bytes and inodes, nginx logs, Fiber
  stores, worker secret and scratch directories, and pool, offer and visitor
  state. The app drops expired visitor records and their unpaid offers.
  Handed exports, paid offers and retired challenge IDs persist. Finished
  jobs are pruned on a later queue save once they are more than a day old.
  Those cleanup rules and the offer count cap are different from a disk
  quota. Protect backups and retain enough state to reconcile live channels
  and settled offers.
- [ ] **Prover capacity.** Valid jobs still consume GPU time and create
  invoices on the demo researcher node. Watch `/api/prover` and worker
  logs for queue depth, saturation, elapsed time, timeout rates, stale jobs
  and delivery failures. A worker can look offline during a long proof.
  Even with worker authentication disabled, the public job handler can
  still accept jobs if its replay and quota checks pass. When pausing an
  unavailable prover, stop accepting new submissions with
  `PROOFDESK_JOBS_MAX_WAITING=0` and a controlled app restart.
- [ ] **Public traffic and observability.** Track sustained 429, 503, 507
  and 5xx responses, nginx connection load, WASM and receipt traffic,
  unusual route-health volume, and TLS renewal. Check local RPC readiness
  and outside HTTPS independently. Avoid logging credentials, submitted
  job inputs, pool dumps or settlement bodies.
