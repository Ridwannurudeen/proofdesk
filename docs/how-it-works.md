# How Proofdesk works

A signed challenge fixes the bounty terms and the program a researcher has to prove against. An offer ties the proof of a rule failure to a sealed report and a Fiber invoice. The buyer checks the link between all three before sending a payment.

## 1. Sign the challenge

The challenge JSON contains `id`, `title`, `repo`, `old_rev`, `rule`, `image_id`, `price_shannons`, `network` and `maintainer_pubkey`. Visitor challenges also carry `expires_at` and use an ID of the form `<program>-u<16 hex digits>`. The program fixes the repository, old revision, rule and image ID. The fixed revision is recorded separately in the program's `.fix.json` and is used for the post-purchase replay.

`challenge_sha256` is the SHA-256 digest of the exact JSON bytes. The adjacent `.sig` file encodes a low-S, 64-byte `r || s` signature as hex. It uses ECDSA secp256k1 with SHA-256 over `"proofdesk/v1/challenge-signature" || challenge_sha256`. Here `||` means byte concatenation. Editing even the JSON whitespace changes the digest. Stock challenges use the disposable demo key. For visitor challenges, the browser signs using its own locally stored key and the server stores the submitted bytes after validation. [Stock signer](../challenges/sign.mjs) · [Signature verifier](../prover/core/src/challenge_sig.rs) · [Browser publisher](../app/web/js/v2.js) · [Server validation](../app/server/visitor.mjs)

## 2. Prove the failure and seal the input

Each RISC Zero guest takes a padded 1,024-byte private input `x`, a 32-byte payment preimage `k` and an ephemeral secp256k1 secret `e`. It also takes the public inputs `M` (the maintainer public key), `challenge_sha256` and the researcher's Fiber node public key. The guest runs its compiled rule on the old revision and aborts if the rule passes. Otherwise it seals `x` in the guest and commits the journal. The resulting receipt proves that a private input broke the rule and that the same input was sealed in the committed ciphertext. [Molecule guest](../prover/methods/guests/molecule/src/main.rs) · [Chrono guest](../prover/methods/guests/chrono/src/main.rs) · [Host prover](../prover/host/src/prove.rs)

The journal serializes `H`, `E`, `M`, `challenge_sha256`, `payee`, `tag` and `C`, in that order. Their sizes are 32, 33, 33, 32, 33, 32 and 1,024 bytes. The points use compressed secp256k1 encoding. The verifier accepts succinct receipts only, caps the receipt at 1 MiB before decoding, and verifies the receipt against the challenge's guest image ID before returning the journal. [Journal implementation](../prover/core/src/seal.rs) · [Shared receipt verifier](../prover/verify/src/lib.rs)

The proof conceals the input from the buyer before opening. The hosted demo server and prover see the input when it is submitted through the desk. The report is sealed to `M`. The researcher computes the shared point with `e` and `M`. The maintainer uses their private key and the journal's ephemeral public key `E` to obtain the same shared value.

```text
H       = SHA256(k)
E       = e * G
shared  = ECDH(e, M).x
enc_key = SHA256("proofdesk/v1/enc" || k || shared)
mac_key = SHA256("proofdesk/v1/mac" || k || shared)
block_i = SHA256(enc_key || LE32(i)), starting at i = 0
C       = x XOR (block_0 || block_1 || ...)
tag     = HMAC-SHA256(mac_key, H || E || M || challenge_sha256 || payee || C)
```

The tag authenticates the ciphertext together with its payment hash, challenge digest and keys in the journal. Opening checks that the private key corresponds to `M`, checks `SHA256(k)` against `H` and compares the recomputed tag before decrypting. The equality checks use constant-time comparison. The relay can see the preimage during settlement. Opening a visitor report still requires the matching maintainer private key. The stock demo key is public, and the demo server and prover both see inputs submitted through the desk. [Sealing and opening](../prover/core/src/seal.rs) · [WASM exports](../verify-wasm/src/lib.rs) · [Desk disclosure](../app/web/js/v2.js) · [Demo key endpoint](../app/server/index.mjs)

## 3. Make the invoice and check the offer

The researcher node creates a Fiber invoice using `new_invoice` with `payment_preimage = k` and `hash_algorithm = sha256`. Its payment hash is `H = SHA256(k)` and its amount is the signed bounty price in shannons. The public offer folder contains `receipt.bin`, `invoice.txt` and `meta.json`. The metadata names the challenge and payee. The prover writes `k` separately from those files. [Invoice creation](../prover/host/src/fiber.rs) · [Offer format](../prover/host/src/offer.rs) · [CLI](../prover/host/src/main.rs)

The browser checks the following before offering payment:

| Item | Required checks |
| --- | --- |
| Challenge | The ID matches the page and the network is `testnet`. Visitor challenges must carry an expiry. Any expiry must parse and be more than five minutes away. |
| Challenge signature | The held buyer key verifies the signature on the exact bytes, and the file names the same public key. The ID selects the key source. Stock IDs use the demo key and visitor IDs require the browser's own key. |
| Receipt | The WASM verifier accepts the receipt against the signed challenge's `image_id`. |
| Journal | `challenge_sha256` matches the exact challenge bytes. `M` matches both the challenge's maintainer key and the buyer's public key. |
| Invoice | The browser's Fiber node can parse it. It has no UDT script or duplicate attributes, uses explicit `sha256`, carries payment hash `H`, charges the exact bounty price, and names the journal payee. The currency is `Fibt` (testnet). The timestamp and explicit expiry put its deadline in the future. |

At payment time the browser fetches and checks the same offer again, including expiry, and compares the invoice and receipt digest with the ones originally shown. A known route failure blocks payment. Before sending, the browser requires a ready channel and a balance that covers the price plus the maximum routing fee. The cap is the greater of 0.5% of the price or twice the hub's proportional fee, rounded up to a whole shannon. [Checks](../app/web/js/checks.js) · [Key selection](../app/web/js/keys.js) · [Fee cap](../app/web/js/util.js) · [Offer loading and payment](../app/web/js/app.js)

## 4. Settle and open

The browser records the payment intent with the checked challenge, signature, offer and agreed fee cap before sending. While it retains the purchase record, it blocks a repeat for the same offer or payment hash. The record also blocks another offer for the challenge while a purchase is in flight or settled. Reloading resumes the existing payment check and never sends anything by itself. If the node explicitly reports no payment for an unconfirmed intent, the browser can mark it lost. A sent payment that the node reports as created or in flight, or whose lookup fails, stays pending. One the node has no record of can be sent again at most once (`resends` capped at 1), on a press, with the same invoice and saved fee cap, only if this page's single hub channel is connected and ready, holds no offered or received TLC balance and no pending TLC entries when that field is present, still has the balance saved before paying, and the server's payee-side check (`get_invoice` on the receiver node) reports the invoice as unpaid. Before releasing an expired invoice or a refused resend as failed, the browser likewise requires the server's payee check to report unpaid; a payment the node reports as `Failed` closes the offer directly. Closing a tab right after a send can lose the browser's payment session; the app cannot ensure recovery in every failure mode, and only resends or releases when both the browser node and the server's payee check agree nothing was paid.

Closing a tab immediately after a send can also leave the browser's payment wedged. On the live testnet the reopened node kept reporting the payment as in flight, with an offered TLC on its channel, while the hub never received it and the invoice stayed open. The app waits until the reopened channel has been ready for 120 s with the payment still stuck. It considers a payment stuck only while its own channel still shows the offered TLC. It then offers "Start over with a fresh offer" only when the server reports, on two separate checks a few seconds apart, that the hub sees nothing in flight on that exact channel and the payee check reports the invoice unpaid. The hub check is `idle` only when the offered and received TLC balances are zero and, when the field is present, `pending_tlcs` is empty; a missing field is not treated as busy, and each fresh check asks the hub on its own. When the node's payment status changes, the payment stops looking stuck, or a local check fails, the stuck episode ends and its earlier hub answers are discarded. At the press it asks the hub, then the payee, then the hub again. After the second hub answer it re-probes the node's payment and re-reads its channel; if the node reports Success or Failed, or the channel is not the same ready channel with the saved balance and an offered TLC, nothing is abandoned and the normal follow or success path continues. Otherwise pressing marks the purchase abandoned, which never sends, resumes or follows it again, and opens a fresh offer. The fresh offer is paid over the same channel, which still holds the stuck TLC in this browser. That path has not been proven on the live network until the release gate's interrupted run has passed with it. The old attempt stays stuck in that browser. If it ever completed later, you would have paid for two offers and could not open the first report from this browser.

When the node reports success, the browser records the purchase as paid. It then checks the returned payment preimage `k` against `H` and uses the maintainer's private key to authenticate and open the report locally. If the check or opening fails, the purchase stays paid. When available, the receipt shows the duration between the node's payment timestamps. The browser identifies the buyer channel when it observes a single eligible channel and its balance falls by the price plus fee. That observation covers the buyer's channel alone.

The app sends a matching `k` to the settlement endpoint to register payment and request the fixed-revision metadata. For a visitor challenge, the app signs a fulfilment statement after opening the report. Reopening requires the saved browser purchase record, the payment preimage and the matching maintainer key. The public verification package alone is insufficient to reopen the report. [Purchase state](../app/web/js/purchases.js) · [Settlement and replay](../app/web/js/app.js) · [Settlement endpoints](../app/server/index.mjs)

The receipt establishes that the sealed input breaks the signed rule on the old revision. Opening the report runs that check again on the revealed input. Choose **Replay on the fixed revision** to compare the corrected version. The offline replay kit contains the plaintext report and a local checker. Its script verifies the challenge signature and runs the two revisions. To verify the original receipt, use the separate verification package or the offline CLI. The proof covers the signed rule and leaves severity, novelty, duplicates and reward eligibility to the maintainer’s review. [Browser replay](../app/web/js/app.js) · [Offline kit](../app/web/js/kit.js)

## 5. Verify the sealed offer independently

The [standalone browser verifier](../app/web/js/public-verifier.js) checks the signature against the key in the challenge, the receipt against its program image ID, and the journal against the challenge digest and recipient. With offer metadata it also checks the challenge ID and payee. Compare the signer and program image ID with independently trusted values. Invoice validity, payment and opening are outside this check.

The [offline CLI](../prover/host/src/offer.rs) checks the same bindings with required metadata and can pin a known maintainer key. See the [README](../README.md#verify-a-challenge-and-offer-without-proofdesks-server) for `make verify` and the explicit `--challenge` form.

The [build specification](SPEC.md#stated-as-mocked-or-limited) lists the Fiber pay-to-unlock tutorials, ZKCP, PCP and zkPoEX as prior work.
