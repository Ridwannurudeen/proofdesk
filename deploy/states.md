# Four hosting rehearsals

Use the approved Testnet rehearsal host with dedicated rehearsal inventory
and a fresh browser session for each purchase. Never run the stock purchase
test (`HOSTED_MODE=buy`) on live inventory. It pays two real Testnet
invoices and claims one funded browser channel from the pool. Keep two
unexpired genuine stock offers, funded browser channel exports, and one
real recorded purchase loaded before starting.
The recorded offer must already be consumed. Put the fallback video,
static verifier and download on independently hosted URLs and have both
links open in another tab.

From a second machine run the matching Chrome command below after each
change. Run the HTTP-only probe from the repository root with
`node deploy/rehearse.mjs "https://$SITE_HOST"` to see which state the
public API reports. A nonzero exit indicates a failed check.

The reference layout uses shared Ubuntu 24.04 and nginx 1.24 with the
site at `/etc/nginx/sites-available/proofdesk`. Each name has its own Let's
Encrypt certificate from `/var/www/proofdesk-acme`. The app at
`proofdesk.example` proxies to `127.0.0.1:8793` with HTTP/2, gzip and a
five-minute asset cache policy. The hub at `hub.proofdesk.example` proxies
WSS to `127.0.0.1:8238` and returns 426 without an upgrade. Use the hosted
units and their [drop-ins](OWNER-CHECKLIST.md#fiber-service-drop-ins).
The old PC copies of both Fiber identities are retired. Leave them offline
in every rehearsal. The GPU worker can poll the app over HTTPS and use
its [restricted forward](README.md#gpu-worker-settings) to reach the hosted
researcher's RPC while both PC copies stay offline.

Run the browser rehearsal from `app/`, using the approved site hostname
in `SITE_HOST`. Chrome uses the same lookup as `hosted-journey.mjs`.
Set `PROOFDESK_CHROME` to the Chrome executable if it is installed outside
the default locations. `HOSTED_TIMEOUT_MS` defaults to 15000.
`HOSTED_RESOLVE` accepts comma-separated `hostname=IPv4` pairs for Chrome.
Use public DNS for the independent fallback URLs.

The browser rehearsal reads the catalogue, runs the public example locally
at the desk and opens the recording in C. It leaves the proof submission
control untouched and never visits an individual offer or claims a channel.
The stock price and review link show what a visitor can see. Check invoice
expiry and payment routing in the separate owner purchase rehearsal in A.

## A. App, hub, receiver and worker online

```sh
HOSTED_URL="https://$SITE_HOST" EXPECT_STATE=A node test/e2e/states-journey.mjs
```

1. On the host run `systemctl is-active proofdesk.service proofdesk-fiber-hub.service proofdesk-fiber-researcher.service`.
   Check for three active units. Start the GPU worker and forward as in
   [README.md](README.md#gpu-worker-settings). Run the probe and expect
   **A: All online**.
2. Open `/app#/maintainer` and publish a signed visitor challenge. Use its desk
   link, try the known example and submit it. Expect **Prover online** and
   the job to move from queued to proving to ready. Follow the offer link.
3. On **Review and pay**, wait for the signed challenge, proof binding and
   invoice checks to pass. Pay once using Testnet funds and wait. Expect
   **Report opened** and the old revision to fail. Apply the fix and see
   the fixed replay pass. Save the **Download offline replay kit** ZIP.

Say “The worker made this proof for the signed challenge. The browser
verified it, and the Testnet payment delivered the key that opened the report.”

## B. GPU worker off, stock inventory on sale

```sh
HOSTED_URL="https://$SITE_HOST" EXPECT_STATE=B node test/e2e/states-journey.mjs
```

1. Wait until the GPU worker is idle, then stop it using its supervisor
   and close its SSH forward. Leave the app and both Fiber units active.
   Wait at least 31 seconds after the last worker request. Expect
   **B: GPU worker offline** from the probe. For a stock-only rehearsal
   use a fresh browser and a rehearsal catalogue stocked with genuine
   stock offers. Existing visitor offers, if present, remain available
   to their own maintainers.
2. The browser check opens the stock desk and looks for **Prover offline**,
   the fresh proof pause, and **Browse precomputed offers**. The desk
   still runs the public example locally. Jobs submitted by visitors wait
   for the worker. The catalogue still shows the price and the review link.
3. Keep the worker off for the next step or restart it and confirm its
   heartbeat. An active proof can also leave a gap between heartbeats.

Say “The GPU worker is offline. This rehearsal is using precomputed
genuine stock offers. Their invoices still settle on the hosted receiver.”

## C. Receiving node down, app and hub up

```sh
HOSTED_URL="https://$SITE_HOST" EXPECT_STATE=C node test/e2e/states-journey.mjs
```

1. Verify the recording first. Leave the app and hub running, then on
   the hosted Testnet rehearsal machine run
   `sudo systemctl stop proofdesk-fiber-researcher.service`.
   Expect **C: Receiving node unavailable** with the recording URL.
2. From a fresh browser, check the catalogue for **The payment desk is
   paused** and **See a recorded purchase**.
3. Use that link to open `/app#/recorded`. Expect
   **The payment, as recorded**, its timestamp and no Pay button.
   Check the proof and replay results where the browser can run them.
   If a check prevents a new replay, the page labels the earlier replay
   results accordingly.
4. Start the receiver with
   `sudo systemctl start proofdesk-fiber-researcher.service`. Verify
   the peer and channel state with the owner checklist before accepting
   another purchase.

Say “The receiving node is offline. This page shows the payment from an
earlier real Testnet purchase. The checks marked as running now are being
run in this browser.”

## D. App down

Stage the static directory from the repository root with Node 22 or newer.
Use a new output directory for each build. The last two arguments are optional.
Omit both for local verifier testing before the final film is available.

```sh
node deploy/build-fallback.mjs out-fallback "https://$SITE_HOST/app" "$APPROVED_MP4" "$APPROVED_REPO_URL"
node --test deploy/fallback.test.mjs
```

The test uses Python 3 to extract the ZIPs, Chrome to verify both sealed
sample packages from the extracted files, and Node to run both the
`chrono-1705` public replay kit and the synthetic comparison. The builder
also verifies every written ZIP, entry hash, signed sample and offline
replay at build time. The test does not publish anything or check video playback.

After publication approval, serve the contents of `out-fallback/` at the
root of the independent HTTPS origin. Keep its file layout, including
`wasm/`. Serve the modules as JavaScript, the WASM as `application/wasm`,
the ZIPs as `application/zip` and the film as `video/mp4`. Set `VIDEO_URL`
to the origin's `/demo.mp4` and `BUNDLE_URL` to `/proofdesk-verifier.zip`
as absolute URLs. The film is separate from the downloadable verifier.
Use a clean browser and check the landing page before the outage rehearsal.

From `app/`, when the approved rehearsal host is unavailable, run

```sh
HOSTED_URL="https://$SITE_HOST" EXPECT_STATE=D \
  FALLBACK_VIDEO_URL="$VIDEO_URL" VERIFIER_URL="$BUNDLE_URL" \
  node test/e2e/states-journey.mjs
```

Use final URLs that return HTTP 200 without a redirect. The script
checks the response status and media type for each URL. Playback and proof
verification are the manual checks below.

1. On the rehearsal host run `sudo systemctl stop proofdesk.service`.
   Leave nginx and both Fiber units up. From outside, expect the site
   to return an upstream error and the probe to report **D: App unavailable**.
2. Open the independent landing page in a fresh browser. Confirm the
   video plays from start to finish and confirm the repository link (when
   configured) opens the source code and docs. As a manual check, confirm
   that `/chrono-1705-replay-kit.zip` on the hosted fallback returns HTTP 200
   with a ZIP content type (`application/zip`). Download both sample packages
   and verify each in the hosted `verify.html`. Download and extract the
   verifier ZIP (`proofdesk-verifier.zip`). It includes the static verifier,
   signed challenges, sample receipts, metadata, licences,
   `chrono-1705-replay-kit.zip` and the separate `synthetic-replay.zip`.
3. With the app still down, serve the extracted static bundle locally with
   `python3 -m http.server 8765 --bind 127.0.0.1 --directory "$VERIFIER_DIR"`.
   On Windows use `python`. Visit `http://127.0.0.1:8765/verify.html`.
   Select each `.package.json` in `samples/` and click **Verify proof**.
   Expect **Challenge signature, proof and bindings verified** twice.
   The individual challenge and signature in `challenges/` also work
   with the corresponding receipt and metadata in `samples/<id>/`.
4. Download and extract `chrono-1705-replay-kit.zip`, then run
   `node replay.mjs` in its directory with Node 22 or newer (no network
   needed). Expect signature check PASS, input check PASS, old revision
   FAILS, fixed revision PASSES and `Result: PASS (old fails, fixed passes)`.
   This kit pairs the signed `chrono-1705` challenge with the repository's
   public failing example (`prover/inputs/chrono-1705.bad.json`). The stock
   programs reproduce real, already fixed historical bugs for demonstration
   only, and this offline replay does not verify a payment, open a sealed
   report or use Fiber.
5. Open `rehearsal.html` and choose **Try an altered copy** and **Check signature**.
   Expect a mismatch that blocks comparison. Restore the original and check it.
   Download and extract `synthetic-replay.zip`, then open its HTML file offline
   or run `node replay.mjs` in its directory. The old label `1 reports` fails.
   The revised version passes all three counts. This synthetic wording example
   has an independent sample key. It is not a proof of payment or opening.
6. Stop your temporary static server,
   start Proofdesk again with `sudo systemctl start proofdesk.service`,
   and repeat the smoke check.

Say “The live site is unavailable. The video shows the Testnet run.
You can verify both sealed samples, run the chrono-1705 public replay kit
and run a separate synthetic comparison locally.”
