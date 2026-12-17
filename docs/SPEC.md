# Proofdesk build spec (v1, 13 Dec 2026)

Fiber's tutorials let you pay blind for a file, or pay after a middleman checks it.
Proofdesk lets you check it yourself, unseen, then pay.

A maintainer publishes a signed rule and names a bounty. A researcher seals an input and
proves that it breaks the rule. The proof conceals the input from the buyer before opening.
The hosted demo server and prover see inputs submitted through the desk. A buyer can verify
the specified failure before deciding whether to purchase. With the maintainer key, the
value supplied by Fiber settlement opens the report.

Entry for the Nervos "Show Me the Use Case: Fiber Network" hackathon. Submissions close
18 Dec 2026 23:59 UTC. New project, user-facing, working hosted demo and video, mocks stated.
Our own dates: full purchase working 15 Dec, video 17 Dec, submit 18 Dec by 12:00 UTC.

## Roles
- Maintainer (buyer): web app, Fiber node running in the browser.
- Researcher (seller): command line prover and a native Fiber node.
- Proofdesk (hub): native Fiber node that routes the payment from buyer to researcher and
  can collect a routing fee. The hub can see the settlement preimage. Visitor reports also
  require the browser's maintainer key. Stock offers use a shared disposable key.

## Challenge
A file `challenges/<id>.json`: `id`, `title`, `repo`, `old_rev`, `rule` (plain words),
`image_id`, `price_shannons`, `network` ("testnet"), `maintainer_pubkey` (secp256k1,
compressed). It names only the old revision. The fixed revision lives in
`challenges/<id>.fix.json` and is used only after purchase.
`challenge_sha256` = sha256 of the challenge file bytes.

1. Primary: nervosnetwork/molecule, old 90a83fc4, fixed e2895756 (PR 117). Rule, for
   `vector BytesVec <Bytes>`: if the lazy `BytesVec::verify` accepts a buffer, every item
   i < len() has a cursor that can be computed and lies inside the buffer.
2. Second: chronotope/chrono, old 3b4af71f, fixed 2e1cd2f5 (PR 1705). Rule: parse, format,
   parse again returns the same value, for formats built from %Y %m %d %H %M %S %.3f %.6f
   %.9f plus literals, years 0 to 9999.

## Proof statement (RISC Zero 3.1.0)
Private: x (1024 bytes, padded), k (32 bytes), e (secp256k1 secret).
Journal: H = sha256(k); E = e*G; M; challenge_sha256; payee node pubkey; tag; C.
The guest derives separate encryption and authentication keys from k and ECDH(e, M).x.
It authenticates the ciphertext and journal fields with HMAC-SHA256. See the
[sealing construction](how-it-works.md#2-prove-the-failure-and-seal-the-input).
The guest panics unless the rule fails on x against the old revision.
Publish only the succinct receipt (the composite one leaks run length).

## Offer
`offers/<offer-id>/`: `receipt.bin`, `invoice.txt`, `meta.json` = {challenge_id, payee}.
Stock offers have precomputed proofs. The desk queues fresh proofs on the hosted worker.
Each offer has its own secret k and invoice.

## Buyer checks, all before the pay button is enabled
1. Receipt verifies against the challenge's `image_id`.
2. Journal `challenge_sha256` matches the challenge file, and M matches its maintainer key.
3. Invoice: `hash_algorithm` sha256, payment hash == H, amount == price, payee == journal
   payee, testnet, not expired.

## Purchase
Store the purchase intent, then send one payment. A timeout stays pending. While the browser
retains the purchase record, reloading resumes the status check without resending the payment.
Created, Inflight and failed status lookups are never resent. A sent payment the node has no
record of may be sent again at most once (`resends` capped at 1), on a press, with the same
invoice and saved fee cap, only when the single hub channel it was paid from is connected
and ready again in this page, carries no offered or received TLC balance and no pending TLCs
when that field is present,
still has the balance saved before paying, and the server's payee check reports the invoice
as unpaid. An expired invoice or refused resend is closed only when the payee check also
reports unpaid; otherwise the offer stays pending.
Closing a tab right after a send can leave the browser's payment wedged: on the live testnet
the reopened node kept the payment Inflight with an offered TLC that the hub never received.
After the reopened channel has been ready for 120 s with the payment still stuck and that
channel still offering a TLC, the page offers "Start over with a fresh offer" only while the
server reports the hub sees nothing in flight on that channel on two separate checks at least
3 s apart (`GET /api/offers/<id>/hub-status?channel=<id>`: `idle`, `busy` or `unknown`, never
`idle` on doubt) and the payee check reports unpaid. An `idle` answer requires offered and
received TLC balances of zero and, when the field is present, no `pending_tlcs` entries; a
missing field is not treated as busy. Each fresh check asks the hub on its own. A stuck episode
ends, and its earlier hub answers are discarded, when the node's payment status changes or the
payment stops looking stuck, or a local check fails. The press asks the hub, the payee and the
hub again. After the second hub answer it re-probes the node's payment and re-reads its one
channel; if the node reports Success or Failed, or the channel is not the same ready channel
with the saved balance and an offered TLC, nothing is abandoned and the normal follow or
success path continues. Otherwise the record becomes `abandoned` (never resent, resumed or
followed) and the challenge is released. The fresh offer is paid over the same channel, which
still holds the stuck TLC; that path is unproven on the live network until the gate's
interrupted run passes with it. The stuck attempt stays in that browser and could in theory
still complete later; if it ever did, you would have paid for two offers and could not open
the first report from this browser.
Record a successful payment even if the opening value cannot be verified. Check
sha256(preimage) == H, the maintainer key and the tag before decrypting. Compare the
revealed input on the old and fixed revisions. The offline kit includes the plaintext
report. The proof covers only the old revision.

## WASM interface (verify-wasm, wasm-bindgen, package in verify-wasm/pkg)
- `verify_receipt(receipt: Uint8Array, image_id_hex: string) -> string`
  JSON {H, E, M, challenge_sha256, payee, tag, C} in hex. Throws on failure.
- `open_report(journal_json: string, k_hex: string, maintainer_privkey_hex: string) -> Uint8Array`
  Returns x. Throws on wrong k, wrong key or bad tag.
- `replay(challenge_id: string, x: Uint8Array, which: "old" | "fixed") -> string`
  JSON {verdict: "fails" | "passes", detail}.

## Fiber
- `@nervosnetwork/fiber-js` 0.10.1 in the browser (needs COOP/COEP headers). Native nodes are
  fnn v0.10.1. Researcher invoice: `new_invoice(payment_preimage=k, hash_algorithm=sha256)`.
- The operator pre-funds a pool of Testnet channels. Browsing the catalogue requires no
  allocation. The browser can claim a channel while reviewing a verified offer, before
  payment. It imports the prepared node's IndexedDB state. Never run two copies of one
  exported state.
- Known Fiber issues to design around: #1791 (a 14 to 30 s disconnect force-closes a
  channel), #1742 (HTTP 429 under concurrent payments). Use two channel pairs, a payment
  queue, a self-payment health check, and a clearly labelled "recorded run" if live fails.
- The browser caps the fee at the greater of 0.5% of the bounty or twice the hub's
  proportional fee, rounded up to a whole shannon.

## Screens and look
Challenges; Purchase (sealed document, the check list, "Pay & open"); Opened report with old
vs fixed replay; Evidence drawer (proof, journal, hash match). Researchers can use the
hosted desk or their own CLI.
Look: an engineering notebook crossed with a receipt. Warm white paper, near-black text, thin
graphite rules, deep green for verified, vermilion for a reproduced failure, monospace for
evidence, a readable sans for decisions. A paper strip over the sealed document separates
when payment settles; the content must truly be unavailable before that, never hidden with
CSS. Status in words as well as colour, reduced-motion support, works on a phone.

## Judge journey (two-minute design target, no wallet, faucet, extension or account)
Open the URL as maintainer -> try an altered offer (rejected, no money moves) -> buy the
genuine one -> report opens -> replay old fails, fixed passes -> download the test.
The wrong-key demonstration uses a random private key. The own-node option exposes the
invoice and accepts a payment preimage.

## Stated as mocked or limited
Testnet only. Operator-funded channels. Disposable demo maintainer key. Precomputed stock
proofs. Public historical bugs. No production confidentiality claim until
the encryption is independently reviewed. Prior art to name: Fiber docs tutorials on
paying to unlock, ZKCP, PCP, zkPoEX.

## Out of scope
On-chain court or bond, signed-offer documents, a challenge editor, a token.

## Repo layout
prover/ (Rust: shared core, guest, host CLI), verify-wasm/, app/ (server and web),
challenges/, offers/ (generated, ignored), docs/. A fresh clone must be able to run
`make verify` to check a published offer's proof locally.

## Changes after review 1 (13 Dec); these override the text above
- Keys: shared = ECDH(e, M).x. enc_key = sha256("proofdesk/v1/enc" || k || shared),
  mac_key = sha256("proofdesk/v1/mac" || k || shared). C = x XOR sha256 keystream(enc_key).
  tag = HMAC-SHA256(mac_key, H || E || M || challenge_sha256 || payee || C).
  `open` checks public_key(private key) == M and sha256(k) == H, compares in constant time,
  and caps the size of a receipt before decoding it. Dev mode is disabled in every verifier.
- Chrono rule: each date or time field at most once, at most one fractional specifier.
- Buyer checks also require: journal M equals both the challenge's key and the buyer's own
  key; the challenge id matches and its network is testnet; the invoice has no UDT script, no
  duplicated attributes and an explicit expiry. All checks run again at the moment of payment.
- One purchase per payment hash, and none while the same challenge has an open or settled one.
  An error from a status query leaves a payment pending; only an explicit answer from the node
  marks it failed.
- Operator signing: only plain CKB inputs and change (no type script, empty data), exactly one
  sponsored output carrying the Fiber funding lock, a total spend cap and a rate limit. The
  operator key and signing routes are never reachable from the public server.
- Stated limit: the browser node belongs to the visitor, so a visitor can keep the sponsored
  testnet CKB of one channel. The caps bound the loss.
- Review 3: challenges/<id>.sig = ECDSA-secp256k1-SHA256 by the maintainer key over "proofdesk/v1/challenge-signature" || sha256(file), 64-byte r||s low-s hex; buyers (WASM `verify_challenge_signature(bytes, sig_hex, pubkey_hex) -> bool`), the CLI and `make verify` check it, the buyer with their own key, before Pay.

## Version 2: the maintainer and researcher screens (14 Dec); overrides earlier text
This replaces "challenge editor: out of scope". A visitor can play both sides with their own
key: create and sign a challenge, prove an example at the researcher's desk, then buy it.

### Programs and ids
A program is one of `molecule-117`, `chrono-1705`; repo, rule, old_rev and image_id are fixed
per program and come from the stock challenge file. A visitor challenge has id
`<program>-u<16 hex>`. The program of an id is the id without that suffix; it selects the rule
for `replay` and the `.fix.json` file. Offer ids stay `<challenge id>-<16 hex>`.

### Maintainer
- "Your maintainer key": 32 random bytes made in the browser, kept in localStorage, never sent
  to any server; show the public key, allow saving and loading it as a file. Stock challenges
  keep the demo key.
- "New challenge": pick a program, price 1 to 5 CKB, expiry 1 to 30 days, optional name (at
  most 60 characters). Sign and publish. The file is JSON with fields, in this order: id,
  title, repo, old_rev, rule, image_id, price_shannons, network, maintainer_pubkey,
  expires_at (ISO 8601 UTC). The signature is over the exact bytes, same scheme as sign.mjs.
- Visitor challenges are unlisted: the creator's browser remembers them and anyone with the
  link can open them. The browser requires the matching key before offering payment.
  A third party can pay the invoice separately, but only the maintainer can sign fulfilment.

### Researcher's desk (`#/desk/<challenge id>`)
Shows the signed rule, price and expiry, checked in the browser. Input form per program, in the
CLI's JSON shape (chrono {format, text}; molecule {buffer_hex}); "use the known public
example"; "try it" replays on the old revision in the browser before anything is sent. "Prove
and send sealed offer" is enabled only when the input breaks the rule. Then show the real
state: queued with position, proving with elapsed seconds, offer ready (link to buy), or
failed with the reason. List this browser's submissions with waiting or paid.
Say plainly: in this demo the input goes to our demo prover, which creates the proof and holds
the payment key, and the money goes to the demo researcher's node. A real researcher runs the
prover and a Fiber node themselves; show the commands.

### HTTP API (server: app/; worker: prover/worker/)
- GET /api/programs -> [{program, title, repo, rule, old_rev, image_id}]
- POST /api/challenges {challenge_b64, signature} -> {id}. The server verifies the signature
  and that every program field equals the program's; it stores the exact bytes outside the
  repository. Same-origin JSON, rate limited, total cap, expired ones removed.
- GET /api/challenges/<id> -> {id, challenge, challenge_sha256, offers_open, fulfilled};
  /file and /signature work for visitor challenges too.
- POST /api/jobs {challenge_id, input} -> {job_id}. Same-origin JSON, input at most 4 KB,
  5 per address per hour, at most 10 waiting.
- GET /api/jobs/<job_id> -> {status: "queued"|"proving"|"ready"|"failed", position,
  elapsed_ms, offer_id, error}
- Worker routes, only when PROOFDESK_WORKER_TOKEN is set (24+ characters), bearer token
  compared in constant time:
  - GET /api/worker/next -> 204, or {job_id, challenge_id, challenge_b64, signature, input}
  - POST /api/worker/jobs/<job_id>/done {offer_id, receipt_b64, invoice, meta} -> {offer_id}
    (body at most 2 MiB; the server checks the ids and writes the offer folder atomically)
  - POST /api/worker/jobs/<job_id>/fail {error}
  A job taken but not finished within 10 minutes fails.

### Worker (`prover/worker/`)
Runs on the machine that has the prover and the researcher's node, polls the server
(PROOFDESK_SERVER_URL, so it also serves a hosted copy without opening a port), one job at a
time. It checks the challenge signature and program itself, proves with the CLI, runs the same
offer and invoice checks as make-offers.sh, and keeps k on its own machine. No visitor value
is ever placed in a shell command line.

### New WASM exports
- `maintainer_public_key(privkey_hex) -> string` (throws on an invalid key)
- `sign_challenge(challenge: Uint8Array, privkey_hex) -> string` (128 hex)
- `encode_input(program: string, input_json: string) -> Uint8Array` (1024 bytes, as the CLI)
- `replay` accepts visitor ids.

### Changes after review 4 (override the text above)
- The key a buyer checks against follows from the challenge id opened: stock ids use the demo
  key, visitor ids only this browser's own key. A visitor challenge must have an expiry, and
  paying needs more than 5 minutes left. A purchase keeps the files it was checked against.
- A visitor challenge is fulfilled only when its maintainer signs that they paid
  (POST /api/challenges/<id>/fulfilled); the summary also reports offers_paid.
- A job is accepted only if the input breaks the rule; one active job per address; none while 3
  unpaid offers wait. At most 3 open challenges per address (fulfilled ones do not count).
  Expired ids are not reused; unpaid offers are capped at 3 per challenge and 500 in total.
- The worker accepts only an https or local server URL and proves for at most 6 minutes.

## Hosted Testnet demo

The web host runs the hub and receiving researcher as two supervised Fiber
nodes with separate keys and state. The GPU worker polls the app over HTTPS
and uses a private loopback SSH forward to issue invoices on the receiving
node. The hosted receiver can settle existing invoices while the GPU is off.
See the [hosting guide](../deploy/README.md) and [rehearsal runbook](../deploy/states.md).
