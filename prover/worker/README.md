# prover/worker

The demo prover (docs/SPEC.md, "Version 2"). It runs on the machine that has the prover CLI and
the researcher's Fiber node, and polls the server for proving jobs, one at a time. It opens no
port, so it also serves a hosted copy of the server.

For each job it:
1. checks the challenge itself: a stock or `<program>-u<16 hex>` id; the fields in the SPEC's
   order; the program fields (repo, old_rev, rule, image_id, network) equal to the stock file's
   (a stock challenge must be the published file byte for byte); title, price 1 to 5 CKB,
   expires_at 1 to 30 days ahead; the maintainer's signature on the exact bytes (verify-wasm,
   the browser's code);
2. checks the input shape, re-serializes it with only its keys, and replays it in WASM: an
   input that does not break the rule is refused before anything is proved;
3. proves with the CLI (`proofdesk prove ... --fiber-rpc`), which creates the invoice with
   payment_preimage = k on the researcher node and writes k to `SECRETS_DIR`;
4. runs the checks of make-offers.sh: `proofdesk verify` with the challenge's key pinned, H
   from that output, the node's `parse_invoice` checked by `scripts/check_invoice.py`
   (hash = H = sha256(k), price, sha256, payee, explicit expiry, no UDT, no repeated
   attributes), then the receipt once more in WASM;
5. posts `{offer_id, receipt_b64, invoice, meta}` to `/done`, or a reason to `/fail`.

k never leaves this machine and the worker itself never reads it. Nothing from a job is put on
a command line: commands start without a shell, and the challenge and input go into files
with fixed names in a fresh job directory, removed after the job.

## Run
```
# Windows (the CLI runs inside WSL "Ubuntu" via wsl.exe --exec), or Linux (the CLI directly):
PROOFDESK_SERVER_URL=https://proofdesk.example   # or http://127.0.0.1:8790
PROOFDESK_WORKER_TOKEN=<the server's token, 24+ characters>
node prover/worker/worker.mjs          # poll forever
node prover/worker/worker.mjs --once   # one job at most
```
Optional: `FIBER_RPC` (default http://127.0.0.1:8227; loopback http or https only),
`PROOFDESK_BIN` (default `~/proofdesk-target/release/proofdesk` on the CLI's side, the
pinned Docker build), `SECRETS_DIR` (default `~/proofdesk-secrets/k` on the CLI's side),
`PROOFDESK_WORKER_MODE` (`wsl` on Windows, `native` elsewhere), `PROOFDESK_WSL_DISTRO`
(Ubuntu), `PROOFDESK_WORKER_DIR`, `PROOFDESK_POLL_MS` (3000), `PROOFDESK_PROVE_TIMEOUT_MS`
(at most and by default 6 minutes, so prove + verify + the invoice check stay under the
server's 10).

`PROOFDESK_SERVER_URL` must be https, or http to this machine only (the token goes in every
request). Requests follow no redirects and time out after 60 s. Every CLI call runs under
`timeout -k 10 <s>` on the CLI's side, so a stuck prover is killed inside WSL too. Failure
reasons sent to the server have file paths replaced by `<path>`.

## Test
```
node prover/worker/test/run.mjs          # against a fake server: every refusal, auth, idle
node prover/worker/test/run.mjs --real   # plus one real proof and an unpaid invoice on FIBER_RPC
```
