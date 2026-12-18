// "Fund with my own wallet": loaded only when that control is pressed, with the CCC wallet
// library (/vendor/ccc.js). It lists the wallets CCC finds in this browser, connects one on
// CKB testnet, shows the address, the balance and what the channel needs, and asks the wallet
// to sign only after its own press. Funding the channel never pays for a report: Pay stays a
// separate press on the review page.
import { parseDocument } from "/vendor-bundle/yaml.js";
import { KEYS_ITEM } from "./state-transfer.js";
import { el, fill, shannonsToCkb, strip0x, sleep } from "./util.js";
import { FUNDING_SHANNONS, walletFacts, lockCellDeps, scriptJson, signWalletFunding } from "./wallet.js";

const WALLET_KEYS_ITEM = "proofdesk.wallet-keys";
const ckb = (shannons) => `${shannonsToCkb(shannons)} CKB`;
const FAUCET = "https://faucet.nervos.org/";
// JoyID signs in a popup window that reports back to this page by postMessage. This page is
// cross-origin isolated (fiber-js needs COOP same-origin), which severs a cross-origin popup
// from its opener, so JoyID is not offered here.
const UNUSABLE = new Set(["JoyID Passkey"]);

// The pool fill tool's external-funding open (BuyerNode.openSponsored), with the wallet's lock as
// funding and shutdown script, so a close returns the funds to the wallet. `sign(unsignedTx,
// fundingCodeHash)` returns the signed tx; the code hash is the FundingLock of the node's own
// Fiber config. When signing fails the half-open channel is abandoned (it holds no funds) and
// the signing error is what the caller sees. Also used by tools/wallet-fund-check.mjs.
export async function openWalletFunded(node, shannons, lock, cellDeps, sign) {
  const params = { pubkey: node.cfg.hubPubkey, funding_amount: "0x" + shannons.toString(16), public: false, shutdown_script: lock, funding_lock_script: lock };
  if (cellDeps) params.funding_lock_script_cell_deps = cellDeps;
  const r = await node.fiber.openChannelWithExternalFunding(params);
  const config = parseDocument(node.fiber.getDefaultConfig("testnet", node.cfg.ckbRpc), { schema: "failsafe" });
  const fundingCodeHash = config.getIn(["fiber", "scripts"]).items.find((s) => s.get("name") === "FundingLock").getIn(["script", "code_hash"]);
  let signed;
  try {
    signed = await sign(r.unsigned_funding_tx, fundingCodeHash);
  } catch (e) {
    await node.fiber.abandonChannel({ channel_id: r.channel_id }).catch((abandonError) => console.warn("abandon_channel failed:", abandonError.message));
    throw e;
  }
  const s = await node.fiber.submitSignedFundingTx({ channel_id: r.channel_id, signed_funding_tx: signed });
  return { channel_id: s.channel_id, funding_tx_hash: strip0x(s.funding_tx_hash) };
}

// Mirrors app.js prepareChannel with app.js's own helpers (`app`). It holds state.funding
// throughout, so it, pool setup and Pay cannot overlap. The new node's keys wait in
// WALLET_KEYS_ITEM (a retry reuses them and their database) and become the node's keys only
// once the wallet has signed, just before the funding tx is submitted. Any failure before that
// restarts the read-only node, so pool setup stays available. An error after it carries
// `committed` (and `submitted` once the node took the signed tx): the funding may be on its
// way, so the node keeps its keys and the node watcher keeps checking.
function fundFromWallet(app, ccc, signer, facts, onStage) {
  const { state, store } = app;
  app.mark("channelPreparationStarted");
  state.funding = Promise.resolve().then(async () => {
    let replaced = false;
    let committed = false;
    let submitted = false;
    try {
      onStage("Reading what your wallet's lock needs…");
      const cellDeps = await lockCellDeps(ccc, signer, facts.lock);
      const keys = JSON.parse(store.getItem(WALLET_KEYS_ITEM)) ?? app.scratchKeys();
      store.setItem(WALLET_KEYS_ITEM, JSON.stringify(keys));
      const scratch = state.node;
      replaced = true;
      state.nodeStarted = (async () => {
        await scratch?.stop();
        state.node = null;
        const node = new app.nodeModule.BuyerNode(state.cfg);
        await node.start({ keys });
        state.node = node;
        return node;
      })();
      const node = await state.nodeStarted;
      onStage("Connecting to the Proofdesk hub…");
      await node.connectHub();
      onStage("Waiting for your wallet to sign the channel funding. Check the wallet's window.");
      try {
        await openWalletFunded(node, FUNDING_SHANNONS, scriptJson(facts.lock), cellDeps, async (tx, fundingCodeHash) => {
          const signed = await signWalletFunding(ccc, signer, tx, { lock: facts.lock, amount: FUNDING_SHANNONS, fundingCodeHash });
          store.setItem(KEYS_ITEM, JSON.stringify(keys));
          store.setItem(app.funderItem, "wallet");
          store.removeItem(WALLET_KEYS_ITEM);
          state.scratch = false;
          committed = true;
          return signed;
        });
        submitted = true;
        onStage("Channel opening. Waiting for the funding transaction to confirm on CKB testnet…");
        await app.connectChannel(node);
      } finally {
        if (committed) app.watchNode(node); // The node watcher retries failed readiness checks.
      }
    } catch (e) {
      if (committed) throw Object.assign(e, { committed, submitted });
      if (!replaced) throw e;
      const failed = state.node;
      state.nodeStarted = (async () => {
        await failed?.stop();
        state.node = null;
        return app.startNode();
      })();
      await state.nodeStarted;
      throw e;
    } finally {
      state.funding = null;
      state.repaintPay?.();
    }
  });
  state.repaintPay?.();
  return state.funding;
}

// `app` holds app.js's state, helpers and `pressed(event, button)`: its real-press check plus its
// gate for starting a channel.
export async function walletPanel(box, app) {
  const { pressed } = app;
  const words = el("p", { role: "status", "aria-live": "polite" }, "Loading the wallet options…");
  const body = el("div", {});
  fill(box, words, body);
  const say = (text) => {
    words.textContent = text;
  };
  let ccc;
  try {
    ({ ccc } = await import("/vendor/ccc.js"));
  } catch (e) {
    say(`Could not load the wallet library (${e.message}). Nothing was signed or paid.`);
    return;
  }
  const client = new ccc.ClientPublicTestnet({ url: app.state.cfg.ckbRpc });
  const controller = new ccc.SignersController();

  const list = () => {
    const items = el("ul", { class: "plain" });
    fill(body, items);
    say("Choose a wallet. It is used on CKB testnet only.");
    controller.refresh(client, (wallets) => fill(items, wallets.filter((wallet) => !UNUSABLE.has(wallet.name)).flatMap((wallet) => wallet.signers.map(({ name, signer }) => {
      const label = signer instanceof ccc.SignerDummy ? `Get ${wallet.name}` : `${wallet.name} (${name})`;
      const button = el("button", { type: "button", onclick: (event) => pressed(event, button) && connect(wallet.name, signer) }, label);
      return el("li", {}, button);
    }))), { name: "Proofdesk" }).catch((e) => say(`Could not list wallets: ${e.message}`));
  };

  const retry = () => {
    const again = el("button", { type: "button", onclick: (event) => pressed(event, again) && list() }, "Choose a wallet again");
    return el("p", {}, again);
  };

  async function connect(name, signer) {
    controller.disconnect();
    fill(body);
    say(`Connecting to ${name}…`);
    let facts;
    try {
      await signer.connect();
      if (signer instanceof ccc.SignerDummy) throw new Error(`${name} is not installed in this browser. Install it, then reload this page`);
      if (!(await signer.isConnected())) throw new Error(`${name} is not connected on CKB testnet. Switch it to CKB testnet and try again`);
      facts = await walletFacts(ccc, signer);
      if (!facts.address.startsWith("ckt1")) throw new Error(`${name} gave an address that is not on CKB testnet`);
    } catch (e) {
      say(`Wallet not ready: ${e.message}. Nothing was signed or paid.`);
      fill(body, retry());
      return;
    }
    const terms = el("dl", {},
      el("div", {}, el("dt", {}, "Wallet address (CKB testnet)"), el("dd", {}, facts.address)),
      el("div", {}, el("dt", {}, "Balance"), el("dd", {}, ckb(facts.balance))),
      el("div", {}, el("dt", {}, "Channel funding"), el("dd", {}, ckb(FUNDING_SHANNONS))),
      el("div", {}, el("dt", {}, "Needed in the wallet"), el("dd", {}, `${ckb(facts.needed)} (funding, a change cell and up to 1 CKB fee)`)));
    const about = el("p", { class: "muted" }, `The channel to the Proofdesk hub holds ${ckb(FUNDING_SHANNONS)} of your testnet CKB. About 100 CKB of it can be spent; the hub keeps 100 CKB of it as the channel reserve. When the channel closes, what is left goes back to this wallet's address.`);
    if (facts.balance < facts.needed) {
      say(`Too little CKB: this wallet has ${ckb(facts.balance)} on CKB testnet and needs at least ${ckb(facts.needed)}. Nothing was signed or paid.`);
      fill(body, terms, el("p", {}, el("a", { href: FAUCET, target: "_blank", rel: "noopener noreferrer" }, "Get testnet CKB from the Nervos faucet"), ", then choose the wallet again."), retry());
      return;
    }
    const sign = el("button", { type: "button", onclick: (event) => pressed(event, sign) && open(signer, facts, sign) }, `Sign and open a ${ckb(FUNDING_SHANNONS)} channel`);
    say("Check the amounts. Signing funds a channel; it does not pay for this report.");
    fill(body, terms, about, el("p", {}, sign));
  }

  async function open(signer, facts, sign) {
    sign.disabled = true;
    const ready = "Ready. Your channel to the Proofdesk hub is funded from your wallet. Paying is a separate step.";
    try {
      await fundFromWallet(app, ccc, signer, facts, say);
      say(ready);
      sign.remove();
    } catch (e) {
      if (!e.committed) {
        say(`No channel was opened: ${e.message}. Nothing was paid.`);
        sign.disabled = false;
        return;
      }
      sign.remove();
      if (e.submitted) say(`The funding transaction was sent, but the channel is not ready yet (${e.message}). The page keeps checking; Pay stays off until the channel is ready. No payment was sent.`);
      else say(`Your wallet signed the funding, but your node could not hand it to the network (${e.message}). This browser keeps the channel's node keys and keeps checking; Pay stays off. If your wallet balance does not drop, nothing was sent; for a sponsored channel instead, open this page in a new private window. No payment was sent.`);
      // The node watcher keeps checking readiness; say so here when it succeeds.
      while (!app.state.usable) await sleep(1000);
      say(ready);
    }
  }

  list();
}
