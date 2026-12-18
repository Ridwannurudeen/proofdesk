# Owner checklist

Run the host commands on the approved Testnet web host. In shell blocks,
variables such as `SITE_HOST`, `HUB_HOST` and `WEB_HOST` are owner-supplied.

1. **Check the host, release and rollback.** The reference host is shared
   Ubuntu 24.04 with nginx 1.24. Set the site and hub names
   and pick a separate service for the fallback video and verification
   bundle. Confirm the VPS has room for two persistent Fiber databases and
   browser channel inventory. On the host, stage the reviewed release under
   `/opt/proofdesk`. Record `git rev-parse HEAD` on both machines and compare.
   Run `node --version` (22 or later), `cd /opt/proofdesk/app && npm ci`,
   and `/usr/local/bin/fnn --version` (0.10.1). Keep the previous tested
   checkout and proxy settings for rollback. Keep the current Fiber databases
   and app state through any release rollback.
2. **Point DNS at nginx and issue TLS.** Set the site and hub A records to
   the host's public IPv4 address. Add AAAA only for a working IPv6 listener.
   From outside, check `dig +short "$SITE_HOST" A` and
   `dig +short "$HUB_HOST" A`, and query AAAA too. Create the webroot with
   `sudo install -d -m 0755 /var/www/proofdesk-acme`. Install the port-80
   block from [proofdesk.nginx.conf](proofdesk.nginx.conf) at
   `/etc/nginx/sites-available/proofdesk` with the actual names. Enable that
   site, then test and reload nginx. Issue one Let's Encrypt certificate
   per name.

   ```sh
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot certonly --webroot -w /var/www/proofdesk-acme --cert-name "$SITE_HOST" -d "$SITE_HOST"
   sudo certbot certonly --webroot -w /var/www/proofdesk-acme --cert-name "$HUB_HOST" -d "$HUB_HOST"
   sudo certbot certificates
   ```

   Install both TLS blocks with the certificate and private key paths for
   their respective names. Check the app's HTTP/2 listener, gzip types and
   five-minute asset cache block. Run
   `sudo nginx -t && sudo systemctl reload nginx` again, then
   `sudo certbot renew --dry-run`. From outside, check
   `curl -sS -o /dev/null "https://$SITE_HOST/"` and
   `curl -sS -o /dev/null -w '%{http_code}\n' "https://$HUB_HOST/"`.
   Expect 426 on the hub without a WebSocket upgrade. [Certbot webroot instructions](https://eff-certbot.readthedocs.io/en/stable/using.html#webroot)
3. **Provision users and private state.** On a fresh host, create the
   service accounts and directories below. On an existing host inspect
   ownership with `stat -c '%U:%G %a %n' <path>` first. Use the two config
   copies and loopback ports in [README.md](README.md#order-of-operations).

   ```sh
   for service_user in proofdesk proofdesk-hub proofdesk-researcher; do
     getent passwd "$service_user" >/dev/null ||
       sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$service_user"
   done
   sudo install -d -m 0755 /etc/proofdesk
   sudo install -d -m 0700 -o proofdesk -g proofdesk /var/lib/proofdesk /var/lib/proofdesk-filler
   sudo install -d -m 0700 -o proofdesk -g proofdesk /var/lib/proofdesk/{pool,pool/ready,pool/handed,offers,visitor}
   sudo install -d -m 0700 -o proofdesk-hub -g proofdesk-hub /var/lib/proofdesk-fiber-hub{,/ckb}
   sudo install -d -m 0700 -o proofdesk-researcher -g proofdesk-researcher /var/lib/proofdesk-fiber-researcher{,/ckb}
   sudo install -m 0640 -o root -g proofdesk-hub "$HUB_CONFIG" /etc/proofdesk/hub.yml
   sudo install -m 0640 -o root -g proofdesk-researcher "$RESEARCHER_CONFIG" /etc/proofdesk/researcher.yml
   ```

4. **Install keys and settings.** The hosted deployment uses the identities
   and channels moved from the owner's PC. For an identity transfer, follow
   [cold-copy migration](#cold-copy-migration) and use the keys from the
   migrated state. For fresh nodes, install their CKB funding keys at the
   paths below. Stage the approved source files privately.

   ```sh
   sudo install -m 0600 -o proofdesk-hub -g proofdesk-hub "$HUB_CKB_KEY" /var/lib/proofdesk-fiber-hub/ckb/key
   sudo install -m 0600 -o proofdesk-researcher -g proofdesk-researcher "$RESEARCHER_CKB_KEY" /var/lib/proofdesk-fiber-researcher/ckb/key
   sudo install -m 0600 -o proofdesk -g proofdesk "$DEMO_KEY_FILE" /var/lib/proofdesk/demo-maintainer.key
   sudo install -m 0600 -o proofdesk -g proofdesk "$OPERATOR_KEY_FILE" /var/lib/proofdesk-filler/operator.key
   sudo install -m 0600 -o proofdesk -g proofdesk "$FILLER_SETTINGS" /var/lib/proofdesk-filler/filler.conf
   ```

   Compare `stat` output for the destinations against the modes and owners
   above. In filler settings set `PROOFDESK_OPERATOR_KEY_FILE` to the installed
   key path and `TMPDIR` to a private directory under the filler state path.
   Put the shared worker credential in private settings on the two machines.
   Keep the same demo key and signed stock challenges on the GPU and host.
   The app exposes the disposable demo maintainer key. [Fiber Testnet key setup](https://github.com/nervosnetwork/fiber/blob/v0.10.1/docs/public-nodes.md)
5. **Install and peer the nodes.** Install the base units from
   `/opt/proofdesk` and add the [Fiber service drop-ins](#fiber-service-drop-ins)
   before starting the nodes. For a migration, verify both extracted
   directories and retire the source copies before running the start commands.
   Enter the hub peer ID from its `node_info` address, then use that
   ID in the `connect_peer` command.

   ```sh
   sudo install -m 0644 deploy/proofdesk{,-fiber-hub,-fiber-researcher}.service /etc/systemd/system/
   # Install the Fiber service drop-ins before running the remaining commands.
   sudo systemd-analyze verify /etc/systemd/system/proofdesk{,-fiber-hub,-fiber-researcher}.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now proofdesk-fiber-hub.service
   sudo systemctl enable --now proofdesk-fiber-researcher.service
   systemctl is-active proofdesk-fiber-hub.service proofdesk-fiber-researcher.service
   sudo ss -ltnp
   rpc() {
     curl -fsS -H 'Content-Type: application/json' --data "$2" "http://127.0.0.1:$1"
   }
   rpc 8237 '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}'
   rpc 18227 '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}'
   rpc 18227 '{"jsonrpc":"2.0","id":1,"method":"connect_peer","params":[{"address":"/ip4/127.0.0.1/tcp/8238/p2p/'"$HUB_PEER_ID"'"}]}'
   rpc 18227 '{"jsonrpc":"2.0","id":1,"method":"list_peers","params":[]}'
   ```

   Expect distinct node keys, the hub in the researcher's peer list, and
   four loopback ports. The hub uses 8237 for RPC and shares 8238 between
   native P2P and WS. The researcher uses 18227 for RPC and 18228 for P2P. Set
   `PROOFDESK_HUB_WS` using the actual public name and hub peer ID. Set
   `PROOFDESK_RESEARCHER_PUBKEY` to the receiver's actual key. Install the
   complete private server settings, including `PROOFDESK_PORT=8793`, with
   `sudo install -m 0640 -o root -g proofdesk "$SERVER_SETTINGS" /etc/proofdesk/server.conf`.
   Confirm the peers and existing channels before funding any additional
   channels. [Fiber peer RPC parameters](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-json-types/src/peer.rs)
6. **Approve testnet funding and check the route.** In your CKB Testnet wallet,
   verify the three recipient addresses against your hub, researcher and
   separate operator funding wallets. Transfer plain CKB for channel reserves
   and fees, and set a per-channel and lifetime sponsorship budget before
   funding the operator. Wait for confirmation and check the operator's
   usable plain cells with the first command below. Verify researcher funds
   in the funding wallet. Open each approved channel only once and wait for
   it to become ready before opening the second.

   ```sh
   sudo -u proofdesk node --env-file=/etc/proofdesk/server.conf --env-file=/var/lib/proofdesk-filler/filler.conf app/tools/status.mjs 1
   sudo -u proofdesk node --env-file=/etc/proofdesk/server.conf app/tools/hub-ops.mjs open "$ROUTE_CKB"
   sudo -u proofdesk node --env-file=/etc/proofdesk/server.conf app/tools/hub-ops.mjs status
   ```

   Confirm the output shows the intended slots and balances, and two enabled
   `ChannelReady` routes with enough outbound and return capacity. With
   the same server settings, `app/tools/hub-ops.mjs health` sends one real
   Testnet self-payment. Check its reported success before recording.
7. **Authorize worker access and stage stock.** Give the dedicated SSH
   forwarding account a `/usr/sbin/nologin` shell. Use a `Match User` block with
   `AllowTcpForwarding local`, `PermitOpen 127.0.0.1:18227` and
   `MaxSessions 0`. Install only the dedicated GPU forwarding public key
   with these options at the start of its `authorized_keys` line.

   ```text
   restrict,port-forwarding,permitopen="127.0.0.1:18227"
   ```

   Validate with `sudo sshd -t` and reload the host's SSH unit. Verify the
   SSH forward in [README.md](README.md#gpu-worker-settings) using the
   receiving `node_info` check on GPU-side loopback. Generate fresh stock
   offers through that forward. Use the operator's separate SSH access to
   copy and stage the three public artifacts per offer under
   `/var/lib/proofdesk/offers`. Confirm the offers match the hosted payee
   and the signed stock files.
   [OpenSSH authorized_keys options](https://man.openbsd.org/sshd#AUTHORIZED_KEYS_FILE_FORMAT)
8. **Fill the pool, start and check from outside.** With the public app
   stopped and TLS and both nodes up, run from `/opt/proofdesk`:

   ```sh
   sudo -u proofdesk node --env-file=/etc/proofdesk/server.conf \
     --env-file=/var/lib/proofdesk-filler/filler.conf app/tools/fill-pool.mjs "$POOL_COUNT" "$CHANNEL_CKB"
   sudo -u proofdesk node --env-file=/etc/proofdesk/server.conf deploy/preflight.mjs
   sudo systemctl enable --now proofdesk.service
   node deploy/smoke.mjs "https://$SITE_HOST"
   ```

   Start the GPU worker, verify state A with
   `node deploy/rehearse.mjs "https://$SITE_HOST"` and check WebSocket
   Upgrade in the browser. Enable the recording with
   `PROOFDESK_RECORDED_RUN` pointing to the real paid-run file and retain
   the matching settled offer state. After restarting the app with that
   setting, fetch `/api/config` and check `recordedRun: true`, then open
   `/app#/recorded` to verify its label and live checks. Publish the separate
   video and verifier links only when approved. Run
   [all four rehearsals](states.md) before announcing the public URL.

   On an upgrade from a release without the quarantine sweep, retire the
   offers known to be tainted once, with `proofdesk.service` stopped (the
   server rewrites `retired.json` from memory), before starting it:
   `runuser -u proofdesk -- node --env-file=/etc/proofdesk/server.conf deploy/retire-offers.mjs <offer id>...`
   (the ids are listed in [the gate notes](gate.md)).

   Never run the stock purchase test (`HOSTED_MODE=buy`) on live inventory.
   It consumes two genuine Testnet offers and one funded channel export.

## Fiber service drop-ins

Keep the password for each fnn service in a separate root-owned file with
mode 0600. Set `FIBER_SECRET_KEY_PASSWORD` in that file. Install the hub
drop-in under `/etc/systemd/system/proofdesk-fiber-hub.service.d/`.

```ini
[Service]
EnvironmentFile=/etc/proofdesk/fiber-hub.env
MemoryMax=700M
CPUQuota=100%
```

Install the same settings under
`/etc/systemd/system/proofdesk-fiber-researcher.service.d/` with
`EnvironmentFile=/etc/proofdesk/fiber-researcher.env`. Use a `.conf` file
in each directory. Reload systemd before starting the services.
[systemd environment files](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#EnvironmentFile=)
[systemd resource limits](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html)

## Cold-copy migration

1. Drain payments and stop work that writes to node state. Record each
   node's public identity and channel IDs. Stop both source nodes and
   disable their launchers. Verify both have exited before copying state.
2. Make a private archive of each complete stopped state directory, including
   its keys and channel database. Create SHA-256 manifests using paths relative
   to each source directory and transfer the archives and manifests privately.
3. With the destination nodes stopped, extract the archives into
   `/var/lib/proofdesk-fiber-hub` and `/var/lib/proofdesk-fiber-researcher`.
   Verify all extracted files against the manifests before starting either
   service. Check directory nesting, service ownership, permissions and the
   password files. Keep both source copies retired and outside their old
   startup paths. They must never run again.
4. Start each hosted identity once as in step 5, hub first, then researcher. Compare their
   public identities and channel IDs with the source baseline, and check that
   peers reconnect before releasing the app. Preserve the current hosted
   databases through an app or proxy rollback.
