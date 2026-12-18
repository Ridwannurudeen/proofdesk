# Proofdesk

**Verify that a hidden input breaks your rule before paying for the report.**

A maintainer signs a rule and sets a reward. The browser checks that the proof and invoice match the sealed offer. If the maintainer buys it, Fiber settlement supplies the value that opens the report with the maintainer’s key.

## For judges

The two-minute path, on CKB testnet:

1. Open [the hosted site](https://proofdesk.gudman.xyz/) and choose **Open the sealed Molecule report**.
2. Read the signed rule, then let the browser check the proof and the invoice. Checking needs no payment.
3. Set up the payment channel, then pay 1 test CKB.
4. The report opens and replays the input on the old revision.

Where Fiber is used: the work desk runs a Fiber node in the browser tab. The payment goes from that node through the Proofdesk hub to the researcher's node, and the payment secret, together with the maintainer key, opens the sealed report.

What is mocked: testnet only. The operator preloads the buyer's channel with test CKB. The stock reports share a demo maintainer key and use proofs made in advance. The demo server and prover see inputs sent through the desk.

The code is in this repository, under the MIT licence.

## Site entry points

The public landing page at `/` explains proof before payment and verifies only the included public example. It does not initialize the app or its Fiber node. Open `/app` for the work desk. Older `/#/...` bookmarks forward to the same route at `/app#/...`.

The local browser tests use the separate app shell and a mock offer. A workflow or bookmark that assumed the app was the bare root should use `/app`. The current checkout does not identify what is deployed.

## Try it as a maintainer

1. [Open the Proofdesk work desk on Testnet](https://proofdesk.gudman.xyz/app) and review the sealed timestamp report. Check the signed rule, proof and invoice.
2. Try the altered proof. The browser rejects the copy and blocks payment.
3. Return to the genuine offer. If you choose to buy, the browser pays over Fiber with sponsored Testnet CKB once the channel is ready.
4. Compare the result across the two revisions. The offline replay kit contains the plaintext report.

[Verify a sample independently](#verify-a-challenge-and-offer-without-proofdesks-server) without spending Testnet CKB.

The demo has two fixed rules based on public historical bugs. Stock offers share a disposable maintainer key. The demo server and hosted prover see inputs sent through the desk, and the demo researcher’s Fiber node receives the reward. Use public examples only.

### Practice without a wallet

The **Try a signed practice example** link in the footer opens `/rehearsal.html`.
It checks the signature on a public example and compares a report counter before
and after a wording change. Try the altered copy: the signature no longer matches,
so the comparison stays blocked. Restore the original and compare zero, one and two.

To try only this example from a checkout, use Node 22 or newer in the repository root.
It needs no account, dependencies or running services:

```sh
node deploy/build-rehearsal.mjs out-practice
```

Open `out-practice/rehearsal.html` in a current browser. The page also downloads
`synthetic-replay.zip`. Extract it and open its HTML file, or run `node replay.mjs`
from the extracted folder. Choose a new output directory for each build.

The Ed25519 signature covers the sample rule and its expected labels. The included
public key does not identify a real maintainer. The practice path has no hidden
input, zero-knowledge receipt, payment, preloaded channel or signed reward. It is
separate from the hosted product and cannot show that a payment or opening worked.

For browser and inventory checks, install the app's locked dependencies and use
Chrome and Python 3. From the repository root:

```sh
node --test deploy/rehearsal.test.mjs deploy/notices.test.mjs
```

### Hosted check, 18 December 2026

The final hosted gate ran on commit `518a058` (run 50385316397) against the testnet site: 20 of 20 read sessions and 3 of 3 purchases passed, with no console errors, failed requests, overflow or undersized tap targets.

| Purchase | First screen | Offer checks |
| --- | --- | --- |
| Desktop | 1,909 ms | 2,826 ms |
| Phone (emulated) | 1,952 ms | 5,706 ms |
| Throttled phone (emulated) | 2,996 ms | 30,873 ms |

The interrupted payment test (close the tab mid-payment, reopen, recover) failed on hosted runs on 16 December (twice), on 17 December (payment still in flight) and on 18 December at 14:51 UTC, when the page kept testing a channel the hub had closed and logged 565 route errors. After the fix it passed on the hosted site twice on 18 December (run 50359870773 on `7cc8a8a`, and run 50386741546 on the final commit `518a058`): the hub closed the stuck channel, the payment was set aside, the old offer was withdrawn and its invoice stayed unpaid, and a fresh browser bought a different offer, with 0 console errors. It has passed twice, not repeatedly. The extra check for a channel the hub closes before the reopened page is ready has unit-test coverage but has not been seen to trigger on the hosted site.

### Historical local verification baseline

These checks ran on 15 December 2026 in a separate Windows checkout based on `1e23546` with the website and gate changes applied. The [release gate](deploy/gate.md) used the browser verifier, a signed sample, an ordinary timestamp and local payment stand-ins. Hosted results are in the section above.

| Check | Result |
| --- | --- |
| Selected app unit tests, including signature, proof, purchase, server and gate checks | 79/79 passed |
| Browser UI suite | 32/32 passed |
| Selected maintainer and researcher UI checks | 14/14 passed |
| Selected catalogue, payment, recovery and verification checks | 27/27 passed |
| Deploy suite | 17 passed, one Windows permission-test skip |
| First load in local Chrome | Offer visible after 1,344 ms cold and 493 ms warm |
| First local gate attempt | 10/20 read sessions passed. All ten phone sessions missed the 44 px target size. |
| Local gate after the phone fix | 20/20 reads passed. Ten desktop and ten emulated phone visits, including six throttled phone visits. All 40 phone targets met 44 × 44 CSS px. No purchases or channel claims. |

## The three roles

| Role | What they do |
| --- | --- |
| Maintainer | Publishes a signed rule and reward. Checks the sealed offer, pays, and replays the report. |
| Researcher | Finds an input that breaks the rule, proves the failure, and offers the sealed input with a Fiber invoice. |
| Proofdesk hub | Routes the testnet payment from the browser's Fiber node to the researcher's node. |

## Create a challenge and offer

1. **Write a challenge.** Create a maintainer key in the browser. Pick one of the two built-in programs, set a reward and an expiry, then sign and publish. The browser shows the exact file it signs and gives you a link to the challenge.
2. **Open the researcher's desk.** The desk checks the signed challenge and shows its rule and price. **Try it** checks the input in the browser. **Prove and send sealed offer** queues the job and shows its progress. Follow the link when the offer is ready.
3. **Buy the report.** Open the offer in the browser that holds the maintainer key and read the checks beside the sealed report. Once the channel is ready, the **Pay … & open** button pays the invoice. After settlement, the report opens and replays the input on the old revision. Choose **Replay on the fixed revision** to check the correction. Download the input or choose **Download offline replay kit**. Unzip the kit and run `node replay.mjs` in the extracted folder to repeat the comparison offline.

## What runs in the demo

- The live path uses RISC Zero receipts, a browser verifier and Fiber payments on **testnet**. The two supported rules, `molecule-117` and `chrono-1705`, are based on publicly known historical bugs.
- The operator preloads the browser's testnet payment channel with test CKB. The visitor controls that browser node and can retain its sponsored testnet CKB. The operator's sponsor caps limit the amount at stake.
- Stock challenges use a disposable maintainer key that the demo server serves to browsers. When you write your own challenge, its maintainer key stays in your browser unless you export it to a file.
- Stock offers use precomputed proofs. The desk queues fresh proofs on the demo worker. Both the demo server and the worker see the input you submit there. The worker's machine holds the payment preimage and its researcher node receives the reward. The researcher CLI supports running the prover with your own node.
- The report uses an encryption construction whose production confidentiality has yet to be independently established. A configured, labelled recorded run shows a previous payment and performs no new payment. The browser test suites use a stand-in hub, and the visitor UI suite simulates the worker.

## Run locally

Use Node.js 22 or newer. The browser verifier is included in `verify-wasm/pkg`.

```bash
npm ci --prefix app
```

For local browser checks, use the test commands below. For a live testnet run, the app expects a running Fiber hub, a separate researcher node for the offers, and a pool of preloaded browser channels. From the repository root in Bash, set these values for your testnet setup and start the app:

```bash
export PROOFDESK_HUB_RPC='http://127.0.0.1:8237'
export PROOFDESK_HUB_WS='/ip4/127.0.0.1/tcp/<websocket-port>/ws/p2p/<hub-peer-id>'
export PROOFDESK_MAINTAINER_KEY_FILE='/path/to/disposable-demo-key-file'
export PROOFDESK_POOL_DIR='/path/outside/the/repository/to/channel-pool'
npm --prefix app start
```

Open `http://127.0.0.1:8790`. Replace the WebSocket address and both paths before starting. The demo key file must match the stock challenge signatures and is exposed by the demo server. Use a disposable testnet key. The public app reads the prepared pool and the offer folders under `offers/`. To prove new offers from the desk, configure the app and worker with the same `PROOFDESK_WORKER_TOKEN`, then run the worker as described in its guide. [Prover and offer generation](prover/README.md) · [Worker setup](prover/worker/README.md)

### Tests

From the repository root, after installing the app dependencies:

```bash
npm --prefix app test
npm --prefix app run test:ui
npm --prefix app run test:v2ui
```

To verify only the local payment controls, run `npm --prefix app run test:payment-consent`.
It exercises the actual review page with a simulated channel, fixed dummy terms and no network.
The channel setup control may reserve a sponsored channel in a deployed build, but it does not
initiate a payment. Pay stays disabled until the channel is ready, then needs a new activation.
The test covers touch, keyboard, rapid duplicate clicks, navigation and readiness changes.
These checks do not verify Fiber settlement or qualify a hosted deployment.

The UI suites require Chrome or Chromium. Set `PROOFDESK_CHROME` to its executable path if the runner cannot find it. The suites start their own local app and stand-in hub. Browser node setup can still use CKB testnet RPC. For Rust rule and sealing tests, use a Rust toolchain in Linux or WSL and run:

```bash
cargo test --locked --manifest-path prover/Cargo.toml -p pdcore --features chrono-fixed,molecule-fixed
```

## Verify a challenge and offer without Proofdesk's server

Run `make verify-samples` from the repository root to verify both included examples without a Fiber node or payment. Use a POSIX shell with `sed`, GNU Make and a Rust toolchain. You can also choose **Download verification package** in the purchase screen’s evidence panel and open the file in the standalone verifier at `/verify.html`.

Save the exact challenge `.json` and its matching `.sig` under `challenges/`. Put `receipt.bin` and `meta.json` in an offer folder. The purchase screen's evidence panel provides both offer files, plus the JSON and signature for a visitor challenge. The stock challenges ship with the repo. Use a maintainer public key obtained independently to pin the signer. Otherwise the CLI verifies the signature against the key declared by the file.

Run from the repository root with GNU Make and a Rust toolchain. Set `OFFER_DIR` to the folder you saved and `MAINTAINER_PUBLIC_KEY` to the known public key in hex:

```bash
make verify OFFER="$OFFER_DIR" MAINTAINER_PUBKEY="$MAINTAINER_PUBLIC_KEY"
```

Omit `OFFER` to check each offer under `offers/`. To point the CLI at a challenge elsewhere, keep the signature next to the JSON with the same basename and pass `--challenge` explicitly:

```bash
cargo run --locked --manifest-path prover/Cargo.toml -p proofdesk --no-default-features -- \
  verify "$OFFER_DIR" --challenge "$CHALLENGE_FILE" --maintainer-pubkey "$MAINTAINER_PUBLIC_KEY"
```

Both builds use the verify-only CLI and need no RISC Zero guest toolchain or Fiber node. The verifier checks the signature, the receipt against the image ID, the journal against the exact challenge bytes and maintainer key, and the journal payee against the offer metadata. Invoice and payment checks are part of the browser purchase flow. [Protocol and full buyer checklist](docs/how-it-works.md)

## Repository layout

| Path | Contents |
| --- | --- |
| `app/` | Node server, browser screens, channel tooling and app tests. |
| `challenges/` | Signed stock challenges and fixed-revision metadata. |
| `prover/` | Shared Rust rules and report sealing, RISC Zero guests, CLI and demo worker. |
| `verify-wasm/` | WebAssembly bindings and the built browser verifier. |
| `offers/` | Generated receipts, invoices and metadata, ignored by Git. |
| `docs/` | [Protocol walkthrough](docs/how-it-works.md) and [build specification](docs/SPEC.md). |

## Credits and licences

Thanks to the Molecule and Chrono maintainers and contributors who reported and fixed the historical bugs used in the demo. The [third-party notices](THIRD-PARTY-NOTICES.md) list the upstream revisions, credits, dependency licences and remaining gaps in the inventory.

## License

[MIT](LICENSE)
