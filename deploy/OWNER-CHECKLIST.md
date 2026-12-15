# Owner checklist

Run the host commands on the approved Testnet web host. In shell blocks,
variables such as `SITE_HOST`, `HUB_HOST` and `WEB_HOST` are owner-supplied.

1. **Choose the host, release and rollback.** Set the site and hub names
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
   block from [proofdesk.nginx.conf](proofdesk.nginx.conf) with the actual
   names. Test and reload nginx, then issue the certificate.

   ```sh
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot certonly --webroot -w /var/www/proofdesk-acme -d "$SITE_HOST" -d "$HUB_HOST"
   sudo certbot certificates
   ```

   Install both TLS blocks with the issued certificate paths. Run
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

4. **Install keys and settings.** Start with fresh hosted Fiber identities
   and fresh invoices. If retaining an existing channel, arrange a separate
   migration of the complete stopped node state and keys. Keep only one
   running copy of an identity. Stage the approved source files privately
   and install new-host copies with the permissions below. FNN creates a
   fresh Fiber identity in each node's separate state directory.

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
5. **Install and peer the nodes.** From `/opt/proofdesk` run the commands below.
   Enter the hub peer ID from its `node_info` address, then use that
   ID in the `connect_peer` command.

   ```sh
   sudo install -m 0644 deploy/proofdesk{,-fiber-hub,-fiber-researcher}.service /etc/systemd/system/
   sudo systemd-analyze verify /etc/systemd/system/proofdesk{,-fiber-hub,-fiber-researcher}.service
   sudo systemctl daemon-reload
   sudo systemctl enable --now proofdesk-fiber-hub.service proofdesk-fiber-researcher.service
   systemctl is-active proofdesk-fiber-hub.service proofdesk-fiber-researcher.service
   sudo ss -ltnp
   rpc() {
     curl -fsS -H 'Content-Type: application/json' --data "$2" "http://127.0.0.1:$1"
   }
   rpc 8237 '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}'
   rpc 18227 '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}'
   rpc 18227 '{"jsonrpc":"2.0","id":1,"method":"connect_peer","params":[{"address":"/ip4/127.0.0.1/tcp/8228/p2p/'"$HUB_PEER_ID"'"}]}'
   rpc 18227 '{"jsonrpc":"2.0","id":1,"method":"list_peers","params":[]}'
   ```

   Expect distinct node keys, the hub in the researcher's peer list, and
   the four native ports plus the hub WS port bound to loopback. Set
   `PROOFDESK_HUB_WS` using the actual public name and hub peer ID. Set
   `PROOFDESK_RESEARCHER_PUBKEY` to the receiver's actual key. Install the
   complete private server settings with
   `sudo install -m 0640 -o root -g proofdesk "$SERVER_SETTINGS" /etc/proofdesk/server.conf`.
   Check that both Fiber services reconnect after a planned test restart
   before funding channels. [Fiber peer RPC parameters](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-json-types/src/peer.rs)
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
7. **Authorize worker access and stage stock.** Restrict a dedicated SSH
   account for the GPU using a `Match User` block with
   `AllowTcpForwarding local`, `PermitOpen 127.0.0.1:18227` and
   `MaxSessions 0`. Install only the GPU operator's public SSH key.
   Validate with `sudo sshd -t` and reload the host's SSH unit. Verify the
   SSH forward in [README.md](README.md#gpu-worker-settings) using the
   receiving `node_info` check on GPU-side loopback. Generate fresh stock
   offers through that forward, copy the three public artifacts per offer
   over SSH, and stage them under `/var/lib/proofdesk/offers`. Confirm the
   offers match the hosted payee and the signed stock files.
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
   `/#/recorded` to verify its label and live checks. Publish the separate
   video and verifier links only when approved. Run
   [all four rehearsals](states.md) before announcing the public URL.
