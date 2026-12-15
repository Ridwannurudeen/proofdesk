# Host Proofdesk on CKB Testnet

The hosted deployment runs on a shared Ubuntu 24.04 host with nginx 1.24,
the Proofdesk app, and two always-on Fiber Testnet nodes. Both Fiber nodes
bind P2P and JSON-RPC to loopback. nginx loads the site from
`/etc/nginx/sites-available/proofdesk`. It serves the app over HTTPS at
`proofdesk.example` and forwards WSS at `hub.proofdesk.example` to the hub.
The hub routes browser payments to the receiver on the same host.
Use the [owner checklist](OWNER-CHECKLIST.md) to provision the host and the
[rehearsal runbook](states.md) to check each failure mode.

The pool filler is an operator command on the Linux host. It runs headless
Chrome and opens a funded browser-to-hub channel for each entry. Its signing
server listens on an ephemeral loopback port. The public app gives out the
exported state once by moving it from `ready/` to `handed/`. The GPU machine
is the owner's PC and runs the CUDA prover CLI and the polling worker. The
worker polls and uploads offers over HTTPS. A restricted loopback SSH
forward lets the prover create invoices on the hosted researcher. The GPU
and forward can both go offline while the receiver settles existing invoices.

[proofdesk.service](proofdesk.service) uses systemd so the host can supervise
the single app process, collect its logs, and restrict its writes to
`/var/lib/proofdesk`. The browser pool and proving queue need persistent local
storage. Keep one app process per state directory. The app unit wants the
two independently supervised Fiber units at startup and stays up when the
receiver stops. Systemd behavior is documented in
[systemd.service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)
and [systemd.exec](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html).

## Order of operations

1. **Pick the host and DNS names.** Use Linux with systemd, Node.js 22 or
   newer, npm, nginx with TLS, Certbot, and Chrome or Chromium for the filler.
   The example uses `proofdesk.example` and `hub.proofdesk.example`, with both
   names resolving to nginx. The unit expects Node at `/usr/bin/node`. The
   upstreams are app HTTP on `127.0.0.1:8793` and hub P2P WebSocket on
   `127.0.0.1:8238`. Ports 8790–8792 were already occupied on the shared host.
   If the host has IPv4 only, omit the IPv6 listeners.
   Expose 80 and 443 to visitors. Keep the upstreams private and use
   restricted SSH access for the GPU forward.
2. **Stage a release and its state.** Put the same reviewed revision at
   `/opt/proofdesk` on the host and on the GPU machine. Run `npm ci` in
   `/opt/proofdesk/app` on the host, including dev dependencies for
   `playwright-core`. There is no frontend build step. The tracked
   `verify-wasm/pkg` is the release verifier. If rebuilding it as part of a new
   release, use [verify-wasm/build.sh](../verify-wasm/build.sh) and use the same
   result on both machines. Create the `proofdesk` service user and group.
   Keep the checkout and dependencies read-only to that user. Create
   `/var/lib/proofdesk/{pool,offers,visitor}` and their parent owned by
   `proofdesk:proofdesk`, mode 0700. Keep pool exports, job state, visitor
   files, offers and settlement state there. Put the server settings in
   `/etc/proofdesk/server.conf`, owned by root with group `proofdesk` and mode
   0640, in simple `NAME=value` form. Give the service account traversal
   access to `/etc/proofdesk` and set the state paths explicitly. Keep
   the filler settings, operator key and Chrome profiles under
   `/var/lib/proofdesk-filler` (0700, owned by `proofdesk`), which the
   systemd unit masks. Keep a separate private worker settings file on the GPU
   machine.
3. **Prepare the keys and fund Testnet only.** Provision separate persistent
   data and key directories for the hub and researcher, including their
   Fiber identities and CKB funding keys. Fund the hub with plain CKB cells
   for routing channels and for its contributions to sponsored browser
   channels. Fund the researcher's CKB wallet for its channel reserve and
   fees. Fund the operator's separate sponsorship wallet in plain cells
   with enough for the planned fills, change and fees. The operator key and
   disposable demo maintainer key files each hold 64 lowercase hex characters
   and should be mode 0600. The app serves the maintainer demo key publicly.
   Match its public key to both stock challenge files and make sure their
   signatures cover the exact bytes. If using a new demo key, regenerate the
   signed stock release and stock offers before copying it to either machine.
   Visitor maintainers make their own keys in the browser. If enabling the
   worker, generate a random shared bearer token of at least 24 characters
   and provision it privately on both machines.
4. **Start and peer the two Fiber nodes on the web host.** Use the pinned
   fnn v0.10.1 Testnet binary and separate copies of the Testnet config.
   The live node identities and channels were moved from the owner's PC
   in a cold copy. Follow the [migration checklist](OWNER-CHECKLIST.md#cold-copy-migration)
   before starting migrated state. The retired PC copies must never run again.

   | Field | Hub | Researcher |
   | --- | --- | --- |
   | Service | `proofdesk-fiber-hub.service` | `proofdesk-fiber-researcher.service` |
   | Service user | `proofdesk-hub` | `proofdesk-researcher` |
   | Config | /etc/proofdesk/hub.yml | /etc/proofdesk/researcher.yml |
   | State and keys | /var/lib/proofdesk-fiber-hub | /var/lib/proofdesk-fiber-researcher |
   | Native P2P listener | `127.0.0.1:8238` (shared with WS) | `127.0.0.1:18228` |
   | WebSocket listener | `127.0.0.1:8238` | — |
   | `rpc.listening_addr` | `127.0.0.1:8237` | `127.0.0.1:18227` |
   | Password environment file (0600) | `/etc/proofdesk/fiber-hub.env` | `/etc/proofdesk/fiber-researcher.env` |
   | `fiber.announce_listening_addr` | `false` | `false` |
   | `fiber.announced_addrs` | `["/dns4/hub.proofdesk.example/tcp/443/wss"]` | `[]` |

   Install the systemd drop-ins in the [owner checklist](OWNER-CHECKLIST.md).
   They load the fnn password through `EnvironmentFile` and set
   `MemoryMax=700M` and `CPUQuota=100%` for each Fiber service.
   Substitute the actual hub name in the advertised WSS address. fnn appends
   the hub peer ID to that address.
   From the researcher's local RPC, call `connect_peer`
   with `address` set to the hub's native TCP multiaddr, including the hub's
   peer ID. Verify the connected peer and the compressed public keys with
   `list_peers` and `node_info`. The browser multiaddr is
   `/dns4/hub.proofdesk.example/tcp/443/wss/p2p/<hub-peer-id>`. Use the peer ID
   from the hub's Fiber address, separate from the hex public key.
   Keep the hub's announced addresses consistent with its reachable
   endpoints. See the [Testnet config](https://raw.githubusercontent.com/nervosnetwork/fiber/v0.10.1/config/testnet/config.yml),
   [node setup](https://github.com/nervosnetwork/fiber/blob/v0.10.1/docs/public-nodes.md)
   and [peer RPC parameters](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-json-types/src/peer.rs).
5. **Build the route and stock offers.** Bring up two public, plain-CKB
   hub-to-researcher channels and wait for `ChannelReady`. The funded outbound
   balance must cover the offered price and fees. Stock bounties are 1 CKB,
   and visitor challenges can reach 5 CKB. A round-trip
   self-payment also needs return liquidity on the second channel. With the
   hosted settings loaded, use
   `node app/tools/hub-ops.mjs open <approved-ckb>` once per intended
   channel and use the visitor maximum when forecasting capacity.

   ```sh
   node app/tools/hub-ops.mjs status --price 500000000
   ```

   `--price` sets the forecast price in shannons. The health command sets
   its self-payment amount separately with `--amount`.
   `node app/tools/hub-ops.mjs health` sends a small real testnet
   self-payment. Use it separately when approved, with the intended pool
   path so its `health.json` reaches the app. On the GPU machine, build the
   CLI as described in [prover/README.md](../prover/README.md) with
   `prover/scripts/env.sh`, the pinned Docker guest build and CUDA.
   Confirm `proofdesk image-ids` matches the stock challenges. Run
   `FIBER_RPC=http://127.0.0.1:18227 bash prover/scripts/make-offers.sh <program> <count>`
   with the SSH forward below running. Copy each complete `<offer-id>/`
   directory into `/var/lib/proofdesk/offers/`. Set ownership to
   `proofdesk:proofdesk` and confirm the service account can read
   `receipt.bin`, `invoice.txt` and `meta.json`. Keep all
   payment secrets, node databases and raw inputs off the web host's public
   file roots.
6. **Install TLS before filling the pool.** Create
   `/var/www/proofdesk-acme`, then install only the port-80 block from
   [proofdesk.nginx.conf](proofdesk.nginx.conf), with the actual names. Put it
   at `/etc/nginx/sites-available/proofdesk` and enable it in nginx's
   `http` context. Test and reload nginx, then issue two separate Let's Encrypt
   certificates, one per name, using the [owner checklist](OWNER-CHECKLIST.md).
   Install the full file with the certificate paths for each name, test nginx
   again and reload. Set up renewal with a successful-renewal nginx reload hook
   and verify renewal with `sudo certbot renew --dry-run`.
   The app vhost enables HTTP/2 and gzip for WASM, JavaScript, CSS and JSON.
   Its `location ~ ^/(wasm|js|css|vendor)/` block replaces the upstream
   `Cache-Control` header with `public, max-age=300`. Both app locations
   pass COOP, COEP, CORP and CSP through, leave nginx proxy caching off and
   overwrite the forwarded headers using the direct client connection.
   The hub vhost passes HTTP/1.1 Upgrade and Connection to the Fiber P2P
   listener with a long idle timeout and returns 426 without a WebSocket
   upgrade. [nginx WebSocket proxying](https://nginx.org/en/docs/http/websocket.html)
7. **Fill the pool with the public app stopped.** In the filler-only settings
   file, set the operator key path, any funding limits, and `TMPDIR` to a
   private existing directory below `/var/lib/proofdesk-filler`. As the
   service user from the checkout, run the command below with the approved
   count and per-channel funding. The tool defaults to 300 CKB per entry and
   refuses amounts below 200 CKB. It opens channels sequentially. If it prints
   a retained Chrome profile after funding, use `resume <profile-dir>` with
   the same settings. Reconcile the transaction with the node before
   attempting another open. Keep the hub and WSS endpoint running throughout.

   ```sh
   sudo -u proofdesk /usr/bin/node --env-file=/etc/proofdesk/server.conf \
     --env-file=/var/lib/proofdesk-filler/filler.conf \
     app/tools/fill-pool.mjs <count> <channel-ckb>
   ```

8. **Preflight, then start the app.** Launch from `/opt/proofdesk` using the
   same settings file and service user. Preflight reports all the
   configuration problems it finds, checks the saved pool exports on disk, and
   uses `node_info` to check both identities and `list_channels` to confirm
   the hub has a ready channel to the researcher and to each exported peer.
   Actual routing still depends on peer connectivity
   and liquidity. The initial pool gate runs manually so a later empty
   pool does not stop the app from restarting and serving existing users.

   ```sh
   sudo -u proofdesk /usr/bin/node --env-file=/etc/proofdesk/server.conf deploy/preflight.mjs
   sudo install -m 0644 deploy/proofdesk.service /etc/systemd/system/proofdesk.service
   sudo systemd-analyze verify /etc/systemd/system/proofdesk.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now proofdesk.service
   ```

9. **Start the worker and check from outside.** On the GPU machine, use the
   worker settings and the CUDA environment used to build the CLI. Run
   `node --env-file=<private-worker-settings-file> prover/worker/worker.mjs`
   under the GPU machine's process supervisor. Check `GET /api/prover` for
   worker polling and queue status. On a separate machine run
   `node deploy/smoke.mjs https://<site-host>` and
   `node deploy/rehearse.mjs https://<site-host>` from the checkout. Smoke checks
   the public config, the exact signed stock challenge bytes, security headers,
   and compilation of the served verifier WASM. Signatures are checked
   against the keys in the served challenge files. It uses only GET requests
   and does not lease an offer, take work or claim a channel. Check
   cross-origin isolation in a browser and verify the WSS hop reaches the hub
   (the browser's Network panel shows the upgrade). A successful pool fill
   also exercises the WSS endpoint from the host. Run the
   [security checklist](SECURITY-CHECKLIST.md) before exposing the demo.

### Purchase readiness

Never run `HOSTED_MODE=buy` against live inventory. The stock purchase test
consumes two real Testnet offers and claims one funded browser channel from
the pool. Use the hosted journey's default read mode for an inventory check.

Smoke can pass with an empty channel pool. Before a live demo, check these
responses on the hosted site.

- Confirm `poolAvailable > 0` in `/api/config`.
- Confirm `offers_open > 0` for each featured stock challenge in `/api/challenges`.
- For each featured offer, call `/api/health?offer=<offer-id>` and confirm
  `can_carry: true` in the JSON. This dry run checks the hub-to-researcher
  route at the invoice amount. It uses no browser channel and sends no payment.

## Server and filler settings

Defaults below come from [app/server/config.mjs](../app/server/config.mjs).
The hosted `proofdesk.service` runs as `proofdesk` and reads
`/etc/proofdesk/server.conf`. It expects paths under `/var/lib/proofdesk`
for writable state and a loopback app listener. The example hostnames are
placeholders.

```ini
PROOFDESK_PORT=8793
PROOFDESK_HUB_WS=/dns4/hub.proofdesk.example/tcp/443/wss/p2p/<hub-peer-id>
PROOFDESK_MAINTAINER_KEY_FILE=/var/lib/proofdesk/demo-maintainer.key
PROOFDESK_POOL_DIR=/var/lib/proofdesk/pool
PROOFDESK_VISITOR_DIR=/var/lib/proofdesk/visitor
PROOFDESK_OFFERS_DIR=/var/lib/proofdesk/offers
PROOFDESK_TRUST_PROXY=1
PROOFDESK_RESEARCHER_RPC=http://127.0.0.1:18227
PROOFDESK_RESEARCHER_PUBKEY=<receiving-node-compressed-key>
```

Use the actual hub name and peer ID. Add the shared worker token privately
when enabling the GPU worker.

| Setting | Purpose and default |
| --- | --- |
| `PROOFDESK_HUB_WS` | Required. Browser hub P2P multiaddr including peer ID. Use WSS for HTTPS. Its origin is included in the CSP. |
| `PROOFDESK_MAINTAINER_KEY_FILE` | Required. Disposable demo maintainer key file. |
| `PROOFDESK_POOL_DIR` | Required. Directory for ready and handed channels, jobs, settled offers and route health. |
| `PROOFDESK_HOST` | Bind address. Defaults to `127.0.0.1`. |
| `PROOFDESK_PORT` | App HTTP port. Set to 8793 on the hosted deployment to match nginx. The app defaults to 8790 without this setting. |
| `PROOFDESK_HUB_RPC` | Hub's native JSON-RPC. Defaults to `http://127.0.0.1:8237`. |
| `PROOFDESK_CKB_RPC` | Browser and operator Testnet CKB RPC, also added to the CSP. Defaults to the project's public Testnet endpoint. Use HTTPS with browser CORS support. |
| `PROOFDESK_CHALLENGES_DIR` | Stock challenge JSON, signatures and fix metadata. Defaults to `challenges/` in the checkout. |
| `PROOFDESK_OFFERS_DIR` | Stock and worker-produced offers. Defaults to `offers/` in the checkout. Override for the unit. |
| `PROOFDESK_WASM_DIR` | Verifier glue and WASM. Defaults to `verify-wasm/pkg/`. |
| `PROOFDESK_EXAMPLES_DIR` | Known public replay inputs for the desk. Defaults to `prover/inputs/`. |
| `PROOFDESK_TRUST_PROXY` | Defaults off. Set to `1` for the supplied loopback nginx proxy. The app reads the last forwarded client address for quotas and forwarded scheme and host for origin checks. |
| `PROOFDESK_HANDOFFS_PER_IP_HOUR` | Funded hand-off attempts per address per hour. Defaults to 3. |
| `PROOFDESK_RESEARCHER_RPC` | The hosted unit and preflight default to `http://127.0.0.1:18227`. Set explicitly in shared settings for operator commands. Outside the hosted unit monitoring is opt-in. |
| `PROOFDESK_RESEARCHER_PUBKEY` | Compressed receiving-node key without a 0x prefix. Required for hosted preflight and monitoring. |
| `PROOFDESK_RECORDED_RUN` | Path to a real, validated testnet purchase recording. Defaults off. Use only a recording whose offer this instance already marks consumed. |
| `PROOFDESK_VISITOR_DIR` | Visitor challenge store. Defaults to `<pool>/visitor-challenges`. Create it outside the checkout. |
| `PROOFDESK_VISITOR_MAX` | Total current visitor challenges. Defaults to 200. |
| `PROOFDESK_CHALLENGES_PER_IP_HOUR` | Challenge publish attempts per address per hour. Defaults to 10. |
| `PROOFDESK_CHALLENGES_PER_IP_OPEN` | Open visitor challenges per address. Defaults to 3. |
| `PROOFDESK_JOBS_PER_IP_HOUR` | Proving jobs accepted per address per hour. Defaults to 5. |
| `PROOFDESK_JOBS_MAX_WAITING` | Maximum queued jobs. Defaults to 10. |
| `PROOFDESK_WORKER_TOKEN` | Shared worker bearer credential. Defaults off. When enabled, at least 24 characters. |
| `PROOFDESK_OFFERS_PER_CHALLENGE` | Unpaid offer cap per challenge. Defaults to 3. |
| `PROOFDESK_OFFERS_MAX` | Total offer cap at worker completion. Defaults to 500. |
| `PROOFDESK_OPERATOR_KEY_FILE` | Required for the filler. Operator funding key path. Keep it out of server settings. Preflight also checks it if passed. |
| `PROOFDESK_MAX_SPONSOR_CKB` | Filler cap per signature. Defaults to 450 CKB. |
| `PROOFDESK_SPONSOR_TOTAL_CKB` | Filler's cumulative ledger cap. Defaults to 9,000 CKB. |
| `PROOFDESK_SPONSOR_PER_HOUR` | Filler signatures per hour in the ledger. Defaults to 10. |
| `PROOFDESK_MAX_SLOT` | Highest allowed derived funding slot. Defaults to 20, with slot 0 the original signer. |

The filler reads `PROOFDESK_CHROME` to choose a Chrome or Chromium executable.
Load the hosted settings for operator commands so they use the hosted receiver.

## GPU worker settings

On the GPU machine, open the SSH forward inside the Linux or WSL environment
where the prover CLI runs. Use the dedicated key for the forward-only account
in the [owner checklist](OWNER-CHECKLIST.md) and verify the SSH host key.
Keep the forward open while making offers.

```sh
ssh -NT -o ExitOnForwardFailure=yes -o IdentitiesOnly=yes -i "$FORWARD_KEY" \
  -L 127.0.0.1:18227:127.0.0.1:18227 "$FORWARD_USER@$WEB_HOST"
```

Confirm `node_info` through the forward returns the hosted receiver's key.
Treat access to the forward as access to the receiver's RPC. These settings
come from [prover/worker/lib.mjs](../prover/worker/lib.mjs). An isolated
development machine can still point `FIBER_RPC` at its own researcher node.

| Setting | Purpose and default |
| --- | --- |
| `PROOFDESK_SERVER_URL` | Required. App's final HTTPS URL. Plain HTTP works only on loopback. Redirects are refused. |
| `PROOFDESK_WORKER_TOKEN` | Required. Same credential as the app. |
| `FIBER_RPC` | Set `http://127.0.0.1:18227` explicitly for the hosted SSH forward. |
| `PROOFDESK_BIN` | Prover CLI on the machine running the prover. Defaults to `~/proofdesk-target/release/proofdesk`. |
| `SECRETS_DIR` | Where the CLI writes payment secrets. Defaults to `~/proofdesk-secrets/k`. Use a private directory outside the repo and job scratch. |
| `PROOFDESK_WORKER_DIR` | Job scratch directory. Defaults to `proofdesk-worker` in the OS temp directory. Use a dedicated private location. |
| `PROOFDESK_REPO` | Checkout used for challenge files, prover scripts and WASM. Defaults to the worker's repository. |
| `PROOFDESK_PYTHON` | Invoice checker interpreter. Defaults to `python3`. |
| `PROOFDESK_WORKER_MODE` | Defaults to `native` on Linux and `wsl` on Windows. |
| `PROOFDESK_WSL_DISTRO` | WSL distribution when using that mode. Defaults to `Ubuntu`. |
| `PROOFDESK_POLL_MS` | Delay between polls in milliseconds. Defaults to 3000. |
| `PROOFDESK_PROVE_TIMEOUT_MS` | Proving timeout in milliseconds. Defaults to 360000 and is capped there. |

## Failures and where to look

| Symptom | Look here |
| --- | --- |
| Preflight fails or nginx returns 502 for the app | Read the named preflight error, then `sudo journalctl -u proofdesk.service` and the nginx error log. Check the service account's paths and permissions, both loopback ports and the hub's local `node_info`. |
| TLS fails, browser lacks cross-origin isolation, or WSS never upgrades | Run `nginx -t`, inspect the certificate names and nginx logs, and check the browser's Network and Console panels. Verify the app's COOP, COEP and CSP, plus the WSS name, peer ID and P2P upstream. |
| Stock challenge missing, signature fails, or WASM won't load | Check app startup warnings for refused challenge IDs, verify the stock signatures and key match, and check that both the WASM glue and binary came from the same release. The smoke command names the failing endpoint or artifact. |
| Browser cannot sync CKB or route the invoice | Check browser CORS and HTTPS access to the configured Testnet CKB RPC. Check the hub and researcher's peers, channel state, invoice expiry, and outbound balances. Use `/api/health?offer=<offer-id>` for the app's read-only route check. |
| Hand-off returns 429 or 503 | Check nginx's forwarded address and the app's quota, `/api/config` pool count and pool file permissions. Refill under the operator workflow. Keep handed state retired. |
| Filler refuses or stalls | Read Chrome and filler output. Check operator ledger, funded plain cells, pending funding and hub on-chain funds. Reconcile any funding transaction before retrying. |
| Worker appears offline, jobs wait or offers never arrive | Check `/api/prover` and GPU worker logs. Check the shared token, worker URL, SSH forward, hosted receiver, CUDA CLI, free disk and offer limits. A busy worker can look offline while proving because the app expects a worker request within 30 seconds. |
| No usable stock offer | Inspect invoice expiry, `offers_open`, and whether the staged offer belongs to this exact signed challenge and live researcher node. Refresh expired offers on the GPU machine. |

To roll back an app or proxy change, stop the app and worker, restore the last
tested release and nginx vhost, test the proxy configuration and restart the
app with its current persistent state. Preserve live Fiber databases, all
handed-out state, the sponsor ledger and settlement records. Restoring an old
copy of live channel state can put a second copy of a channel into service.

Local checks run with `node --test deploy/deploy.test.mjs`. The current
smoke probe expects `Cache-Control: no-store` on verifier JavaScript and
reports a failure when the app serves the five-minute asset cache header.
Use Linux to exercise the POSIX file-mode check and the target host to
validate nginx and systemd.
