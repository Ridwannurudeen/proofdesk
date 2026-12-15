# Proofdesk

Proofdesk lets a maintainer check whether a hidden input breaks an agreed rule before paying for it. The browser verifies the proof. A successful Fiber payment supplies the value needed, alongside the maintainer’s key, to open the input.

This testnet demo uses public historical bugs. The demo server and hosted prover see submitted inputs, and the demo researcher’s Fiber node receives the bounty. Use public examples only.

## The three roles

| Role | What they do |
| --- | --- |
| Maintainer | Publishes a signed rule and bounty. Checks the sealed offer, pays, and replays the report. |
| Researcher | Finds an input that breaks the rule, proves the failure, and offers the sealed input with a Fiber invoice. |
| Proofdesk hub | Routes the testnet payment from the browser's Fiber node to the researcher's node. |

## 60-second screen tour

1. **Write a challenge.** Create a maintainer key in the browser. Pick one of the two built-in programs, set a bounty and an expiry, then sign and publish. The browser shows the exact file it signs and gives you a link to the challenge.
2. **Open the researcher's desk.** The desk checks the signed challenge and shows its rule and price. Use the known public example for the demo. **Try it** checks the rule in the browser. **Prove and send sealed offer** queues the job and shows its progress. Follow the link when the offer is ready. Proving runs in the background and may take longer than the tour.
3. **Buy the report.** Open the offer in the browser that holds the maintainer key and read the checks beside the sealed report. With a funded route, the **Pay … & open** button pays the invoice. After settlement, the report opens and replays the input on the old revision. Choose **Replay on the fixed revision** to check the correction. Download the input or choose **Download offline replay kit**. Unzip the kit and run `node replay.mjs` in the extracted folder to repeat the comparison offline.

## What runs in the demo

- The live path uses RISC Zero receipts, a browser verifier and Fiber payments on **testnet**. The two supported rules, `molecule-117` and `chrono-1705`, are based on publicly known historical bugs.
- The operator pre-funds the browser's testnet payment channel. The visitor controls that browser node and can retain its sponsored testnet CKB. The operator's funding caps limit the amount at stake.
- Stock challenges use a disposable maintainer key that the demo server serves to browsers. When you write your own challenge, its maintainer key stays in your browser unless you export it to a file.
- Stock offers use precomputed proofs. The desk queues fresh proofs on the demo worker. Both the demo server and the worker see the input you submit there. The worker's machine holds the payment preimage and its researcher node receives the bounty. The researcher CLI supports running the prover with your own node.
- The report uses an encryption construction whose production confidentiality has yet to be independently established. A configured, labelled recorded run shows a previous payment and performs no new payment. The browser test suites use a stand-in hub, and the visitor UI suite simulates the worker.

## Run locally

Use Node.js 22 or newer. The browser verifier is included in `verify-wasm/pkg`.

```bash
npm ci --prefix app
```

For local browser checks, use the test commands below. For a live testnet run, the app expects a running Fiber hub, a separate researcher node for the offers, and a pool of funded browser channels. From the repository root in Bash, set these values for your testnet setup and start the app:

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

## License

[MIT](LICENSE)
