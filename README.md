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

What is real: the signed rule, the in-browser proof check, the Fiber payment and the opening of the report all run live on CKB testnet, including writing your own challenge and getting a fresh proof from the prover. What is demo setup: the network is testnet, the operator funds the buyer's channel, the stock reports use proofs made in advance with a shared demo maintainer key, and the demo server and prover see inputs sent through the desk.

The code is in this repository, under the MIT licence.

## Site entry points

`/` is the landing page. It explains the idea and verifies one public example without starting a Fiber node. `/app` is the work desk, where the Fiber node runs. Older `/#/...` links forward to `/app#/...`.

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

### Tested

On 18 December 2026 an automated check ran against the hosted testnet site on the final commit: 20 of 20 read sessions, 3 of 3 real testnet purchases (desktop, emulated phone, emulated throttled phone) and 1 of 1 interrupted-payment recovery passed, with no console errors or failed requests. The interrupted-payment test failed on earlier hosted runs on 16, 17 and 18 December before a fix, and has passed twice since. Offer checks take about 3 s on desktop and about 30 s on an emulated throttled phone. Details, run ids and the older local baseline are in [docs/hosted-checks.md](docs/hosted-checks.md).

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
- Optionally, "Fund with my own wallet" opens the channel with 200 testnet CKB from the visitor's own CKB testnet wallet instead of the pool; on 18 December a throwaway testnet wallet signed the funding for a 200 CKB channel to the live hub (the funding transaction is committed on testnet and the hub showed the channel ready with 100 CKB to spend), through a Node stand-in for a browser wallet; it has not been tried with a real browser wallet extension ([how it works](docs/how-it-works.md#optional-fund-the-channel-from-your-own-wallet)).
- Stock challenges use a disposable maintainer key that the demo server serves to browsers. When you write your own challenge, its maintainer key stays in your browser unless you export it to a file.
- Stock offers use precomputed proofs. The desk queues fresh proofs on the demo worker. Both the demo server and the worker see the input you submit there. The worker's machine holds the payment preimage and its researcher node receives the reward. The researcher CLI supports running the prover with your own node.
- The sealing scheme has not had an independent review yet. The recorded run is a labelled replay of an earlier payment and sends nothing new. The local browser tests use a stand-in hub and a simulated worker; the hosted checks run against the live site.

## Roadmap

What comes next, in order. None of it is claimed as built.

1. **A pilot with one maintainer.** Find a release lead who already pays for reproducible reports and run one real bounty on a pinned commit. No maintainer has agreed to a pilot yet and there are no paying users.
2. **Wallet funding with a real browser wallet.** The funding path is built and was checked with a stand-in wallet against the live hub (see above). Next is trying it with real wallet extensions and a funded end-to-end payment.
3. **An independent review of the sealing scheme.** The key that opens a report is released by the Fiber payment. That design has not been reviewed by anyone outside the team.
4. **More rule types and faster checks on slow phones.** Today there are two stock rules based on known fixed bugs, and the offer check takes about 30 seconds on a throttled phone.
5. **Hub and prover that others can run.** Today we run the hub, the prover and the researcher's node, so our prover sees what a researcher submits.
6. **Mainnet readiness.** Everything here runs on CKB testnet.

## Run locally

Use Node.js 22 or newer. The browser verifier is included in `verify-wasm/pkg`.

What a fresh checkout can run, and what it cannot:

| You want | Needs | Command |
| --- | --- | --- |
| The unit and browser test suites (stand-in hub, no network payment) | Node 22, Chrome | [Tests](#tests) |
| Verify the two included signed examples | GNU Make, Rust | `make verify-samples` |
| The signed practice page and replay kit | Node 22 | `node deploy/build-rehearsal.mjs out-practice` |
| A real Fiber payment | A Fiber hub, a researcher node and a pool of funded channels | Use the hosted site, or the steps below |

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
