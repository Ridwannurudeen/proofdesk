# Four hosting rehearsals

Use the approved Testnet rehearsal host and a fresh browser session for
each purchase. Keep two unexpired genuine stock offers, funded browser
channel exports, and one real recorded purchase loaded before starting.
The recorded offer must already be consumed. Put the fallback video,
static verifier and download on independently hosted URLs and have both
links open in another tab.

From a second machine run `node deploy/rehearse.mjs "https://$SITE_HOST"`
after each change. A–D are identified states, including D when the config
request is unreachable from your probe. A nonzero exit means the responses
are inconsistent or a required condition is missing. Stock counts come
from the challenge listing. The probe leaves inventory alone. Check
invoice expiry, signature, proof, and live routes in the browser.

## A. App, hub, receiver and worker online

1. On the host run `systemctl is-active proofdesk.service proofdesk-fiber-hub.service proofdesk-fiber-researcher.service`.
   Check for three active units. Start the GPU worker and forward as in
   [README.md](README.md#gpu-worker-settings). Run the probe and expect
   **A: All online**.
2. Open `/#/maintainer` and publish a signed visitor challenge. Use its desk
   link, try the known example and submit it. Expect **Prover online** and
   the job to move from queued to proving to ready. Follow the offer link.
3. On **Review and pay**, wait for the signed challenge, proof binding and
   invoice checks to pass. Pay once using Testnet funds and wait. Expect
   **Report opened** and the old revision to fail. Apply the fix and see
   the fixed replay pass. Save the **Download offline replay kit** ZIP.

Say “The worker made this proof for the signed challenge. The browser
verified it, and the Testnet payment delivered the key that opened the report.”

## B. GPU worker off, stock inventory on sale

1. Wait until the GPU worker is idle, then stop it using its supervisor
   and close its SSH forward. Leave the app and both Fiber units active.
   Wait at least 31 seconds after the last worker request. Expect
   **B: GPU worker offline** from the probe. For a stock-only rehearsal
   use a fresh browser and a rehearsal catalogue stocked with genuine
   stock offers. Existing visitor offers, if present, remain available
   to their own maintainers.
2. Open `/#/desk/<stock-id>` and check for **Prover offline**. The desk
   explains that new jobs wait for the worker. Return to `/#/`, choose
   a stocked challenge and use **Review and pay**. Expect the same
   proof, invoice, payment and replay screens as in A.
3. Keep the worker off for the next step or restart it and confirm its
   heartbeat. An active proof can also leave a gap between heartbeats.

Say “The GPU worker is offline. This rehearsal is using precomputed
genuine stock offers. Their invoices still settle on the hosted receiver.”

## C. Receiving node down, app and hub up

1. Verify the recording first. Leave the app and hub running, then on
   the hosted Testnet rehearsal machine run
   `sudo systemctl stop proofdesk-fiber-researcher.service`.
   Expect **C: Receiving node unavailable** with the recording URL.
2. From a fresh browser, open a stock offer and wait for its route
   check. The sponsored **Pay … & open** button should be disabled.
   Expect the no-payment-route message and **See a recorded run instead**
   on a verified offer. A displayed invoice for an external node is
   evidence only for this rehearsal. Do not copy it into a wallet.
3. Open `/#/recorded` directly or use the recorded-run link. Expect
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

1. On the rehearsal host run `sudo systemctl stop proofdesk.service`.
   Leave nginx and both Fiber units up. From outside, expect the site
   to return an upstream error and the probe to report **D: App unavailable**.
2. Open the independently hosted video. Confirm it plays from start to
   finish. Download the verification bundle from its independent URL.
   It should contain `samples/`, the matching `challenges/`, a static
   copy of `verify.html` with its JS, CSS and WASM, and the replay kit.
3. With the app still down, open the independent `verify.html` or serve
   the extracted static bundle on your machine with
   `python3 -m http.server 8765 --bind 127.0.0.1 --directory "$VERIFIER_DIR"`.
   Visit `http://127.0.0.1:8765/verify.html`. Use the signature and challenge
   from `challenges/` with the matching sample receipt and metadata.
   Expect **Challenge signature, proof and bindings verified**. For the static
   copy put `app/web/verify.html`, `app/web/js/` and `app/web/css/` at the
   static root and copy `verify-wasm/pkg/` to `wasm/`. Serve only public
   artifacts. Keep the JS modules and WASM available from the same origin.
4. Extract the replay kit and run `node replay.mjs` in its directory.
   Expect the signed challenge and input checks to pass and the old
   revision to fail while the fixed revision passes. The kit runs
   Proofdesk's copy of the rule. Stop your temporary static server,
   start Proofdesk again with `sudo systemctl start proofdesk.service`,
   and repeat the smoke check.

Say “The live site is unavailable. The video shows the Testnet run.
You can verify the sealed sample and run the replay locally with the
download.”
