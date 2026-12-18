// Proofdesk maintainer page. Runs a Fiber node in the tab, checks an offer before paying,
// pays once, and opens the report with the key the payment reveals.
// Everything from offers, proofs and reports reaches the DOM through textContent only.
import { importState } from "./state-transfer.js";
import * as purchases from "./purchases.js";
import { routeReason } from "./route.js";
import { checkChallenge, checkSignature, checkReceipt, checkJournal, checkInvoice, invoiceFields, allPass, PAY_MARGIN_MS } from "./checks.js";
import { loadVerifier, verifyReceipt, verifyChallengeSignature, openReport, replay, signChallenge } from "./verifier.js";
import { el, fill, hex, unhex, sha256Hex, fromBase64, sleep, shannonsToCkb, hexdump, download, strip0x, printable, maxFeeShannons } from "./util.js";
import { keyFor, myKey, myChallenges, isVisitorId } from "./keys.js";
import { initV2 } from "./v2.js";
import { downloadKit } from "./kit.js";
import { regressionTest } from "./regression.js";

const store = window.localStorage;
const PAYMENT_POLL_MS = 250;
const SLOW_PAYMENT_AFTER_MS = 90000;
const SLOW_PAYMENT_POLL_MS = 500;
const STUCK_EXIT_AFTER_MS = 120000;
const HUB_IDLE_SPAN_MS = 3000;
const CHANNEL_POLL_MS = 500;
const CHANNEL_POLL_FOR_MS = 10000;
const CLAIM_ITEM = "proofdesk.channel-claim";
const CHANNEL_CLOSED_ITEM = "proofdesk.channel-closed";
const FUNDER_ITEM = "proofdesk.channel-funder";
let sessionReady;
let nodeModule;
let timings = window.__pdTimings = {};

const state = {
  cfg: null,
  maintainer: null,
  node: null,
  nodeStarted: null, // promise: resolves with the node, rejects if it cannot start
  usable: false,
  hubClosed: false, // readiness stopped because the hub answered "closed" for an in-flight purchase
  spendable: 0n,
  channelRevision: 0,
  scratch: false, // read-only node has throwaway keys and no sponsored channel
  funding: null,
  verifierError: null,
  polling: new Set(),
  lastProbe: new Map(), // offer id -> the latest status answer for a sent payment
  payeeStatus: new Map(), // offer id -> { status, at } cached between 5 s follow() polls
  resend: new Set(), // sent payments that resendCheck() found safe to send again
  resendVerdict: new Map(), // offer id -> latest resendCheck() verdict for UI wording
  resending: new Set(), // a resend press is being checked or sent
  resent: new Set(), // sent again in this page session; never offered again until reload
  hubStatus: new Map(), // offer id -> { status, channel, at } cached between 5 s follow() polls
  hubIdleRun: new Map(), // offer id -> { channel, kind, first, last }: separate hub answers, all the same kind
  exit: new Set(), // stuck payments that exitCheck() found safe to set aside for a fresh offer
  exitVerdict: new Map(), // offer id -> latest exitCheck() answer for UI wording
  abandoning: new Set(), // a start-over press is being checked
  abandonNotice: null, // { challengeId, price } shown once on the fresh offer after a start-over
  nodeError: null,
  receiptChannels: new Map(),
  view: 0,
};

// ---------- small helpers ----------

async function getJson(url, opts) {
  const res = await fetch(url, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `${url}: HTTP ${res.status}`), { status: res.status, held: body.held === true });
  return body;
}

const main = () => document.getElementById("main");

function setNodeStatus(kind, words) {
  const box = document.getElementById("node-status");
  box.dataset.kind = kind;
  box.querySelector(".words").textContent = words;
}

const STATUS_WORD = { ok: "Pass", fail: "Fail", pending: "Pending" };
function badge(kind, word = STATUS_WORD[kind]) {
  return el("span", { class: `badge badge-${kind}` }, word);
}

function show(...children) {
  const m = fill(main(), ...children);
  m.focus({ preventScroll: true });
}

const ckb = (shannons) => `${shannonsToCkb(shannons)} CKB`;
const offerHref = (challengeId, offerId) => `#/o/${encodeURIComponent(challengeId)}/${encodeURIComponent(offerId)}`;

function mark(stage, target = timings) {
  target[stage] = performance.mark(`proofdesk-${stage}`).startTime;
}

// ---------- node ----------

function scratchKeys() {
  const k = () => crypto.getRandomValues(new Uint8Array(32));
  return { fiber: hex(k()), ckb: hex(k()) };
}

async function startNode() {
  nodeModule ??= await import("./node.js");
  const { BuyerNode, hasNodeState } = nodeModule;
  const keys = hasNodeState() ? null : scratchKeys();
  const node = new BuyerNode(state.cfg);
  await node.start(keys ? { keys, prefix: `/scratch-${keys.fiber.slice(0, 8)}` } : {});
  state.scratch = keys !== null;
  state.node = node;
  if (timings.nodeStarted == null) mark("nodeStarted");
  return node;
}

async function connectChannel(node, target = timings) {
  const readiness = target.channelReadiness ??= { channelStates: Object.create(null), dryRuns: {} };
  setNodeStatus("pending", "Connecting to the Proofdesk hub…");
  await node.connectHub(undefined, readiness);
  if (target.hubConnected == null) mark("hubConnected", target);
  setNodeStatus("pending", "Checking your channel and the route to the researcher…");
  const s = await node.waitUsable(undefined, readiness, hubClosedForPurchase);
  state.hubClosed = s.hubClosed === true;
  updateChannelState(true, s.spendable);
  mark("channelReady", target);
}

// A failed route check while a sent payment is in flight: the server's read of the hub's own
// channel list answers "closed" when the hub closed this browser's channel. Then no dry run can
// pass, so readiness stops and the stuck-payment checks (exitCheck) decide what the page offers.
async function hubClosedForPurchase() {
  const rec = purchases.open(store).find((r) => r.state === "sent" && /^0x[0-9a-f]{64}$/.test(r.buyer_channel?.id ?? ""));
  return rec != null && await hubChannelStatus(rec.offer_id, rec.buyer_channel.id) === "closed";
}

function prepareChannel(target) {
  if (state.funding) return state.funding;
  mark("channelPreparationStarted", target);
  state.funding = Promise.resolve().then(async () => {
    try {
      if (state.scratch) {
        setNodeStatus("pending", "Getting you a pre-opened payment channel…");
        if (!nodeModule.hasNodeState()) {
          if (purchases.all(store).length) throw new Error("This browser already has a purchase record");
          // Save the recovery capability before requesting a channel. The server
          // can return the same dump if this tab closes before import finishes.
          const claimId = store.getItem(CLAIM_ITEM) ?? hex(crypto.getRandomValues(new Uint8Array(32)));
          store.setItem(CLAIM_ITEM, claimId);
          const { dump } = await getJson("/api/handoff", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ claim_id: claimId }) });
          mark("channelClaimed", target);
          await importState(dump);
          mark("channelImported", target);
          store.removeItem(CLAIM_ITEM);
        }
        const scratch = state.node;
        state.nodeStarted = (async () => {
          if (scratch) {
            await scratch.stop();
            mark("scratchStopped", target);
          }
          state.node = null;
          return startNode();
        })();
        await state.nodeStarted;
        mark("fundedNodeStarted", target);
      } else if (target.fundedNodeStarted == null) mark("fundedNodeStarted", target);
      const node = await state.nodeStarted;
      try {
        await connectChannel(node, target);
      } finally {
        watchNode(node);
      }
    } catch (e) {
      if (state.scratch) setNodeStatus("idle", "You can still check offers and pay from your own node.");
      throw e;
    } finally {
      state.funding = null;
      state.repaintPay?.();
    }
  });
  return state.funding;
}

function channelError(error) {
  return error.status === 503 ? "No pre-opened payment channel is free right now. Try again or pay from your own node below." : `Could not ready a channel: ${error.message}. You can still pay from your own node.`;
}

function liveOffer(ctx, token) {
  return token === state.view && location.hash === ctx.reviewHash;
}

function trustedPress(event, button) {
  return event?.isTrusted && event.currentTarget === button && button.isConnected && !button.disabled;
}

const channelClosed = () => store.getItem(CHANNEL_CLOSED_ITEM) === "1";

function maySetUp(ctx, token) {
  return liveOffer(ctx, token) && ctx.variant === "genuine" && ctx.passed &&
    !ctx.paying && !ctx.payRefused && state.scratch && !state.funding &&
    !purchases.all(store).length && !routeReason(ctx.route, BigInt(String(ctx.challenge.price_shannons))) &&
    !channelClosed();
}

async function setupForOffer(ctx, token, event) {
  if (!trustedPress(event, ctx.setupButton) || !maySetUp(ctx, token) || channelClosed()) return;
  ctx.channelError = null;
  const funding = prepareChannel(timings);
  ctx.repaint();
  try {
    await funding;
  } catch (e) {
    ctx.channelError = channelError(e);
    if (liveOffer(ctx, token)) ctx.repaint();
  }
}

// The optional second way to a channel: the visitor's own CKB testnet wallet funds it. All of
// it lives in wallet-panel.js and wallet.js, loaded on the first press only; it gets the same
// node, readiness and status helpers that prepareChannel uses.
const mayFundFromWallet = (ctx, token) => maySetUp(ctx, token) && !store.getItem(CLAIM_ITEM);

async function openWalletPanel(ctx, token, event) {
  if (!trustedPress(event, ctx.walletButton) || !mayFundFromWallet(ctx, token)) return;
  ctx.walletOpen = true;
  const { walletPanel } = await import("./wallet-panel.js");
  walletPanel(ctx.walletRow, {
    state, store, nodeModule, scratchKeys, startNode, connectChannel, watchNode, mark, funderItem: FUNDER_ITEM,
    pressed: (press, button) => trustedPress(press, button) && mayFundFromWallet(ctx, token),
  });
}

function updateChannelState(usable, spendable = 0n) {
  if (state.usable !== usable || state.spendable !== spendable) state.channelRevision++;
  state.usable = usable;
  state.spendable = spendable;
}

async function watchNode(node) {
  while (!state.usable) {
    try {
      await connectChannel(node);
    } catch (e) {
      updateChannelState(false);
      setNodeStatus("fail", `Payment channel not usable yet: ${e.message}. Retrying…`);
      await sleep(5000);
    }
  }
  refreshNodeStatus();
  // Fiber force-closes a channel after a 14-30 s disconnect (issue 1791): check every 5 s
  // and reconnect at once. One check at a time, and the page is repainted only when the
  // channel's state actually changed.
  for (;;) {
    await sleep(5000);
    const before = state.channelRevision;
    try {
      if (!(await node.hubConnected())) await node.connectHub(10000);
      const s = await node.status();
      updateChannelState(s.connected && s.channels > 0, s.spendable);
    } catch {
      updateChannelState(false);
    }
    if (state.channelRevision !== before) refreshNodeStatus();
  }
}

const maxFeeFor = (price) => maxFeeShannons(price, state.cfg?.hubFeePpm ?? 0);

function refreshNodeStatus() {
  if (state.usable && state.hubClosed) setNodeStatus("fail", "The Proofdesk hub reports your payment channel closed. Route checks stopped.");
  else if (state.usable) setNodeStatus("ok", `Ready. Your node has a channel to the Proofdesk hub with ${ckb(state.spendable)} to spend (testnet, ${store.getItem(FUNDER_ITEM) === "wallet" ? "funded from your wallet" : "funded by the operator"}).`);
  else setNodeStatus("fail", "Disconnected from the hub. Reconnecting…");
  state.repaintPay?.();
}

// ---------- offers and checks ----------

// {can_carry, reason} from the server for this offer, or {can_carry: null} when it could not
// be asked (the payment itself then decides).
async function routeHealth(offerId) {
  try {
    return await getJson(`/api/health?offer=${encodeURIComponent(offerId)}`);
  } catch (e) {
    return { can_carry: null, error: e.message };
  }
}

async function localAlteredInvoice(priceShannons) {
  const node = await state.nodeStarted;
  const fake = crypto.getRandomValues(new Uint8Array(32));
  const r = await node.fiber.newInvoice({
    amount: "0x" + BigInt(String(priceShannons)).toString(16),
    currency: "Fibt",
    payment_preimage: "0x" + hex(fake),
    hash_algorithm: "sha256",
  });
  return r.invoice_address;
}

const REQUIRED_OFFER_CHECKS = [
  ["Signed challenge", ["challenge_id", "challenge_network", "signature"], ["challenge_expiry"]],
  ["Proof and challenge binding", ["receipt", "challenge", "maintainer"], []],
  ["Invoice terms", ["udt", "duplicates", "hash_algorithm", "payment_hash", "amount", "payee", "network", "expiry"], ["invoice"]],
];

function summarizeOfferChecks(rows) {
  const byId = new Map(rows.map(row => [row.id, row]));
  return REQUIRED_OFFER_CHECKS.map(([label, required, optional]) => {
    const failed = [...required, ...optional].some(id => byId.has(id) && byId.get(id).ok !== true);
    const complete = required.every(id => byId.get(id)?.ok === true);
    return { label, status: failed ? "fail" : complete ? "ok" : "pending" };
  });
}

// Everything the purchase and report screens need about one offer.
//
// A purchase made in this browser keeps the exact challenge file, signature and offer it
// was checked and paid against (purchases snapshot). Those are used again for that offer, so a
// paid report still opens after the challenge expires and the server removes it, and nothing
// the server sends later can change what was paid for.
async function loadOffer(challengeId, { offerId = null, variant = "genuine", fresh = false } = {}) {
  const purchase = offerId ? purchases.get(store, offerId) : null;
  const snap = purchase?.snapshot;
  let challengeBytes;
  let challengeSig;
  let offer;
  let decoy = null;
  if (snap) {
    challengeBytes = fromBase64(snap.challenge_b64);
    challengeSig = snap.signature;
    offer = snap.offer;
  } else {
    const challengeUrl = `/api/challenges/${encodeURIComponent(challengeId)}`;
    const [res, sigRes] = await Promise.all([fetch(`${challengeUrl}/file`), fetch(`${challengeUrl}/signature`)]);
    if (!res.ok) throw new Error(res.status === 404 ? "this challenge does not exist, or has expired" : "unknown challenge");
    challengeBytes = new Uint8Array(await res.arrayBuffer());
    challengeSig = sigRes.ok ? (await sigRes.text()).trim() : null;
    if (offerId) offer = await getJson(`/api/offers/${encodeURIComponent(offerId)}${fresh ? "?fresh=1" : ""}`);
    else {
      const exclude = purchases.closedOfferIds(store).join(",");
      const n = await getJson(`/api/offers/next?challenge=${encodeURIComponent(challengeId)}&exclude=${encodeURIComponent(exclude)}`);
      offer = n.offer;
      decoy = n.decoy_invoice;
    }
  }
  const challenge = JSON.parse(new TextDecoder().decode(challengeBytes));
  if (offer.meta.challenge_id !== challengeId) throw new Error("offer is for a different challenge");
  // The route dry run is independent of the cryptographic and invoice checks.
  const route = variant === "genuine" && !purchase ? routeHealth(offer.offer_id) : null;
  const challengeSha256 = await sha256Hex(challengeBytes);

  let receipt = fromBase64(offer.receipt_b64);
  const originalReceiptSha256 = await sha256Hex(receipt);
  let invoice = offer.invoice;
  let alteration = null;
  if (variant === "altered-invoice") {
    invoice = decoy ?? (await localAlteredInvoice(challenge.price_shannons));
    alteration = "Demonstration only. Your browser swapped the invoice in a copy of the offer. The original proof is unchanged.";
  } else if (variant === "altered-proof") {
    receipt = receipt.slice();
    receipt[receipt.length >> 1] ^= 0x01;
    alteration = "Demonstration only. Your browser changed one bit in a copy of the proof. The original invoice is unchanged.";
  }

  const rows = [...checkChallenge(challenge, challengeId)];
  // The key this browser opens the report with follows from the id in the address bar: the
  // demo key for a stock id, your own key for a visitor id (never the demo key). Every check
  // below runs with it.
  const buyer = keyFor(challengeId, state.maintainer, myKey());
  const sigCheck = !buyer.held ? { error: "this browser holds no maintainer key for this challenge" } : state.verifierError ? { error: state.verifierError } : verifyChallengeSignature(challengeBytes, challengeSig, buyer.pubkey);
  rows.push(...checkSignature(sigCheck, buyer.pubkey ?? "(none)", challenge.maintainer_pubkey));
  let journal = null;
  let journalJson = null;
  if (state.verifierError) {
    rows.push(...checkReceipt(null, state.verifierError, challenge.image_id));
  } else {
    const v = verifyReceipt(receipt, challenge.image_id);
    journal = v.journal ?? null;
    journalJson = v.journalJson ?? null;
    rows.push(...checkReceipt(journal, v.error, challenge.image_id));
  }
  rows.push(...checkJournal(journal, challengeSha256, challenge.maintainer_pubkey, buyer.pubkey));
  let fields = null;
  try {
    const node = await state.nodeStarted;
    fields = invoiceFields(await node.parseInvoice(invoice));
    rows.push(...checkInvoice(fields, journal, challenge.price_shannons));
  } catch (e) {
    rows.push({ id: "invoice", label: "Invoice can be read", ok: false, detail: e.message });
  }
  const summary = summarizeOfferChecks(rows);
  return {
    challengeId,
    challenge,
    challengeBytes,
    challengeSha256,
    challengeSig,
    buyer,
    offer,
    receipt,
    receiptSha256: variant === "altered-proof" ? await sha256Hex(receipt) : originalReceiptSha256,
    originalReceiptSha256,
    invoice,
    fields,
    journal,
    journalJson,
    rows,
    summary,
    route: await route,
    variant,
    alteration,
    passed: allPass(rows) && summary.every(group => group.status === "ok"),
  };
}

// ---------- evidence drawer ----------

function kv(pairs) {
  return el("dl", { class: "kv" }, pairs.map(([k, v]) => [el("dt", {}, k), el("dd", { class: "mono" }, v ?? "—")]));
}

function openEvidence(ctx, extra = []) {
  const j = ctx.journal ?? {};
  const body = document.getElementById("evidence-body");
  fill(
    body,
    el("h3", {}, "Proof"),
    kv([
      ["Offer", ctx.offer.offer_id],
      ["Receipt size", `${ctx.receipt.length} bytes (succinct)`],
      ["Receipt sha256", ctx.receiptSha256],
      ...(ctx.variant && ctx.variant !== "genuine" && ctx.originalReceiptSha256 ? [["Original receipt sha256", ctx.originalReceiptSha256]] : []),
      ["Program image_id", strip0x(ctx.challenge.image_id)],
      ["Verified", ctx.journal ? "yes, in this browser" : "no"],
    ]),
    el("h3", {}, "Check it yourself"),
    ctx.variant && ctx.variant !== "genuine"
      ? el("p", { class: "small" }, "This is an altered copy of the offer, made in your browser to test the checks. The published files would not show the alteration, so there is nothing to download here.")
      : isVisitorId(ctx.challengeId)
        ? [
            // A visitor challenge is not in the repository's challenges/ folder: verify against
            // its own file and signature (the CLI reads <name>.sig next to <name>.json).
            el("p", { class: "small" }, `Save receipt.bin and meta.json into offers/${ctx.offer.offer_id}/ in a clone of the Proofdesk repository, and the challenge file and its signature side by side. Then run: proofdesk verify offers/${ctx.offer.offer_id} --challenge ${ctx.challengeId}.json --maintainer-pubkey ${strip0x(ctx.challenge.maintainer_pubkey)}`),
            el(
              "p",
              { class: "downloads" },
              el("a", { class: "button", href: `/api/offers/${encodeURIComponent(ctx.offer.offer_id)}/receipt.bin`, download: "receipt.bin" }, "Download receipt.bin"),
              " ",
              el("a", { class: "button", href: `/api/offers/${encodeURIComponent(ctx.offer.offer_id)}/meta.json`, download: "meta.json" }, "Download meta.json"),
              " ",
              el("a", { class: "button", href: `/api/challenges/${encodeURIComponent(ctx.challengeId)}/file`, download: `${ctx.challengeId}.json` }, `Download ${ctx.challengeId}.json`),
              " ",
              el("a", { class: "button", href: `/api/challenges/${encodeURIComponent(ctx.challengeId)}/signature`, download: `${ctx.challengeId}.sig` }, `Download ${ctx.challengeId}.sig`),
            ),
          ]
        : [
          el("p", { class: "small" }, `Save both files of the offer as published into offers/${ctx.offer.offer_id}/ in a clone of the Proofdesk repository, then run: make verify OFFER=offers/${ctx.offer.offer_id}`),
          el(
            "p",
            { class: "downloads" },
            el("a", { class: "button", href: `/api/offers/${encodeURIComponent(ctx.offer.offer_id)}/receipt.bin`, download: "receipt.bin" }, "Download receipt.bin"),
            " ",
            el("a", { class: "button", href: `/api/offers/${encodeURIComponent(ctx.offer.offer_id)}/meta.json`, download: "meta.json" }, "Download meta.json"),
          ),
        ],
    ctx.journal && ctx.challengeSig && (ctx.variant ?? "genuine") === "genuine"
      ? el("p", { class: "buttons" },
          el("button", { type: "button", onclick: () => {
            const { challenge_b64, signature } = snapshotOf(ctx);
            const bundle = { version: 1, challenge_b64, signature, receipt_b64: ctx.offer.receipt_b64, meta: ctx.offer.meta };
            download(`${ctx.offer.offer_id}-verification.json`, JSON.stringify(bundle), "application/json");
          } }, "Download verification package"),
          el("a", { href: "/verify.html" }, "Open standalone verifier"),
        )
      : null,
    el("h3", {}, "Journal"),
    kv([
      ["H = sha256(k)", j.H],
      ["E (researcher's one-time key)", j.E],
      ["M (sealed to)", j.M],
      ["challenge_sha256", j.challenge_sha256],
      ["payee", j.payee],
      ["tag", j.tag],
      ["C (sealed input)", j.C ? `${unhex(j.C).length} bytes` : null],
    ]),
    el("h3", {}, "Challenge file"),
    kv([
      ["sha256 of the file", ctx.challengeSha256],
      ["old revision", ctx.challenge.old_rev],
      ["network", ctx.challenge.network],
    ]),
    el("h3", {}, "Invoice"),
    kv([
      ["payment hash", ctx.fields?.paymentHash],
      ["amount", ctx.fields?.amount != null ? `${ctx.fields.amount} shannons` : null],
      ["payee", ctx.fields?.payee],
      ["currency", ctx.fields?.currency],
    ]),
    ownNodeHidden(ctx)
      ? el("p", { class: "small muted" }, "The invoice text is not shown: this browser has a payment for this offer that has not settled, or the offer is off sale, and paying it again from another node could pay twice.")
      : el("pre", { class: "mono wrap" }, ctx.invoice),
    extra.length ? [el("h3", {}, "Hash match"), kv(extra)] : null,
  );
  const drawer = document.getElementById("evidence");
  if (drawer.hidden) state.evidenceTrigger = document.activeElement;
  drawer.hidden = false;
  document.getElementById("evidence-close").focus();
}

function closeEvidence(restoreFocus = true) {
  const drawer = document.getElementById("evidence");
  if (drawer.hidden) return;
  drawer.hidden = true;
  if (restoreFocus && state.evidenceTrigger?.isConnected) state.evidenceTrigger.focus();
  state.evidenceTrigger = null;
}

// ---------- screens ----------

// One public wording fixture. It never uses the offer, wallet or payment code.
function releaseQaDesk() {
  const stateLine = el("p", { id: "qa-check-status", role: "status", "aria-atomic": "true" }, "Sample not checked");
  const tally = el("span", { id: "qa-tally", class: "desk-tally" }, "Not run");
  const labels = ["0 reports", "1 report", "2 reports"];
  const out = labels.map(expected => {
    const before = el("td", { class: "result-value" }, "Not run");
    const after = el("td", { class: "result-value" }, "Not run");
    return { before, after, row: el("tr", {}, el("th", { scope: "row" }, expected), before, after) };
  });
  // The practice case leads, so the testnet offers are one named press away. A button, not a
  // #id link, because the hash is the router.
  const jump = el("button", { type: "button", class: "link desk-jump", onclick: () => {
    const heading = document.getElementById("market-title");
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  } }, "Go to the testnet catalogue");
  const action = el("button", { type: "button", class: "primary desk-action", "aria-describedby": "qa-check-status", onclick: run }, "Check sample evidence");
  async function run(event) {
    if (!trustedPress(event, action)) return;
    const keyboardFocus = event.detail === 0 && document.activeElement === action;
    action.disabled = true;
    stateLine.textContent = "Checking the sample signature…";
    stateLine.dataset.result = "checking";
    tally.textContent = "Not run";
    for (const { before, after } of out) {
      for (const cell of [before, after]) {
        cell.textContent = "Not run";
        delete cell.dataset.match;
      }
    }
    try {
      const { checkExample, signedExample, compareCounts } = await import("./rehearsal.js");
      if (!await checkExample(signedExample)) {
        stateLine.textContent = "Sample signature does not match. Comparison blocked.";
        stateLine.dataset.result = "failed";
        return;
      }
      if (!action.isConnected) return;
      const rows = compareCounts();
      let original = 0, revised = 0;
      rows.forEach(({ before, after, expected }, i) => {
        const row = out[i];
        row.before.dataset.match = String(before === expected);
        row.after.dataset.match = String(after === expected);
        row.before.textContent = before;
        row.after.textContent = after;
        original += Number(before === expected);
        revised += Number(after === expected);
      });
      tally.textContent = "Original " + original + "/" + rows.length + " · Revised " + revised + "/" + rows.length;
      stateLine.textContent = "Sample signature verified. Original " + original + "/" + rows.length + ", revised " + revised + "/" + rows.length + ".";
      stateLine.dataset.result = "verified";
      action.textContent = "Check sample again";
    } catch {
      stateLine.textContent = "The signature could not be checked in this browser.";
      stateLine.dataset.result = "failed";
    } finally {
      action.disabled = false;
      if (keyboardFocus && action.isConnected && document.activeElement === document.body) action.focus({ preventScroll: true });
    }
  }
  return el("section", { class: "work-desk", "aria-labelledby": "desk-title" },
    el("header", { class: "desk-header" },
      el("span", { class: "desk-area" }, "Work desk", el("span", { "aria-hidden": "true" }, "/"), el("code", {}, "QA-014")),
      el("span", { class: "desk-mode" }, "Practice case · simulated issue"),
      jump,
    ),
    el("div", { class: "desk-grid" },
      el("section", { class: "desk-brief", "aria-label": "Release QA issue" },
        el("h1", { id: "desk-title" }, "Release summary counter"),
        el("p", { class: "desk-description" }, "Before merging a release fix, check that it corrects “1 reports” without changing the zero and plural cases."),
        el("dl", { class: "desk-criteria" },
          el("div", {}, el("dt", {}, "Acceptance rule"), el("dd", {}, "Use the singular only for one report.")),
          el("div", {}, el("dt", {}, "Coverage"), el("dd", {}, "Zero, one and two reports")),
        ),
      ),
      el("aside", { class: "desk-review", "aria-labelledby": "sample-review-title" },
        el("h2", { id: "sample-review-title" }, "Review evidence"),
        el("dl", { class: "desk-review-terms" },
          el("div", {}, el("dt", {}, "Evidence"), el("dd", {}, "Signed sample")),
          el("div", {}, el("dt", {}, "Payment"), el("dd", {}, "None")),
          el("div", {}, el("dt", {}, "Wallet"), el("dd", {}, "Not required")),
        ),
        el("div", { class: "desk-check" }, stateLine, action),
        el("a", { class: "desk-offline", href: "/rehearsal.html" }, "Open standalone practice"),
        el("p", { class: "desk-boundary" }, "The included key verifies the sample data, not a contributor’s identity."),
      ),
      el("section", { class: "desk-evidence", "aria-labelledby": "sample-evidence-title" },
        el("div", { class: "desk-evidence-head" },
          el("h2", { id: "sample-evidence-title" }, "Regression evidence"), tally,
        ),
        el("table", { class: "desk-table", "aria-label": "Release counter comparison" },
          el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Expected"), el("th", { scope: "col" }, "Original"), el("th", { scope: "col" }, "Revised"))),
          el("tbody", {}, out.map(item => item.row)),
        ),
        el("p", { class: "desk-boundary" }, "Practice checks only these three public labels. No private report, proof of payment or Fiber connection."),
      ),
    ),
  );
}

async function challengesScreen(token, list) {
  if (!list) {
    show(loading("Loading challenges…"));
    list = await getJson("/api/challenges");
  }
  if (token !== state.view) return;
  const ready = ["chrono-1705", "molecule-117"]
    .map((id) => list.find((c) => c.id === id && c.offers_open > 0 && !purchases.blocking(store, id)))
    .find(Boolean);
  if (!ready && !(await sessionReady)) throw new Error("Could not load the payment settings.");
  if (token !== state.view) return;
  const paused = state.cfg?.researcherOnline === false;
  const titles = { "chrono-1705": "Chrono timestamps", "molecule-117": "Molecule data bounds" };
  const summaries = {
    "chrono-1705": "Saving and reading a timestamp should preserve the original time.",
    "molecule-117": "Every item in a validated list should fit inside its buffer.",
  };
  const cards = list.map((c) => {
    const href = `#/c/${encodeURIComponent(c.id)}`;
    const held = purchases.blocking(store, c.id);
    return el(
      "li",
      { class: "card" },
      el("h2", {}, titles[c.id] ?? c.challenge.title ?? c.id),
      el("p", {}, summaries[c.id] ?? c.challenge.rule),
      el("details", {},
        el("summary", {}, "Full signed rule"),
        el("strong", {}, c.challenge.title ?? c.id),
        el("p", { class: "rule" }, c.challenge.rule),
        kv([["Repository", c.challenge.repo], ["Revision", c.challenge.old_rev]]),
      ),
      el("div", { class: "terms" },
        el("strong", {}, ckb(c.challenge.price_shannons)),
        el("span", { class: "small muted" }, c.offers_open ? `${c.offers_open} sealed · Check proof on review` : "No sealed reports available"),
      ),
      el("p", { class: "buttons" },
        !paused && (c.offers_open || held) ? el("a", { class: "button", href }, held ? "View your purchase" : "Review the sealed report") : null,
        el("a", { href: `#/desk/${encodeURIComponent(c.id)}` }, "Prove it (researcher)"),
      ),
    );
  });
  const fee = el("p", { class: "small muted fee", "data-pending": true }, "Routing fee cap pending…");
  const mine = myChallenges();
  const made = purchases.all(store).filter((r) => ["settled", "paid"].includes(r.state));
  if (paused) setRole(null, "You are a visitor: the payment desk is paused");
  else if (ready) setRole("maintainer", "You are the maintainer: review a sealed report");
  show(
    releaseQaDesk(),
    el("section", { class: "market-panel", "aria-labelledby": "market-title" },
      el("div", { class: "section-heading" },
        el("h2", { id: "market-title", tabindex: "-1" }, "Testnet catalogue"),
        el("span", { class: "lane-tag testnet-tag" }, "Fiber testnet"),
      ),
      el("p", { class: "market-intro" }, "Published offers use the Fiber testnet. The practice case above does not."),
      paused || !ready
        ? el("div", { class: "featured" },
            el("h3", {}, "Report availability"),
            el("p", { class: "notice" }, paused ? "The payment desk is paused while the receiving node is offline." : "No new sealed report is available to buy right now."),
            state.cfg?.recordedRun ? el("a", { class: "button primary", href: "#/recorded" }, "See a recorded purchase") : null,
          )
        : el("div", { class: "featured" },
            el("h2", {}, ready.id === "chrono-1705" ? "A timestamp changes when it is saved." : titles[ready.id]),
            el("p", {}, summaries[ready.id]),
            el("div", { class: "terms small" }, el("span", { class: "mono" }, ready.challenge.repo), el("span", {}, "Sealed report")),
            el("a", { class: "button primary", href: `#/c/${encodeURIComponent(ready.id)}` }, `Review the sealed report · ${shannonsToCkb(ready.challenge.price_shannons)} test CKB`),
            fee,
          ),
      cards.length ? el("ol", { class: "cards", "aria-label": "Published challenges" }, cards) : null,
    ),
    el(
      "section",
      { class: "sides", "aria-label": "Play both sides" },
      el("div", { class: "side" }, el("h2", {}, "Maintainer"), el("p", {}, "Write your own challenge, signed with a key made in this browser, then buy the report for it."), el("a", { class: "button", href: "#/maintainer" }, "Write a challenge")),
      el("div", { class: "side" }, el("h2", {}, "Researcher"), el("p", {}, "Check an input in your browser, then send it to our demo prover to make an offer."), el("a", { class: "button", href: "#/desk" }, "Open the researcher's desk")),
    ),
    made.length
      ? [
          el("h2", {}, "Your purchases"),
          el("ul", { class: "plain" }, made.map((r) => el("li", {}, el("a", { href: `#/o/${encodeURIComponent(r.challenge_id)}/${encodeURIComponent(r.offer_id)}` }, r.challenge_id)))),
        ]
      : null,
    mine.length
      ? [
          el("h2", {}, "Your challenges"),
          el("ul", { class: "plain" }, mine.map((c) => el("li", {}, el("a", { href: `#/c/${encodeURIComponent(c.id)}` }, c.title ?? c.id), " ", el("span", { class: "muted small" }, `${ckb(c.price_shannons)} · `), el("a", { class: "small", href: `#/desk/${encodeURIComponent(c.id)}` }, "desk")))),
        ]
      : null,
  );
  // Show the offer without waiting for the hub fee or the receiver check.
  if (!(await sessionReady)) throw new Error("Could not load the payment settings.");
  if (token !== state.view) return;
  if (!paused && state.cfg.researcherOnline === false) return challengesScreen(token, list);
  fee.removeAttribute("data-pending");
  if (ready && !paused) fee.textContent = `Routing fee cap · ${shannonsToCkb(maxFeeFor(ready.challenge.price_shannons))} test CKB`;
}

function checklist(rows) {
  return el(
    "ol",
    { class: "checks" },
    rows.map((r) =>
      el("li", { class: r.ok ? "ok" : "fail" }, badge(r.ok ? "ok" : "fail"), el("span", { class: "label" }, r.label), el("span", { class: "detail mono" }, r.detail)),
    ),
  );
}

function sealedDoc(ctx, { opening = false } = {}) {
  const c = ctx.journal?.C ? unhex(ctx.journal.C) : null;
  return el(
    "figure",
    { class: `sealed${opening ? " opening" : ""}`, "aria-label": "Sealed report" },
    el(
      "div",
      { class: "sealed-body" },
      el("p", { class: "doc-head mono" }, `REPORT · ${ctx.challengeId} · offer ${ctx.offer.offer_id}`),
      // In the flow under the head, so it can never cover the offer id however the head wraps.
      el("div", { class: "strip", "aria-hidden": "true" }, el("span", {}, "SEALED · payment delivers the key")),
      el("p", { class: "muted" }, isVisitorId(ctx.challengeId)
        ? "This is the encrypted input. Our server and demo prover see anything sent through the desk. To decrypt this copy, the buyer needs the payment key and this challenge's private maintainer key."
        : "This is the encrypted input. Our demo prover saw it and holds the payment key. Anyone with that key can decrypt this copy using the shared demo maintainer key."),
      el("pre", { class: "mono cipher" }, c ? hexdump(c.subarray(0, 96)) + (c.length > 96 ? `\n… ${c.length - 96} more bytes` : "") : "no verified ciphertext"),
    ),
  );
}

async function purchaseScreen(token, challengeId, opts) {
  const loadedAt = performance.now();
  // A sent payment resumed after a reload waits here for the node; say so from the start.
  const resuming = opts.offerId && purchases.get(store, opts.offerId)?.state === "sent" && !state.node;
  show(loading(resuming ? "Checking this payment. Starting your payment node…" : "Checking the offer in your browser…"));
  let ctx;
  try {
    ctx = await loadOffer(challengeId, opts);
  } catch (e) {
    if (token !== state.view) return;
    return show(
      el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges")),
      el("h1", {}, e.held ? "A payment is in progress" : "No offer to buy yet"),
      el("p", { class: "notice" }, e.message),
      retryButton(),
      el("p", { class: "buttons" }, el("a", { class: "button primary", href: `#/desk/${encodeURIComponent(challengeId)}` }, "Prove one at the researcher's desk"), " ", el("a", { class: "button", href: "#/" }, "Back to challenges")),
    );
  }
  if (token !== state.view) return;
  const rec = purchases.get(store, ctx.offer.offer_id);
  if (ctx.variant === "genuine") {
    timings.offerLoadStarted = loadedAt;
    mark("offerChecksDone");
  }
  if (rec?.state === "settled" && ctx.variant === "genuine") return reportScreen(token, ctx, rec);

  const genuine = ctx.variant === "genuine";
  ctx.reviewHash = location.hash;
  const notice = genuine && !opts.offerId && state.abandonNotice?.challengeId === challengeId ? state.abandonNotice : null;
  if (notice) state.abandonNotice = null;
  const original = offerHref(challengeId, ctx.offer.offer_id);
  const actions = el("div");
  const progress = el("p", { id: "payment-progress", class: "payment-progress muted small", role: "status", "aria-live": "polite", "aria-atomic": "true" });
  const payBox = el("div", { class: "pay" }, actions, progress);
  let ownNode = null;
  const paintPay = () => {
    if (ownNode) ownNode.hidden = ownNodeHidden(ctx);
    const current = purchases.get(store, ctx.offer.offer_id);
    const { controls, words, fallback } = payControls(ctx, current, token);
    if (controls !== actions.firstChild) fill(actions, controls);
    if (progress.textContent !== words) progress.textContent = words;
    progress.hidden = !words;
    payBox.querySelector(".payment-fallback")?.remove();
    if (ctx.walletRow) {
      if (!ctx.walletRow.isConnected) payBox.append(ctx.walletRow);
      ctx.walletRow.hidden = Boolean(current) || (!ctx.walletOpen && (controls !== ctx.paymentButtons || ctx.setupButton.hidden));
    }
    if (fallback) payBox.append(fallback);
  };
  paintPay();
  ctx.repaint = paintPay;
  state.repaintPay = () => token === state.view && paintPay();
  if (genuine && ctx.passed) {
    ownNode = ownNodeBox(ctx, token);
    ownNode.hidden = ownNodeHidden(ctx);
  }

  const tamper = genuine
    ? el(
        "p",
        { class: "tamper" },
        el("strong", {}, "Test a copy"),
        el("a", { href: `${original}/altered-invoice` }, "Try a swapped invoice"),
        el("a", { href: `${original}/altered-proof` }, "Try a tampered proof"),
      )
    : el("p", { class: "tamper" }, el("a", { href: original }, "Back to the genuine offer"));
  const detected = ctx.rows.find((r) => !r.ok && r.id === (ctx.variant === "altered-proof" ? "receipt" : "payment_hash"));
  const checksSummary = ctx.summary.map(({ label, status }) =>
    el("li", {}, badge(status, status === "pending" ? "Not verified" : undefined), " ", label));
  const evidencePanel = el("section", { class: "review-panel review-evidence", "aria-labelledby": "review-evidence-title" },
    el("h2", { id: "review-evidence-title" }, "Evidence review"),
    el("p", { class: "rule review-rule" }, ctx.challenge.rule),
    el("ul", { class: "plain summary", "aria-label": "Verification summary" }, checksSummary),
    el("p", { class: "small muted review-scope" }, "The proof concerns the old revision. The fixed revision is checked separately after opening."),
    el("details", { class: "review-source" }, el("summary", {}, "Full signed rule"),
      kv([["Rule", ctx.challenge.rule], ["Repository", ctx.challenge.repo], ["Revision", ctx.challenge.old_rev]])),
  );

  show(
    el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Work desk"), " / ", ctx.challenge.title ?? challengeId),
    el("h1", {}, genuine ? "Review and pay" : "Altered offer"),
    notice ? el("p", { class: "notice", role: "note" }, `You started over with this fresh offer. The earlier payment stays stuck in this browser and is never sent again from here. If it ever completed later, you would have paid for two offers (about ${shannonsToCkb(notice.price)} test CKB each).`) : null,
    state.verifierError ? el("div", { class: "notice buttons" }, "The proof verifier could not load. Payment is disabled.", retryButton()) : null,
    !ctx.buyer.held || strip0x(ctx.challenge.maintainer_pubkey) !== ctx.buyer.pubkey
      ? el("p", { class: "alteration", role: "note" }, `This offer is sealed to maintainer key ${strip0x(ctx.challenge.maintainer_pubkey)}. This browser holds ${ctx.buyer.held ? "a different key" : "no key for it"}, so it cannot decrypt the report and the checks below fail. If the key is yours, load its file on the maintainer screen.`)
      : ctx.buyer.kind === "yours"
        ? el("p", { class: "notice small" }, "Your browser checks this offer against your maintainer key. It uses that private key and the payment key to decrypt the report.")
        : null,
    ctx.alteration ? el("p", { class: "alteration" }, ctx.alteration) : null,
    !genuine ? el("p", { class: "verdict fail", role: "status" },
      ctx.passed ? "The checks did not catch this alteration." : "Rejected. A check failed.",
      detected && !state.verifierError ? ctx.variant === "altered-proof" ? " The altered proof failed verification." : " The invoice does not match the proof." : "",
      " No payment was sent.",
    ) : null,
    el("div", { class: genuine ? "review-grid" : "review-grid review-flat" },
      evidencePanel,
      genuine ? el("section", { class: "review-panel review-payment", "aria-labelledby": "review-payment-title" },
        el("div", { class: "review-payment-head" },
          el("h2", { id: "review-payment-title" }, "Payment review"),
          el("p", { class: "lane-tag testnet-tag" }, "Fiber testnet")),
        paymentTerms(ctx.challenge.price_shannons),
        payBox,
      ) : null,
    ),
    tamper,
    el("div", { class: "split" }, sealedDoc(ctx), el("section", { class: "checkpanel", "aria-label": "Checks" }, el("h2", {}, "Checks, all in your browser"), checklist(ctx.rows))),
    el("p", {}, el("button", { type: "button", class: "link", onclick: () => openEvidence(ctx) }, "Open the evidence")),
    ownNode,
  );
}

function paymentTerms(amount) {
  const price = BigInt(String(amount));
  const fee = maxFeeFor(price);
  const term = (label, value) => el("div", {}, el("dt", {}, label), el("dd", {}, ckb(value)));
  return el("section", { class: "payment-terms", "aria-labelledby": "payment-terms-title" },
    el("h2", { id: "payment-terms-title" }, "Payment terms"),
    el("dl", {}, term("Report bounty", price), term("Routing fee cap", fee), term("Maximum payment", price + fee)),
    el("p", { class: "small muted" }, store.getItem(FUNDER_ITEM) === "wallet" ? "Testnet CKB from your own wallet's channel." : "Sponsored testnet CKB."),
  );
}

function readyToPay(price) {
  return state.node && !state.scratch && !state.funding && state.usable && !state.hubClosed &&
    state.spendable >= price + maxFeeFor(price);
}

function payControls(ctx, rec, token) {
  const price = BigInt(String(ctx.challenge.price_shannons));
  const busy = rec && (["intent", "sent", "settled"].includes(rec.state) || ctx.paymentStage === "success");
  if (rec && !busy) return { controls: progressView(ctx, rec), words: "" };
  const routeProblem = routeReason(ctx.route, price);
  const hasPurchase = state.scratch && purchases.all(store).length > 0;
  let reason = null;
  if (rec?.state === "settled" || ctx.paymentStage === "opening") reason = "Opening the report with the revealed key.";
  else if (ctx.paymentStage === "success") reason = "Payment settled. Checking the revealed key.";
  else if (rec?.state === "sent") reason = sentWords(rec);
  else if (rec?.state === "intent") reason = ctx.paying && !rec.send_error && ctx.paymentStage !== "checking" ? "Sending payment through your channel." : "Checking whether your payment was sent.";
  else if (ctx.payRefused) reason = `No payment sent: ${ctx.payRefused}. Reload to review again.`;
  else if (ctx.paying) reason = "Checking the offer again before paying.";
  else if (ctx.variant !== "genuine" || !ctx.passed) reason = "A required check is missing or failed. Paying is disabled for this offer.";
  else if (routeProblem) reason = routeProblem;
  else if (hasPurchase) reason = "This browser has a purchase record and no browser payment channel. You can pay from your own node.";
  else if (purchases.blocking(store, ctx.challengeId)) reason = "This challenge already has a purchase in this browser.";
  else if (state.funding) reason = "Setting up your payment channel. No payment will be sent.";
  else if (state.scratch) reason = ctx.channelError ?? "Set up your payment channel first. Setup does not pay for this report.";
  else if (!state.node || !state.usable) reason = ctx.channelError ?? "Waiting for your payment channel to be ready.";
  else if (state.hubClosed) reason = "The Proofdesk hub reports your payment channel closed. No payment will be sent.";
  else if (!readyToPay(price)) reason = `Your channel has ${ckb(state.spendable)}, not enough for this bounty plus routing fee.`;
  const showActions = !rec || ctx.paying;
  if (showActions && !ctx.paymentButtons) {
    ctx.setupButton = el("button", { type: "button", "aria-describedby": "payment-progress",
      onclick: event => setupForOffer(ctx, token, event) }, "Set up payment channel");
    ctx.payButton = el("button", { type: "button", class: "primary", "aria-describedby": "payment-progress",
      onclick: event => pay(ctx, token, event) }, `Pay ${ckb(price)} & open`);
    ctx.walletButton = el("button", { type: "button", onclick: event => openWalletPanel(ctx, token, event) }, "Fund with my own wallet");
    ctx.paymentButtons = el("div", { class: "buttons payment-buttons" }, ctx.setupButton, ctx.walletButton, ctx.payButton);
    ctx.walletRow = el("div", { class: "small" }, el("p", {}, "Fund with my own wallet uses a CKB testnet wallet instead of a sponsored channel."));
  }
  // A closed channel disables paying and setup only on an offer with no purchase record in this
  // browser; a purchase in flight or settled keeps its own controls and report.
  if (!rec && channelClosed()) {
    ctx.setupButton.hidden = true;
    ctx.setupButton.disabled = true;
    ctx.payButton.disabled = true;
    return { controls: ctx.paymentButtons, words: channelClosedWords(), fallback: null };
  }
  if (showActions) {
    ctx.setupButton.hidden = !ctx.passed || Boolean(rec) || ctx.paying || !state.scratch || hasPurchase || Boolean(routeProblem);
    ctx.setupButton.disabled = ctx.setupButton.hidden || !maySetUp(ctx, token);
    ctx.walletButton.hidden = ctx.setupButton.hidden;
    ctx.walletButton.disabled = ctx.setupButton.disabled || !mayFundFromWallet(ctx, token);
    ctx.payButton.disabled = Boolean(reason) || !liveOffer(ctx, token);
  }
  const sentControls = rec?.state === "sent" ? sentButtons(ctx, rec, token) : null;
  const fallback = !rec && !ctx.paying && reason && ctx.passed && state.cfg?.recordedRun ? el("p", { class: "payment-fallback small" }, el("a", { href: "#/recorded" }, "See a recorded run instead"), " (a recording of an earlier real purchase, clearly marked; nothing is paid).") : null;
  return { controls: sentControls ?? (showActions ? ctx.paymentButtons : null), words: reason ?? "Your channel is ready. Pay sends one payment. Keep this browser's record to avoid resending.", fallback };
}

const NEW_CHANNEL_WORDS = "close every private window and then open it in a new private window. That gets a new payment channel and a fresh offer.";
const CLOSED_CHANNEL_WORDS = "The Proofdesk hub closed your payment channel after the connection dropped. The payee has not received your payment.";
function channelClosedWords() {
  return `This browser's payment channel was closed by the Proofdesk hub, so this browser cannot pay for offers. To buy a report, open this page in another browser profile, or ${NEW_CHANNEL_WORDS}`;
}

// After a closed-channel set-aside. "channel_closed": the hub's closed channel holds this
// offer's payment, so the server withdrew the offer (that payment hash must never be paid
// again). "channel_closed_empty": the hub's list showed no pending payment on the closed
// channel, so nothing was withdrawn.
function setAsideClosedWords(rec) {
  const held = rec.reason === "channel_closed"
    ? "This offer has been withdrawn so nobody can pay it again by mistake."
    : "The hub's list shows no pending payment on the closed channel, so this offer was not withdrawn.";
  return `${CLOSED_CHANNEL_WORDS} ${held} To buy a report, open the challenge link below in another browser profile, or ${NEW_CHANNEL_WORDS} Any test CKB left on the closed channel is settled on chain by the network.`;
}

function sentWords(rec) {
  const id = rec.offer_id;
  if (state.resending.has(id)) return "Sending the same payment again through your channel.";
  if (state.resend.has(id)) return "Your node has no record of this payment. Your node's channel shows no money moved and nothing in flight, and the payee confirms this invoice is unpaid. You can send the same payment again, with the same invoice and payment hash.";
  if (state.abandoning.has(id)) return "Asking the Proofdesk hub and the payee once more before starting over. Nothing is sent.";
  if (state.exit.has(id)) {
    if (state.exitVerdict.get(id)?.hub === "closed") {
      return `${CLOSED_CHANNEL_WORDS} You can set this payment aside. Nothing is sent again.`;
    }
    return `Your node still shows this payment as stuck, but the Proofdesk hub sees nothing in flight on your channel and the payee confirms this invoice is unpaid, so the payment has not arrived. You can start over with a fresh offer. Nothing is sent when you do. The stuck attempt stays in this browser: if it ever completed later, you would have paid for two offers (about ${shannonsToCkb(rec.buyer_channel?.amount ?? 0)} test CKB each).`;
  }
  if (state.scratch) return "This browser has a sent payment but not the payment node that sent it, so it cannot check the payment here. Nothing is sent again.";
  if (state.nodeError) return `Your payment node could not start (${state.nodeError}), so this payment cannot be checked. Nothing is sent again.`;
  if (!state.polling.has(id)) return "Checking this payment. Starting your payment node…";
  const last = state.lastProbe.get(id);
  const again = last?.rechecked ? "Checked again. " : "";
  const verdict = state.resendVerdict.get(id);
  if (last?.seen === "missing") {
    if (verdict === "unconfirmed") return `${again}Your node has no record of this payment, but the payment status could not be confirmed as unpaid. Nothing is sent again and this offer stays pending.`;
    if (verdict === "off-sale") return `${again}Your node has no record of this payment, but Proofdesk has taken this offer off sale (a payment to it may be in flight through the Proofdesk hub), so it will not be sent again.`;
    if (verdict === "capped" || (rec.resends ?? 0) >= 1) return `${again}This payment has already been sent again once, so it will not be sent again.`;
    if (verdict === "no-fee-cap") return `${again}This saved payment has no recorded fee cap, so it will not be sent again.`;
  }
  const exit = state.exitVerdict.get(id);
  // A closed hub answer that is not yet confirmed (one answer, or a payee that is not unpaid)
  // keeps the neutral waiting words below: nothing is said to be unpaid until it is confirmed.
  if (exit?.verdict === "confirming" && exit.hub !== "closed") return `${again}Your node still shows this payment as stuck. The Proofdesk hub sees nothing in flight on your channel; asking it again a few seconds apart before you can start over. Nothing is sent again.`;
  if (exit?.verdict === "unconfirmed" && exit.hub !== "closed") {
    const why = exit.hub !== "idle"
      ? exit.hub === "busy" ? "the Proofdesk hub still sees a payment in flight on your channel" : "the Proofdesk hub could not confirm that nothing is in flight on your channel"
      : exit.payee === "paid" ? "the payee reports this invoice as paid" : "the payee could not confirm this invoice is unpaid";
    return `${again}Your node still shows this payment as stuck, and ${why}, so you cannot start over yet. Nothing is sent again. Keep this page open; it keeps checking.`;
  }
  if (!rec.slow) return "Payment sent. Waiting for the payment to settle.";
  if (last?.seen === "missing") return `${again}Your node has no record of this payment, but your channel does not yet confirm that nothing is in flight. Nothing is sent again until it does.`;
  if (last?.seen === "unknown") return `${again}Your node could not report this payment's status (${last.error}). Nothing is sent again while its status is unknown.`;
  return `${again}Still waiting for settlement. Your node reports this payment as ${last?.seen ?? "pending"}, so it may still complete. Nothing is sent again while it may be in flight.`;
}

// "Send the payment again" only when resendCheck() passed; "Start over with a fresh offer" only
// when exitCheck() passed; "Check payment status" once a payment is slow, capped, or unconfirmed
// on the payee side. None is shown while a resend or a start-over press runs.
function sentButtons(ctx, rec, token) {
  if (!ctx.sentButtons) {
    ctx.resendButton = el("button", { type: "button", class: "primary", "aria-describedby": "payment-progress",
      onclick: event => resend(ctx, token, event) }, "Send the payment again");
    ctx.recheckButton = el("button", { type: "button", "aria-describedby": "payment-progress",
      onclick: event => recheckPayment(ctx, token, event) }, "Check payment status");
    ctx.exitButton = el("button", { type: "button", class: "primary", "aria-describedby": "payment-progress",
      onclick: event => startOver(ctx, token, event) }, "Start over with a fresh offer");
    ctx.sentButtons = el("div", { class: "buttons payment-buttons" }, ctx.resendButton, ctx.exitButton, ctx.recheckButton);
  }
  const id = rec.offer_id;
  ctx.exitButton.textContent = state.exitVerdict.get(id)?.hub === "closed" ? "Set this payment aside" : "Start over with a fresh offer";
  const busy = state.resending.has(id) || state.abandoning.has(id);
  const capped = (rec.resends ?? 0) >= 1;
  ctx.resendButton.hidden = busy || capped || !state.resend.has(id);
  ctx.resendButton.disabled = ctx.resendButton.hidden;
  const explained = state.lastProbe.get(id)?.seen === "missing" && (capped || state.resendVerdict.has(id));
  ctx.recheckButton.hidden = busy || !ctx.resendButton.hidden || (!rec.slow && !explained) || state.scratch || !state.polling.has(id);
  ctx.recheckButton.disabled = ctx.recheckButton.hidden;
  ctx.exitButton.hidden = busy || !state.exit.has(id) || !ctx.resendButton.hidden;
  ctx.exitButton.disabled = ctx.exitButton.hidden;
  return ctx.resendButton.hidden && ctx.recheckButton.hidden && ctx.exitButton.hidden ? null : ctx.sentButtons;
}

function progressView(ctx, rec) {
  if (rec.state === "abandoned" && (rec.reason === "channel_closed" || rec.reason === "channel_closed_empty")) {
    const url = `${location.origin}${location.pathname}#/c/${encodeURIComponent(ctx.challengeId)}`;
    return [
      el("p", { class: "verdict fail", role: "status" }, badge("fail", "Channel closed"), " ", setAsideClosedWords(rec)),
      el("p", { class: "small muted" }, "Challenge link to copy: ", el("span", { class: "mono wrap-value" }, url)),
    ];
  }
  const words = {
    paid: ["ok", `Your node reported a successful payment. ${rec.opening_error} Keep this purchase to check its status. While this record remains, checking status does not resend payment.`],
    failed: ["fail", `The purchase could not be completed. ${rec.error ?? "Reason unknown"}. This offer stays closed in this browser.`],
    lost: ["fail", "This tab closed before the payment was sent, and your node has no record of it. No money moved. This offer stays closed in this browser; get a fresh offer."],
    abandoned: ["fail", "You set this payment aside after the Proofdesk hub and the payee confirmed it has not arrived. It stays stuck in this browser and is never sent again from here. This offer stays closed in this browser; get a fresh offer."],
  }[rec.state];
  const out = [el("p", { class: `verdict ${words[0]}`, role: "status" }, badge(words[0], words[0] === "ok" ? "Paid" : words[0] === "fail" ? "Failed" : "Pending"), " ", words[1])];
  if (rec.state === "paid" && !state.scratch) {
    out.push(el("button", { type: "button", onclick: async (event) => {
      event.currentTarget.disabled = true;
      await follow(rec.offer_id, () => {
        if (event.target.isConnected) ctx.repaint();
      }, { reconcile: true });
    } }, "Check payment status"));
  }
  if (rec.state === "paid") out.push(fiberReceipt(ctx, rec, false));
  if (rec.state === "failed" || rec.state === "lost" || rec.state === "abandoned") out.push(el("a", { class: "button", href: `#/c/${encodeURIComponent(ctx.challengeId)}` }, "Get a fresh offer"));
  return out;
}

// The invoice is offered for another node only to a visitor who can pay it once: no purchase of
// this offer in this browser short of settled, no dead-channel flag, and the server has not said
// the offer is withdrawn or held (here or in a 410 at the Pay press).
function ownNodeHidden(ctx) {
  const id = ctx.offer.offer_id;
  const rec = purchases.get(store, id);
  return ctx.offSale === true || (rec != null && rec.state !== "settled") || channelClosed() ||
    state.hubStatus.get(id)?.withdrawn === true || state.payeeStatus.get(id)?.offSale === true;
}

function ownNodeBox(ctx, token) {
  const input = el("input", { type: "text", id: "own-preimage", class: "mono", inputmode: "text", autocomplete: "off", spellcheck: "false", placeholder: "64 hex characters", "aria-describedby": "own-msg" });
  const msg = el("p", { id: "own-msg", class: "small", role: "status" });
  const area = el("textarea", { class: "mono", readonly: true, rows: "4", "aria-label": "Invoice" });
  area.value = ctx.invoice;
  return el(
    "details",
    { class: "own-node" },
    el("summary", {}, "Pay from your own node"),
    el("p", {}, "If your Fiber testnet node settles this invoice, paste the payment key it returns to open the report."),
    area,
    el("p", {}, el("button", { type: "button", class: "link", onclick: () => navigator.clipboard?.writeText(ctx.invoice).then(() => (msg.textContent = "Invoice copied.")) }, "Copy invoice")),
    el("label", { for: "own-preimage" }, "Payment preimage"),
    input,
    el(
      "button",
      {
        type: "button",
        onclick: async () => {
          const k = strip0x(input.value.trim());
          if (!/^[0-9a-f]{64}$/.test(k)) return (msg.textContent = "That is not 64 hex characters.");
          if ((await sha256Hex(unhex(k))) !== strip0x(ctx.journal.H)) return (msg.textContent = "Fail: sha256 of that value is not this offer's payment hash H.");
          let rec = purchases.get(store, ctx.offer.offer_id);
          if (!rec) {
            try {
              rec = purchases.begin(store, { offer_id: ctx.offer.offer_id, challenge_id: ctx.challengeId, payment_hash: ctx.fields.paymentHash, invoice: ctx.invoice, route: "own-node", snapshot: snapshotOf(ctx) });
            } catch (e) {
              return (msg.textContent = `Not opened: ${e.message}.`);
            }
          }
          purchases.update(store, ctx.offer.offer_id, { state: "settled", preimage: k });
          go(`#/o/${encodeURIComponent(ctx.challengeId)}/${encodeURIComponent(ctx.offer.offer_id)}`);
        },
      },
      "Open with this key",
    ),
    msg,
  );
}

// ---------- paying ----------

// What a purchase keeps: the challenge file, signature and offer exactly as checked.
function snapshotOf(ctx) {
  let b = "";
  for (const x of ctx.challengeBytes) b += String.fromCharCode(x);
  return { challenge_b64: btoa(b), signature: ctx.challengeSig, offer: ctx.offer };
}

// What the node knows about a payment hash: "found", "missing" (an explicit not-found
// answer), or "unknown" (any other error; it says nothing about the payment).
async function probe(paymentHash) {
  try {
    return { known: "found", payment: await state.node.getPayment("0x" + paymentHash) };
  } catch (e) {
    return { known: nodeModule.isNotFound(e) ? "missing" : "unknown", error: e };
  }
}

const seenOf = (p) => ({ seen: p.known === "found" ? p.payment?.status ?? "found" : p.known, error: p.error?.message ?? null });

const PAYEE_STATUS_TIMEOUT_MS = 5000;
const PAYEE_STATUS_POLL_MS = 5000;
const PAYEE_STATUS_ERROR_POLL_MS = 1200;

async function payeeInvoiceStatus(offerId, { fresh = false } = {}) {
  const cached = !fresh ? state.payeeStatus.get(offerId) : null;
  const ttl = cached?.status === "unknown" ? PAYEE_STATUS_ERROR_POLL_MS : PAYEE_STATUS_POLL_MS;
  if (cached && performance.now() - cached.at < ttl) return cached.status;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), PAYEE_STATUS_TIMEOUT_MS);
  try {
    const suffix = fresh ? "?fresh=1" : "";
    const body = await getJson(`/api/offers/${encodeURIComponent(offerId)}/invoice-status${suffix}`, { signal: ac.signal });
    const status = body?.status === "unpaid" || body?.status === "paid" || body?.status === "unknown" ? body.status : "unknown";
    // Off sale: the server withdrew this offer, or holds it while a payment to it is in flight.
    const offSale = body?.withdrawn === true || body?.held === true;
    state.payeeStatus.set(offerId, { status, offSale, at: performance.now() });
    return status;
  } catch {
    const status = "unknown";
    state.payeeStatus.set(offerId, { status, at: performance.now() });
    return status;
  } finally {
    clearTimeout(timer);
  }
}

// Whether a sent payment the node has no record of may be sent again or released. Only when
// this page's node reconnected its channel, that one channel to the hub is the channel it was
// paid from, shows nothing in flight (no offered/received TLC balance and empty pending_tlcs)
// and still has the balance saved before paying, the invoice matches, and the server's
// payee-side check confirms "unpaid", and the server has not taken the offer off sale. Returns
// { verdict: "ready" | "expired" | "unconfirmed" | "off-sale" | "capped" | "no-fee-cap", fields },
// or null when the local channel check fails.
async function resendCheck(rec, { fresh = false } = {}) {
  const node = state.node;
  const before = rpcQuantity(rec.buyer_channel?.balance);
  if (!node || state.scratch || state.funding || !state.usable || state.hubClosed || before == null) return null;
  const channels = await node.hubChannels().catch(() => null);
  if (!Array.isArray(channels) || channels.length !== 1) return null;
  const [c] = channels;
  const pendingTlcs = c?.pending_tlcs;
  if (c?.channel_id !== rec.buyer_channel.id || c.state?.state_name !== "ChannelReady" || c.enabled !== true ||
      rpcQuantity(c.offered_tlc_balance) !== 0n || rpcQuantity(c.received_tlc_balance) !== 0n ||
      (pendingTlcs != null && (!Array.isArray(pendingTlcs) || pendingTlcs.length > 0)) ||
      rpcQuantity(c.local_balance) !== before) return null;
  const fields = await node.parseInvoice(rec.invoice).then(invoiceFields).catch(() => null);
  if (fields?.paymentHash !== rec.payment_hash || fields.timestampMs == null || fields.expirySecs == null) return null;
  const expiresAt = Number(fields.timestampMs + fields.expirySecs * 1000n);
  const expired = expiresAt <= Date.now() + PAY_MARGIN_MS;
  const payee = await payeeInvoiceStatus(rec.offer_id, { fresh });
  if (node !== state.node || state.funding || !state.usable || state.hubClosed) return null;
  if (payee !== "unpaid") return { verdict: "unconfirmed", payee, fields };
  if (expired) return { verdict: "expired", fields };
  if (state.payeeStatus.get(rec.offer_id)?.offSale) return { verdict: "off-sale", fields };
  if ((rec.resends ?? 0) >= 1) return { verdict: "capped", fields };
  if (rpcQuantity(rec.feeCap) == null) return { verdict: "no-fee-cap", fields };
  return { verdict: "ready", fields };
}

// One trusted press sends the same payment again, at most once per purchase. The record
// already exists and blocks the challenge; at the press we re-check the node's answer and
// hub connection, then inside resendCheck() the channel read comes first, followed by
// parseInvoice and a fresh payee fetch (up to 5 s). Only synchronous checks and the
// record write run between that payee answer and sendPayment().
async function resend(ctx, token, event) {
  const id = ctx.offer.offer_id;
  if (!trustedPress(event, ctx.resendButton) || !liveOffer(ctx, token) || state.resending.has(id) ||
      state.abandoning.has(id) || state.resent.has(id) || !state.resend.has(id)) return;
  state.resending.add(id);
  state.resend.delete(id);
  ctx.repaint();
  const node = state.node;
  const revision = state.channelRevision;
  const unchanged = () => node === state.node && revision === state.channelRevision && liveOffer(ctx, token);
  try {
    const rec = purchases.get(store, id);
    const feeCap = rpcQuantity(rec?.feeCap);
    if (rec?.state !== "sent" || (rec.resends ?? 0) >= 1 || feeCap == null) return;
    const p = await probe(rec.payment_hash);
    if (p.known !== "missing") state.lastProbe.set(id, seenOf(p));
    if (p.known !== "missing" || !unchanged()) return;
    if (!(await node.hubConnected().catch(() => false)) || !unchanged()) return;
    const check = await resendCheck(rec, { fresh: true });
    if (check?.verdict !== "ready" || !unchanged() || purchases.get(store, id)?.state !== "sent" || state.resent.has(id)) {
      if (check?.verdict && check.verdict !== "expired") state.resendVerdict.set(id, check.verdict);
      else state.resendVerdict.delete(id);
      return;
    }
    const path = node.paymentRoute === "trampoline" && check.fields.payee === strip0x(state.cfg.researcherPubkey)
      ? "trampoline" : "full route";
    state.resent.add(id);
    state.resendVerdict.delete(id);
    purchases.update(store, id, { resends: (rec.resends ?? 0) + 1, resent_at: new Date().toISOString(), slow: false });
    mark("resendingPayment");
    try {
      const result = await node.sendPayment(rec.invoice, feeCap, path);
      if (strip0x(result.payment_hash) !== rec.payment_hash) throw new Error("the node returned a different payment hash");
      mark("paymentResent");
    } catch (e) {
      // As in pay(): only an explicit not-found combined with a payee-side "unpaid"
      // answer releases the offer. Anything else stays "sent" and is followed.
      const after = await probe(rec.payment_hash);
      state.lastProbe.set(id, seenOf(after));
      if (after.known === "found") mark("paymentResent");
      else if (after.known === "missing") {
        const payee = await payeeInvoiceStatus(rec.offer_id, { fresh: true });
        if (payee === "unpaid") {
          purchases.update(store, id, { state: "failed", error: `the node refused to send it again (${e.message})` });
        } else {
          state.resendVerdict.set(id, "unconfirmed");
        }
      }
    }
  } finally {
    state.resending.delete(id);
    if (liveOffer(ctx, token)) ctx.repaint();
  }
  follow(id, () => state.repaintPay?.());
}

// Asks the node (and payee when missing) once more and shows its answer. Never changes the purchase.
async function recheckPayment(ctx, token, event) {
  const rec = purchases.get(store, ctx.offer.offer_id);
  if (!trustedPress(event, ctx.recheckButton) || !liveOffer(ctx, token) || !state.node || state.scratch || rec?.state !== "sent") return;
  ctx.recheckButton.disabled = true;
  const p = await probe(rec.payment_hash);
  state.lastProbe.set(rec.offer_id, { ...seenOf(p), rechecked: true });
  if (p.known === "missing" && !state.resending.has(rec.offer_id) && !state.resent.has(rec.offer_id)) {
    const check = await resendCheck(rec, { fresh: true });
    const verdict = check?.verdict ?? null;
    if (verdict === "ready") state.resend.add(rec.offer_id);
    else state.resend.delete(rec.offer_id);
    if (verdict && verdict !== "expired") state.resendVerdict.set(rec.offer_id, verdict);
    else state.resendVerdict.delete(rec.offer_id);
  } else {
    state.resend.delete(rec.offer_id);
    state.resendVerdict.delete(rec.offer_id);
  }
  if (liveOffer(ctx, token)) ctx.repaint();
}

// The server's read of the hub's own channel list for the buyer channel: "idle" (that channel is
// ready with nothing in flight), "closed" (that channel is Closed holding only this offer's
// payment as AnnounceWaitAck pending TLCs, or nothing and zero balances), "busy", or "unknown".
// Cached like payeeInvoiceStatus(), with the server's `withdrawn` flag for this offer.
async function hubChannelStatus(offerId, channelId, { fresh = false } = {}) {
  const cached = !fresh ? state.hubStatus.get(offerId) : null;
  const ttl = cached?.status === "unknown" ? PAYEE_STATUS_ERROR_POLL_MS : PAYEE_STATUS_POLL_MS;
  if (cached?.channel === channelId && performance.now() - cached.at < ttl) return cached.status;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), PAYEE_STATUS_TIMEOUT_MS);
  let status = "unknown";
  let withdrawn = false;
  try {
    const body = await getJson(`/api/offers/${encodeURIComponent(offerId)}/hub-status?channel=${encodeURIComponent(channelId)}${fresh ? "&fresh=1" : ""}`, { signal: ac.signal });
    if (body?.status === "idle" || body?.status === "closed" || body?.status === "busy") status = body.status;
    withdrawn = body?.withdrawn === true;
  } catch {
    status = "unknown";
  } finally {
    clearTimeout(timer);
  }
  const at = performance.now();
  state.hubStatus.set(offerId, { status, channel: channelId, at, withdrawn });
  // Consecutive answers of the same kind from separate requests; anything else starts the run again.
  const run = state.hubIdleRun.get(offerId);
  if ((status === "idle" || status === "closed") && run?.channel === channelId && run.kind === status) run.last = at;
  else if (status === "idle" || status === "closed") state.hubIdleRun.set(offerId, { channel: channelId, kind: status, first: at, last: at });
  else state.hubIdleRun.delete(offerId);
  return status;
}

// Whether a sent payment stuck in this browser's node may be set aside. Only
// when no resend was used, the funded node is connected, its one hub channel is the saved one,
// ready, with the balance saved before paying and an offered TLC balance (the wedge: this node
// offers a TLC), and the node has the payment as Created or Inflight or has no record of it.
// Then the server's hub check must answer "idle" or "closed" on separate requests of that same
// kind at least 3 s apart, and its payee check "unpaid". Returns { verdict: "ready" | "confirming"
// | "unconfirmed", hub, payee }, or null when a local check fails.
async function exitCheck(rec, p, { fresh = false } = {}) {
  const fail = () => {
    state.hubIdleRun.delete(rec.offer_id);
    return null;
  };
  const node = state.node;
  const before = rpcQuantity(rec.buyer_channel?.balance);
  const channelId = rec.buyer_channel?.id;
  const status = p.known === "found" ? p.payment?.status : null;
  if (!node || state.scratch || state.funding || !state.usable || before == null || rec.state !== "sent" ||
      (rec.resends ?? 0) !== 0 || state.resending.has(rec.offer_id) || state.resent.has(rec.offer_id) ||
      typeof channelId !== "string" || !/^0x[0-9a-f]{64}$/.test(channelId) ||
      !(status === "Created" || status === "Inflight" || p.known === "missing")) return fail();
  if (!(await node.hubConnected().catch(() => false))) return fail();
  const channels = await node.hubChannels().catch(() => null);
  const c = Array.isArray(channels) && channels.length === 1 ? channels[0] : null;
  if (c?.channel_id !== channelId || c.state?.state_name !== "ChannelReady" || c.enabled !== true ||
      rpcQuantity(c.local_balance) !== before) return fail();
  if (!(rpcQuantity(c.offered_tlc_balance) > 0n)) return fail();
  const hub = await hubChannelStatus(rec.offer_id, channelId, { fresh });
  const quiet = hub === "idle" || hub === "closed";
  const payee = quiet ? await payeeInvoiceStatus(rec.offer_id, { fresh }) : null;
  if (node !== state.node || state.funding || !state.usable) return fail();
  const run = state.hubIdleRun.get(rec.offer_id);
  if (quiet && (!run || run.channel !== channelId || run.kind !== hub || !Number.isFinite(run.first) ||
      !Number.isFinite(run.last) || run.last < run.first)) state.hubIdleRun.delete(rec.offer_id);
  const steady = quiet && run?.channel === channelId && run.kind === hub && run.last - run.first >= HUB_IDLE_SPAN_MS;
  return { verdict: !quiet || payee !== "unpaid" ? "unconfirmed" : steady ? "ready" : "confirming", hub, payee };
}

// One trusted press sets a stuck payment aside; nothing is sent. The marker is set before the
// first await. At the press the node is asked again, then exitCheck() reads the channel and asks
// the hub and the payee fresh, and the hub is asked fresh once more after the payee; that second
// answer must be the same kind (idle or closed). Only synchronous checks and the "abandoned"
// record write run after the last answer, before anything else happens. An idle hub then opens a
// fresh offer; a closed hub stays on this offer, marks the browser's channel closed and shows the
// dead-channel message.
async function startOver(ctx, token, event) {
  const id = ctx.offer.offer_id;
  if (!trustedPress(event, ctx.exitButton) || !liveOffer(ctx, token) || state.abandoning.has(id) ||
      state.resending.has(id) || state.resent.has(id) || !state.exit.has(id)) return;
  state.abandoning.add(id);
  state.exit.delete(id);
  ctx.repaint();
  const node = state.node;
  const revision = state.channelRevision;
  const unchanged = () => node === state.node && revision === state.channelRevision && liveOffer(ctx, token);
  let done = null;
  let closedKind = false;
  try {
    const rec = purchases.get(store, id);
    if (rec?.state !== "sent" || (rec.resends ?? 0) !== 0) return;
    const p = await probe(rec.payment_hash);
    state.lastProbe.set(id, seenOf(p));
    if (!unchanged()) return;
    let check = await exitCheck(rec, p, { fresh: true });
    if (check?.verdict === "ready" && unchanged()) {
      const hub = await hubChannelStatus(id, rec.buyer_channel.id, { fresh: true });
      if (hub !== check.hub) check = { ...check, verdict: "unconfirmed", hub };
    }
    if (check?.verdict === "ready") {
      // After the second hub answer, the node's payment and channel must still show the same
      // stuck payment before anything is written. A Success or Failed answer, an unreadable
      // lookup, or any other channel state leaves the record alone for follow().
      const later = await probe(rec.payment_hash);
      state.lastProbe.set(id, seenOf(later));
      const stillStuck = later.known === "missing" || (later.known === "found" &&
        (later.payment?.status === "Created" || later.payment?.status === "Inflight"));
      const before = rpcQuantity(rec.buyer_channel?.balance);
      const channels = stillStuck ? await node.hubChannels().catch(() => null) : null;
      const c = Array.isArray(channels) && channels.length === 1 ? channels[0] : null;
      if (!stillStuck || !unchanged() || state.funding || state.scratch || !state.usable || before == null ||
          c?.channel_id !== rec.buyer_channel.id || c.state?.state_name !== "ChannelReady" || c.enabled !== true ||
          rpcQuantity(c.local_balance) !== before || !(rpcQuantity(c.offered_tlc_balance) > 0n)) {
        state.hubIdleRun.delete(id);
        return;
      }
    }
    if (check) state.exitVerdict.set(id, check);
    else state.exitVerdict.delete(id);
    const now = purchases.get(store, id);
    if (check?.verdict !== "ready" || !unchanged() || now?.state !== "sent" || (now.resends ?? 0) !== 0 ||
        state.resending.has(id) || state.resent.has(id)) return;
    closedKind = check.hub === "closed";
    const withdrawn = state.hubStatus.get(id)?.withdrawn === true;
    done = purchases.abandon(store, id, closedKind ? (withdrawn ? "channel_closed" : "channel_closed_empty") : null);
    if (done && closedKind) store.setItem(CHANNEL_CLOSED_ITEM, "1");
  } finally {
    state.abandoning.delete(id);
    if (!done && liveOffer(ctx, token)) ctx.repaint();
  }
  if (!done) return;
  mark("paymentAbandoned");
  state.exitVerdict.delete(id);
  if (closedKind) {
    if (liveOffer(ctx, token)) ctx.repaint();
    return;
  }
  state.abandonNotice = { challengeId: ctx.challengeId, price: String(ctx.challenge.price_shannons) };
  if (liveOffer(ctx, token)) go(`#/c/${encodeURIComponent(ctx.challengeId)}`);
}

const rpcQuantity = (value) => typeof value === "string" && /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(value) ? BigInt(value) : null;

async function findBuyerChannel({ id, balance: before, amount }, fee, poll = false) {
  const node = state.node;
  const balance = rpcQuantity(before);
  const price = rpcQuantity(amount);
  if (!node || balance == null || price == null) return null;

  const read = async () => {
    const channels = await node.hubChannels().catch(() => []);
    const used = channels.find((c) => c.channel_id === id);
    const after = rpcQuantity(used?.local_balance);
    return after != null && balance - after === price + fee ? used.channel_id : null;
  };
  if (!poll) return read();

  // Payment Success can arrive before the channel's balance reflects the commitment.
  const deadline = performance.now() + CHANNEL_POLL_FOR_MS;
  let timer;
  try {
    return await Promise.race([
      new Promise((resolve) => { timer = setTimeout(resolve, CHANNEL_POLL_FOR_MS, null); }),
      (async () => {
        while (performance.now() < deadline) {
          const channel = await read();
          const remaining = deadline - performance.now();
          if (remaining <= 0) break;
          if (channel) return channel;
          await sleep(Math.min(CHANNEL_POLL_MS, remaining));
        }
        return null;
      })(),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function settlementDetails(rec, payment) {
  const fee = rpcQuantity(payment.fee);
  const created = rpcQuantity(payment.created_at);
  const updated = rpcQuantity(payment.last_updated_at);
  const elapsed = created != null && updated != null && updated >= created ? updated - created : null;
  return {
    fee: fee?.toString() ?? rec.fiber?.fee ?? null,
    settle_ms: elapsed?.toString() ?? rec.fiber?.settle_ms ?? null,
    channel_id: rec.fiber?.channel_id ?? null,
  };
}

function lookupReceiptChannel(rec, poll, target) {
  const fee = rpcQuantity(rec.fiber?.fee);
  if (rec.buyer_channel && !rec.fiber?.channel_id && fee != null && state.node && !state.scratch) {
    if (!state.receiptChannels.has(rec.offer_id)) {
      state.receiptChannels.set(rec.offer_id, findBuyerChannel(rec.buyer_channel, fee, poll).then((channel) => {
        try {
          if (channel) purchases.recordBuyerChannel(store, rec.offer_id, channel);
        } catch {
          return undefined;
        } finally {
          if (target) mark("settlementDetailsDone", target);
        }
        return channel;
      }));
    }
    return state.receiptChannels.get(rec.offer_id);
  }
}

async function recordSuccess(rec, payment, ctx, token, target = timings) {
  // Success is durable even if the tab closes while checking the returned key or channel.
  rec = purchases.get(store, rec.offer_id);
  if (rec.state !== "settled") {
    if (target.paymentSuccess == null) mark("paymentSuccess", target);
    if (ctx) {
      ctx.paymentStage = "success";
      if (token === state.view) ctx.repaint();
    }
    rec = purchases.update(store, rec.offer_id, { state: "paid", opening_error: "We could not verify the opening value.", fiber: settlementDetails(rec, payment) });
  }
  if (!lookupReceiptChannel(rec, true, target)) mark("settlementDetailsDone", target);
  const k = strip0x(payment.payment_preimage);
  const kHash = /^[0-9a-f]{64}$/.test(k) ? await sha256Hex(unhex(k)) : null;
  const valid = kHash != null && kHash === rec.payment_hash;
  const updated = valid ? purchases.update(store, rec.offer_id, { state: "settled", preimage: k, opening_error: null }) : rec;
  if (ctx) ctx.paymentStage = updated.state === "settled" ? "opening" : null;
  if (updated.state === "settled") {
    const href = offerHref(rec.challenge_id, rec.offer_id);
    if (ctx && token === state.view) {
      ctx.repaint();
      state.repaintPay = null;
      closeEvidence(false);
      await reportScreen(token, ctx, updated, updated.preimage === k ? kHash : undefined);
    } else if (location.hash === `#/c/${encodeURIComponent(rec.challenge_id)}` || location.hash === href) go(href);
  }
  return updated.state;
}

// The checks again, at the moment of payment: the same offer is fetched and checked anew
// (expiry against the clock now), and must be the very invoice and proof the user saw.
async function recheck(ctx) {
  if (ctx.variant !== "genuine" || !ctx.passed) return { ok: false, why: "this offer did not pass its checks" };
  try {
    const now = await loadOffer(ctx.challengeId, { offerId: ctx.offer.offer_id, fresh: true });
    if (now.invoice !== ctx.invoice || now.receiptSha256 !== ctx.receiptSha256) return { ok: false, why: "the offer changed since you checked it" };
    if (!now.passed) {
      const failures = now.rows.filter(r => !r.ok).map(r => r.label).join("; ");
      return { ok: false, why: failures ? "a check fails now: " + failures : "a required check was not verified" };
    }
    const why = routeReason(now.route, BigInt(String(now.challenge.price_shannons)));
    if (why) return { ok: false, why };
    return { ok: true };
  } catch (e) {
    // The server took the offer off sale (withdrawn, or a payment to it in flight).
    if (e.status === 410) ctx.offSale = true;
    return { ok: false, why: e.message };
  }
}

async function pay(ctx, token, event) {
  if (!trustedPress(event, ctx.payButton) || !liveOffer(ctx, token) || ctx.paying ||
      ctx.payRefused || ctx.variant !== "genuine" || !ctx.passed || channelClosed() ||
      purchases.get(store, ctx.offer.offer_id) || purchases.blocking(store, ctx.challengeId)) return;
  const price = BigInt(String(ctx.challenge.price_shannons));
  if (routeReason(ctx.route, price) || !readyToPay(price)) {
    ctx.repaint();
    return;
  }

  // This consent applies only to the visible review, current connection and fee cap.
  // Never start or wait for setup here. Any loss of readiness needs a new review.
  const node = state.node;
  const revision = state.channelRevision;
  const feeCap = maxFeeFor(price);
  const stillReady = () => node === state.node && revision === state.channelRevision &&
    feeCap === maxFeeFor(price) && readyToPay(price);
  const refuse = why => {
    ctx.paying = false;
    if (liveOffer(ctx, token)) {
      if (why) ctx.payRefused = why;
      ctx.repaint();
    }
  };

  ctx.paying = true;
  if (timings.payPressed != null) {
    const fields = ["nodeStarted", "offerLoadStarted", "offerChecksDone"];
    if (timings.reportShown == null) {
      fields.push("channelPreparationStarted", "channelClaimed", "channelImported", "scratchStopped", "fundedNodeStarted", "hubConnected", "channelReadiness", "channelReady");
    }
    timings = window.__pdTimings = Object.fromEntries(fields.filter((key) => timings[key] != null).map((key) => [key, timings[key]]));
  }
  ctx.timings = timings;
  mark("payPressed");
  ctx.repaint();

  const again = await recheck(ctx);
  mark("checksRepeated", ctx.timings);
  if (!liveOffer(ctx, token)) return refuse();
  if (!again.ok) return refuse(again.why);
  if (!stillReady()) return refuse("the payment channel changed while you were confirming");

  const channels = await node.hubChannels().catch(() => null);
  mark("buyerBalanceRead", ctx.timings);
  if (!liveOffer(ctx, token)) return refuse();
  if (!stillReady()) return refuse("the payment channel changed while you were confirming");

  const eligible = (Array.isArray(channels) ? channels : []).filter((c) =>
    c?.enabled === true && c.state?.state_name === "ChannelReady" && !c.funding_udt_type_script);
  const available = eligible.reduce((sum, c) => sum + (rpcQuantity(c.local_balance) ?? 0n), 0n);
  if (!eligible.length || available < price + feeCap) return refuse("a ready channel with enough balance could not be confirmed");

  const channel = eligible.length === 1 ? eligible[0] : null;
  const balance = rpcQuantity(channel?.local_balance);
  const buyerChannel = channel && balance != null ? { id: channel.channel_id, balance: balance.toString(), amount: price.toString() } : null;
  // The record is stored before anything is sent; begin() refuses a second one.
  let rec;
  try {
    rec = purchases.begin(store, { offer_id: ctx.offer.offer_id, challenge_id: ctx.challengeId, payment_hash: ctx.fields.paymentHash, invoice: ctx.invoice, route: "browser", snapshot: snapshotOf(ctx), buyer_channel: buyerChannel, feeCap: feeCap.toString() });
  } catch (e) {
    ctx.paying = false;
    ctx.payRefused = e.message;
    ctx.repaint();
    return;
  }
  // Reloading from here must come back to this offer, not a fresh one.
  history.replaceState(null, "", offerHref(ctx.challengeId, ctx.offer.offer_id));
  ctx.repaint();
  let sent;
  const path = node.paymentRoute === "trampoline" && ctx.fields.payee === strip0x(state.cfg.researcherPubkey)
    ? "trampoline" : "full route";
  ctx.timings.paymentRoute = path;
  mark("sendingPayment", ctx.timings);
  try {
    const result = await node.sendPayment(ctx.invoice, feeCap, path);
    if (strip0x(result.payment_hash) !== ctx.fields.paymentHash) throw new Error("the node returned a different payment hash");
    mark("paymentSent", ctx.timings);
    sent = result;
  } catch (e) {
    // Did the node start a payment anyway? Only an explicit not-found means it did not.
    ctx.paymentStage = "checking";
    if (token === state.view) ctx.repaint();
    const p = await probe(ctx.fields.paymentHash);
    if (p.known === "found") {
      mark("paymentSent", ctx.timings);
      sent = p.payment;
    } else if (p.known === "missing") purchases.update(store, rec.offer_id, { state: "failed", error: `the node refused to send it (${e.message})` });
    else purchases.update(store, rec.offer_id, { send_error: e.message }); // stays "intent"; follow() resolves it
  }
  if (sent?.status === "Success") {
    if (await recordSuccess(rec, sent, ctx, token, ctx.timings) === "paid") {
      if (token === state.view) ctx.repaint();
      await follow(rec.offer_id, () => token === state.view && ctx.repaint(), { reconcile: true, ctx, token });
    }
    return;
  }
  if (sent?.status === "Failed") {
    purchases.update(store, rec.offer_id, { state: "failed", error: sent.failed_error ?? "payment failed" });
    if (token === state.view) ctx.repaint();
    return;
  }
  if (sent) purchases.update(store, rec.offer_id, { state: "sent" });
  if (token === state.view) ctx.repaint();
  await follow(rec.offer_id, () => token === state.view && ctx.repaint(), { ctx, token });
}

// Poll one purchase until it settles or fails. Never sends anything. A status error leaves
// it pending; only the node's explicit answer (Success, Failed, not found) moves it.
async function follow(offerId, onChange, { reconcile = false, ctx, token, resumed = false } = {}) {
  if (state.polling.has(offerId)) return;
  state.polling.add(offerId);
  if (purchases.get(store, offerId)?.state === "sent") onChange();
  try {
    // A resumed payment counts from page load, so a slow node start counts toward "slow".
    let t0 = resumed ? 0 : performance.now();
    let resends = purchases.get(store, offerId)?.resends;
    // The node's stuck answer and when this page first saw it while the channel was ready.
    let stuck = null;
    for (;;) {
      const rec = purchases.get(store, offerId);
      if (!rec || !(rec.state === "sent" || rec.state === "intent" || (rec.state === "paid" && reconcile))) break;
      if (rec.resends !== resends) {
        resends = rec.resends;
        t0 = performance.now();
      }
      const p = await probe(rec.payment_hash);
      const seen = seenOf(p);
      let changed = false;
      if (rec.state === "sent" && state.lastProbe.get(offerId)?.seen !== seen.seen) {
        state.lastProbe.set(offerId, seen);
        changed = true;
      }
      if (ctx && p.known === "found" && ctx.timings.paymentSent == null) mark("paymentSent", ctx.timings);
      if (p.payment?.status === "Success") {
        if (await recordSuccess(rec, p.payment, ctx, token, ctx?.timings) === "paid") onChange();
        break;
      } else if (rec.state === "paid") {
        // A failed or missing status lookup cannot undo a previously observed Success.
        onChange();
        break;
      } else if (p.payment?.status === "Failed") {
        purchases.update(store, offerId, { state: "failed", error: p.payment.failed_error ?? "payment failed" });
        onChange();
        break;
      } else if (rec.state === "intent") {
        if (p.known === "found") purchases.update(store, offerId, { state: "sent" });
        else if (p.known === "missing") {
          purchases.update(store, offerId, rec.send_error ? { state: "failed", error: `the node refused to send it (${rec.send_error})` } : { state: "lost" });
        }
        if (p.known !== "unknown") onChange();
        if (p.known === "missing") break;
      } else if (rec.state === "sent") {
        // Only an explicit not-found, never Created, Inflight or a lookup error, and never once
        // a resend started in this page session. A check that a resend overtook is discarded.
        const quiet = () => !state.resending.has(offerId) && !state.resent.has(offerId) && !state.abandoning.has(offerId);
        let check = p.known === "missing" && quiet() ? await resendCheck(rec) : null;
        const now = purchases.get(store, offerId);
        if (!quiet() || now?.state !== "sent" || now.resends !== rec.resends) check = null;
        if (check?.verdict === "expired") {
          state.resend.delete(offerId);
          state.resendVerdict.delete(offerId);
          purchases.update(store, offerId, { state: "failed", error: "Your node has no record of the payment, your node's channel shows no money moved, and the payee reports this invoice as unpaid, but the invoice has expired or is about to, so it cannot be sent again" });
          onChange();
          break;
        }
        const verdict = check?.verdict ?? null;
        const ready = verdict === "ready";
        if (ready !== state.resend.has(offerId)) {
          if (ready) state.resend.add(offerId);
          else state.resend.delete(offerId);
          changed = true;
        }
        if (verdict !== (state.resendVerdict.get(offerId) ?? null)) {
          if (verdict) state.resendVerdict.set(offerId, verdict);
          else state.resendVerdict.delete(offerId);
          changed = true;
        }
        // Stuck: Created or Inflight, or no record while the local channel check failed. Counted
        // from when this page's channel was ready, restarted when the answer changes or the
        // channel drops; only after 120 s are the hub and the payee asked.
        let stuckSeen = quiet() && state.usable && check == null &&
          (p.known === "missing" || p.payment?.status === "Created" || p.payment?.status === "Inflight") ? seen.seen : null;
        // Only the wedge counts: the saved channel offers a TLC balance in this node.
        if (stuckSeen) {
          const channels = await state.node?.hubChannels().catch(() => null);
          const saved = Array.isArray(channels) ? channels.find((c) => c?.channel_id === rec.buyer_channel?.id) : null;
          if (!(rpcQuantity(saved?.offered_tlc_balance) > 0n)) stuckSeen = null;
        }
        if (stuckSeen !== (stuck?.seen ?? null)) {
          stuck = stuckSeen ? { seen: stuckSeen, since: performance.now() } : null;
          if (!state.abandoning.has(offerId)) state.hubIdleRun.delete(offerId);
        }
        const readyAt = timings.channelReady;
        let exit = null;
        if (stuck && readyAt != null && performance.now() - Math.max(stuck.since, readyAt) >= STUCK_EXIT_AFTER_MS) {
          exit = await exitCheck(rec, p);
          const after = purchases.get(store, offerId);
          if (!quiet() || after?.state !== "sent" || after.resends !== rec.resends) exit = null;
        }
        if ((exit?.verdict === "ready") !== state.exit.has(offerId)) {
          if (exit?.verdict === "ready") state.exit.add(offerId);
          else state.exit.delete(offerId);
          changed = true;
        }
        const was = state.exitVerdict.get(offerId);
        if (exit?.verdict !== was?.verdict || exit?.hub !== was?.hub || exit?.payee !== was?.payee) {
          if (exit) state.exitVerdict.set(offerId, exit);
          else state.exitVerdict.delete(offerId);
          changed = true;
        }
      }
      if (changed) onChange();
      const slow = performance.now() - t0 >= SLOW_PAYMENT_AFTER_MS;
      if (slow && !rec.slow) {
        purchases.update(store, offerId, { slow: true });
        onChange();
      }
      await sleep(slow ? SLOW_PAYMENT_POLL_MS : PAYMENT_POLL_MS);
    }
  } finally {
    state.polling.delete(offerId);
    state.payeeStatus.delete(offerId);
    state.resend.delete(offerId);
    state.resendVerdict.delete(offerId);
    state.hubStatus.delete(offerId);
    state.hubIdleRun.delete(offerId);
    state.exit.delete(offerId);
    state.exitVerdict.delete(offerId);
  }
}

// After a reload: pick up every purchase that was in flight. An intent the node answers
// "not found" for is marked lost and is never sent again.
async function resumePurchases() {
  for (const rec of purchases.open(store)) {
    follow(rec.offer_id, () => state.repaintPay?.(), { reconcile: rec.state === "paid", resumed: true });
  }
}

function fiberReceipt(ctx, rec, opened, hashMatched = opened) {
  if (rec.route !== "browser") return null;
  const { channel_id: channel, fee, settle_ms: ms } = rec.fiber ?? {};
  const check = lookupReceiptChannel(rec, false);
  const history = el("div");
  const showHistory = (id) => {
    const onChannel = purchases.all(store).filter((r) => (r.offer_id === rec.offer_id || r.fiber?.channel_id === id) && (r.state === "paid" || r.state === "settled"));
    if (onChannel.length > 1) fill(history,
      el("p", { class: "verdict ok" }, `${onChannel.length} payments observed on the same buyer channel`),
      el("ul", { class: "plain" }, onChannel.map((r) => el("li", {},
        el("a", { href: offerHref(r.challenge_id, r.offer_id) }, r.challenge_id), " ",
        el("span", { class: "mono wrap-value" }, r.payment_hash),
      ))),
    );
  };
  if (channel) showHistory(channel);
  const channelValue = el("span", { "aria-live": "polite" }, channel ?? (check ? "Checking…" : "Unavailable"));
  const next = ["chrono-1705", "molecule-117"].find((id) => id !== ctx.challengeId && !purchases.blocking(store, id));
  const receipt = el("section", { class: "checkpanel fiber-receipt", "aria-label": "Fiber receipt" },
    el("h2", {}, "Fiber receipt"),
    kv([
      ["Bounty", `${shannonsToCkb(ctx.challenge.price_shannons)} test CKB`],
      ["Routing fee", fee == null ? "Unavailable" : `${fee} shannons`],
      ["Payment", "Settled according to this browser's Fiber node"],
      ["Node-reported payment duration", ms == null ? "Unavailable" : `${ms} ms`],
      ["Report", opened ? "Opened in this browser" : "Opening could not be verified"],
      ["Payment hash", rec.payment_hash],
      ["Payment key matches", hashMatched ? "Yes" : "Unverified"],
      ["Buyer channel", channelValue],
    ]),
    history,
    opened ? el("a", { class: "button", href: next ? `#/c/${encodeURIComponent(next)}` : "#/" }, "Review another challenge") : null,
  );
  check?.then((id) => {
    channelValue.textContent = id === undefined ? "Could not save channel details" : id ?? "Unavailable";
    if (id && receipt.isConnected) showHistory(id);
  });
  return receipt;
}

function keepDownloads({ challengeId, challengeBytes, challengeSig, offerId, oldRev, fixDetails, inputBytes }) {
  const msg = el("p", { class: "small muted", role: "status" });
  let rustTest = null;
  try {
    rustTest = regressionTest(challengeId, inputBytes);
  } catch {
    rustTest = null;
  }
  return [
    el(
      "p",
      { class: "buttons" },
      el("button", { type: "button", onclick: () => download(`${challengeId}-regression-${offerId}.bin`, inputBytes) }, "Download the input as a regression test"),
      rustTest
        ? el(
            "button",
            { type: "button", onclick: () => download(rustTest.filename, rustTest.source, "text/x-rust") },
            "Download Rust regression test",
          )
        : null,
      challengeSig
        ? el(
            "button",
            {
              type: "button",
              onclick: async () =>
                downloadKit({
                  challengeFile: challengeBytes,
                  signatureHex: challengeSig,
                  challengeId,
                  oldRev,
                  fixedRev: (await fixDetails)?.fix?.fixed_rev,
                  inputBytes,
                  wasmEntry: state.cfg.wasmEntry,
                  filename: `${challengeId}-replay-kit-${offerId}.zip`,
                  onError: (e) => (msg.textContent = `Could not build replay kit: ${e.message}`),
                }),
            },
            "Download offline replay kit",
          )
        : null,
    ),
    rustTest
      ? el("p", { class: "small muted" }, "Rust regression test: a Cargo test for the upstream crate (fails on the old revision, passes on the fixed one).")
      : null,
    challengeSig ? el("p", { class: "small muted" }, "The offline replay kit contains the plaintext report. It runs in Node and uses Proofdesk's copy of the rule, not the upstream project's own test.") : null,
    msg,
  ];
}

// ---------- the opened report ----------

async function reportScreen(token, ctx, rec, verifiedHash) {
  const target = ctx.timings ?? timings;
  const k = rec.preimage;
  const kHash = verifiedHash ?? (typeof k === "string" && /^[0-9a-f]{64}$/.test(k) ? await sha256Hex(unhex(k)) : null);
  const hashOk = kHash != null && kHash === strip0x(ctx.journal?.H);
  const opened = hashOk && ctx.journal ? openReport(ctx.journalJson, k, ctx.buyer.privkey) : { error: hashOk ? "no verified journal" : "the key does not hash to H" };
  if (!opened.error) mark("reportDecrypted", target);
  const fixDetails = hashOk ? getJson(`/api/offers/${encodeURIComponent(ctx.offer.offer_id)}/settled`, { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ preimage: k }) })
    .catch((e) => ({ fixError: e.message })) : null;
  if (token !== state.view) return;
  const evidenceExtra = [
    ["key k (from the payment)", k],
    ["sha256(k)", kHash],
    ["H in the proof", strip0x(ctx.journal?.H)],
    ["match", hashOk ? "yes" : "NO"],
  ];

  if (opened.error) {
    return show(
      el("h1", {}, "The report did not open"),
      el("p", { class: "verdict fail", role: "status" }, badge("fail", "Opening failed"), " ", rec.route === "browser" ? "Your node reported a successful payment. " : "", opened.error),
      el("button", { type: "button", onclick: () => go(offerHref(ctx.challengeId, rec.offer_id)) }, "Try opening again"),
      el("button", { type: "button", class: "link", onclick: () => openEvidence(ctx, evidenceExtra) }, "Open the evidence"),
      fiberReceipt(ctx, rec, false, hashOk),
    );
  }
  const x = opened.x;
  // Your own challenge: tell the server, with your signature, that you have paid and opened
  // it, so it shows as fulfilled. A payment alone (anyone could pay) does not do that.
  if (isVisitorId(ctx.challengeId) && ctx.buyer.kind === "yours" && !store.getItem(`proofdesk.fulfilled.${ctx.offer.offer_id}`)) {
    const statement = new TextEncoder().encode(`proofdesk/v1/fulfilled\n${ctx.challengeId}\n${ctx.offer.offer_id}\n`);
    const s = signChallenge(statement, ctx.buyer.privkey);
    if (s.signature) {
      fixDetails.then(() => getJson(`/api/challenges/${encodeURIComponent(ctx.challengeId)}/fulfilled`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ offer_id: ctx.offer.offer_id, signature: s.signature }) }))
        .then(() => store.setItem(`proofdesk.fulfilled.${ctx.offer.offer_id}`, "1"))
        .catch(() => {}); // the challenge may have expired on the server; the report is open either way
    }
  }
  const oldRun = replay(ctx.challengeId, x, "old");
  const oldOk = oldRun.verdict === "fails";

  const fixedSlot = el("div", { class: "replay-result" }, el("p", { class: "muted" }, "Not run yet."));
  const applyFix = el("button", {
    type: "button",
    class: "primary",
    onclick: () => {
      const r = replay(ctx.challengeId, x, "fixed");
      const ok = r.verdict === "passes";
      fill(
        fixedSlot,
        el("p", { class: `verdict ${ok ? "ok" : "fail"}`, role: "status" }, badge(ok ? "ok" : "fail", ok ? "Rule holds" : r.error ? "Error" : "Still fails"), " ", ok ? "The rule holds for this input on the fixed revision." : r.error ?? "The fixed revision still breaks the rule."),
        el("pre", { class: "mono wrap" }, r.detail ?? r.error ?? ""),
      );
      applyFix.disabled = true;
      applyFix.textContent = "Fixed revision replayed";
    },
  }, "Replay on the fixed revision");

  const relayMsg = el("p", { class: "small", role: "status" });
  const relayTry = () => {
    const relayKey = hex(crypto.getRandomValues(new Uint8Array(32)));
    const r = openReport(ctx.journalJson, k, relayKey);
    fill(
      relayMsg,
      r.error
        ? [badge("ok", "Refused"), ` The browser tried the payment key with a random private key. ${r.error}`]
        : [badge("fail", "Opened"), " The report opened with the wrong key. Do not trust this build."],
    );
  };

  const text = printable(x);
  const fixSlot = el("div", {}, el("p", { class: "muted small" }, "Loading fix details…"));
  fixDetails.then(({ fix, fixError }) => {
    mark("serverSettlementDone", target);
    const pairs = fix && typeof fix === "object" ? Object.entries(fix).map(([a, b]) => [a, typeof b === "string" ? b : JSON.stringify(b)]) : [];
    fill(fixSlot, pairs.length ? kv(pairs) : el("p", { class: "muted small" }, fixError ? `Fix details unavailable: ${fixError}` : "No fix details published."));
  });
  const openedDoc = el("figure", { class: "sealed opened", "aria-label": "Opened report" },
    el("div", { class: "sealed-body" },
      el("p", { class: "doc-head mono" }, `REPORT · ${ctx.challengeId} · offer ${ctx.offer.offer_id}`),
      el("div", { class: "strip", "aria-hidden": "true" }, el("span", {}, "SEALED · payment delivers the key")),
      el("p", {}, badge("ok", "Opened"), " The payment's key matched the proof and your key opened the sealed input. Its integrity tag checks."),
      el("details", { class: "raw-input" },
        el("summary", {}, `View input bytes (${x.length})`),
        text ? [el("h3", {}, "Input, as text"), el("pre", { class: "mono wrap report-text" }, text)] : null,
        el("h3", {}, `Input bytes (${x.length})`),
        el("pre", { class: "mono" }, hexdump(x)),
      ),
    ),
  );

  show(
    el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges"), " / ", ctx.challenge.title ?? ctx.challengeId),
    el("h1", {}, "Report opened"),
    el("div", { class: "split" },
      el("section", { class: "checkpanel", "aria-label": "Replay" },
        el("h2", {}, "Replay in your browser"),
        el("h3", {}, "Old revision"),
        el("p", { class: `verdict ${oldOk ? "repro" : "fail"}`, role: "status" }, badge(oldOk ? "repro" : "fail", oldOk ? "Failure reproduced" : "Not reproduced"), " ", oldOk ? "The rule breaks on this input, as the proof said." : oldRun.error ?? "The old revision did not break the rule."),
        el("h3", {}, "Fixed revision"),
        applyFix,
        fixedSlot,
        el("details", { class: "raw-input" },
          el("summary", {}, "Revision details"),
          kv([["Old revision", ctx.challenge.old_rev]]),
          el("pre", { class: "mono wrap" }, oldRun.detail ?? oldRun.error ?? ""),
          fixSlot,
        ),
        el("h3", {}, "Keep it"),
        keepDownloads({
          challengeId: ctx.challengeId,
          challengeBytes: ctx.challengeBytes,
          challengeSig: ctx.challengeSig,
          offerId: ctx.offer.offer_id,
          oldRev: ctx.challenge.old_rev,
          fixDetails,
          inputBytes: x,
        }),
        el("h3", {}, "Check the maintainer key"),
        el("button", { type: "button", onclick: relayTry }, "Try to open with a random key"),
        relayMsg,
      ),
      openedDoc,
    ),
    fiberReceipt(ctx, rec, true),
    el("p", {}, el("button", { type: "button", class: "link", onclick: () => openEvidence(ctx, evidenceExtra) }, "Open the evidence")),
  );
  mark("reportShown", target);
}

// ---------- the recorded run (only when the server has one) ----------

async function recordedScreen(token) {
  show(loading("Loading the recorded run…"));
  let r;
  try {
    r = await getJson("/api/recorded-run");
  } catch (e) {
    if (token !== state.view) return;
    return show(el("h1", {}, "No recorded run"), el("p", { class: "notice" }, "No recording is available from this server."),
      el("div", { class: "buttons" }, retryButton(), el("a", { href: "#/" }, "Back to challenges")));
  }
  if (token !== state.view) return;
  const when = new Date(r.recorded_at);
  const banner = el("p", { class: "recording-banner", role: "note" }, `RECORDED RUN, NOT LIVE. This shows a purchase made on ${when.toUTCString()} on CKB testnet. No payment happens now. The browser checks the proof and key before replaying either revision.`);

  const challengeBytes = fromBase64(r.challenge.file_b64);
  const challenge = JSON.parse(new TextDecoder().decode(challengeBytes));
  const challengeSha256 = await sha256Hex(challengeBytes);
  const receipt = fromBase64(r.offer.receipt_b64);
  const k = r.payment.preimage;
  const live = [];
  let opened = null;
  let journal = null;
  let journalJson = null;
  const kHash = await sha256Hex(unhex(k));
  live.push({ id: "k", label: "sha256(k) equals the recorded payment hash", ok: kHash === r.payment.payment_hash, detail: `sha256(k) = ${kHash}` });
  live.push(...checkChallenge(challenge, r.challenge.id));
  live.push(...checkSignature(state.verifierError ? { error: state.verifierError } : verifyChallengeSignature(challengeBytes, r.challenge.signature ?? null, state.maintainer.pubkey), state.maintainer.pubkey, challenge.maintainer_pubkey));
  // The recorded invoice, parsed by this page's own node.
  try {
    const f = invoiceFields(await (await state.nodeStarted).parseInvoice(r.offer.invoice));
    live.push({ id: "rec_invoice", label: "The recorded invoice asks for that payment hash, from the recorded researcher", ok: f.paymentHash === r.payment.payment_hash && f.payee === r.payment.researcher && f.amount === BigInt(r.payment.amount), detail: `hash ${f.paymentHash}, payee ${f.payee}, ${f.amount} shannons` });
  } catch (e) {
    live.push({ id: "rec_invoice", label: "The recorded invoice can be read", ok: false, detail: e.message });
  }
  if (state.verifierError) {
    live.push({ id: "receipt", label: "Proof verifies against the challenge's program", ok: false, detail: `cannot re-check here: ${state.verifierError}` });
  } else {
    const v = verifyReceipt(receipt, challenge.image_id);
    journal = v.journal ?? null;
    journalJson = v.journalJson ?? null;
    live.push(...checkReceipt(journal, v.error, challenge.image_id));
    live.push(...checkJournal(journal, challengeSha256, challenge.maintainer_pubkey, state.maintainer.pubkey));
    if (journal) {
      live.push({ id: "H", label: "The proof's H is the recorded payment hash", ok: strip0x(journal.H) === r.payment.payment_hash, detail: `H = ${strip0x(journal.H)}` });
      live.push({ id: "payee", label: "The proof names the recorded researcher as payee", ok: strip0x(journal.payee) === r.payment.researcher, detail: `payee ${strip0x(journal.payee)}` });
    }
  }
  // Open and replay only when every check above passed; otherwise nothing is shown as
  // re-run, and the recorded results stay labelled as recorded.
  const replays = [];
  if (allPass(live)) {
    opened = openReport(journalJson, k, state.maintainer.privkey);
    live.push({ id: "open", label: "The demo maintainer key and k open the report", ok: !opened.error, detail: opened.error ?? `${opened.x.length} bytes` });
    if (opened.x) {
      const xHash = await sha256Hex(opened.x);
      live.push({ id: "report", label: "The opened report is the one recorded", ok: xHash === r.report_sha256, detail: `sha256 ${xHash}` });
    }
  }
  if (allPass(live) && opened?.x) {
    const oldRun = replay(r.challenge.id, opened.x, "old");
    const fixedRun = replay(r.challenge.id, opened.x, "fixed");
    replays.push({ id: "old", label: `Old revision ${challenge.old_rev}: the rule fails`, ok: oldRun.verdict === "fails", detail: oldRun.detail ?? oldRun.error ?? "" });
    replays.push({ id: "fixed", label: "Fixed revision: the rule holds", ok: fixedRun.verdict === "passes", detail: fixedRun.detail ?? fixedRun.error ?? "" });
  } else {
    opened = null;
  }
  const p = r.payment;
  if (token !== state.view) return;
  show(
    el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges"), " / recorded run"),
    el("h1", {}, "Recorded run"),
    banner,
    el("div", { class: "split" },
      el("section", { class: "checkpanel", "aria-label": "Checked now" },
        el("h2", {}, "Checked now, in your browser"),
        checklist(live),
        replays.length ? [el("h3", {}, "Replay, now"), checklist(replays)] : [el("h3", {}, "Replay, as recorded (not re-run: a check above did not pass)"), kv([["old revision", `${r.replay.old.verdict}: ${r.replay.old.detail ?? ""}`], ["fixed revision", `${r.replay.fixed.verdict}: ${r.replay.fixed.detail ?? ""}`]])],
        opened?.x
          ? keepDownloads({
              challengeId: r.challenge.id,
              challengeBytes,
              challengeSig: r.challenge.signature,
              offerId: r.offer.offer_id,
              oldRev: challenge.old_rev,
              inputBytes: opened.x,
            })
          : null,
      ),
      el("section", { class: "checkpanel recorded", "aria-label": "Recorded payment" },
        el("h2", {}, "The payment, as recorded"),
        el("p", { class: "small muted" }, `Recorded ${r.recorded_at} by ${r.source}.`),
        kv([
          ["challenge", r.challenge.id],
          ["offer", r.offer.offer_id],
          ["amount", `${ckb(p.amount)} (${p.amount} shannons)`],
          ["routing fee", `${p.fee} shannons`],
          ["settled in", `${p.settle_ms} ms`],
          ["payment hash", p.payment_hash],
          ["key k (revealed by the payment)", k],
          ["buyer node (browser)", p.buyer_node],
          ["hub", p.hub],
          ["researcher", p.researcher],
          ["buyer channel", p.buyer_channel_id ?? "—"],
        ]),
      ),
    ),
  );
}

// ---------- routing ----------

// Announce role changes alongside the route content.
function setRole(role, words) {
  const box = document.getElementById("role");
  if (!box) return;
  box.dataset.role = role ?? "none";
  box.querySelector(".role-name").textContent = role === "maintainer" ? "Maintainer" : role === "researcher" ? "Researcher" : "Visitor";
  box.querySelector(".role-words").textContent = words;
}

const loading = (words) => el("p", { class: "loading", role: "status" }, words);
const retryButton = () => el("button", { type: "button", onclick: () => location.reload() }, "Retry");
const v2 = initV2({ state, show, getJson, kv, checklist, badge, ckb, setRole, loading, retryButton });
const menu = document.querySelector(".menu");

function loadError(message) {
  show(el("h1", {}, "Could not load this page"), el("p", { class: "notice", role: "alert" }, message),
    el("div", { class: "buttons" }, retryButton(), el("a", { href: "#/" }, "Back to challenges")));
}

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

async function route() {
  const token = ++state.view;
  state.repaintPay = null;
  closeEvidence(false);
  menu.setAttribute("aria-expanded", "false");
  show(loading("Loading Proofdesk…"));
  const timeout = setTimeout(() => {
    if (token !== state.view || !main().querySelector(".loading, .fee[data-pending]")) return;
    state.view++;
    loadError("Loading took longer than 60 seconds. Check your connection and retry in this browser.");
  }, 60000);
  try {
    const parts = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
    if (parts[0]) {
      if (!(await sessionReady)) throw new Error("Could not load the payment settings.");
      if (token !== state.view) return;
      startBrowserNode();
      state.verifierReady ??= loadVerifier(state.cfg.wasmEntry).catch((e) => {
        state.verifierError = e.message;
      });
      await state.verifierReady;
      if (token !== state.view) return;
    }
    if (parts[0] === "recorded") {
      setRole("maintainer", "You are the maintainer: watching a recorded run");
      return await recordedScreen(token);
    }
    if (parts[0] === "maintainer") return await v2.maintainerScreen(token);
    if (parts[0] === "desk") return parts[1] ? await v2.deskScreen(token, parts[1]) : await v2.deskIndex(token);
    if ((parts[0] === "c" || parts[0] === "o") && parts[1]) {
      setRole("maintainer", "You are the maintainer: checking and buying a report");
      // One purchase per challenge: while one is in flight or settled, every offer link for
      // that challenge leads to it.
      const held = purchases.blocking(store, parts[1]);
      const trick = parts[parts[0] === "c" ? 2 : 3];
      const variant = trick === "altered-invoice" || trick === "altered-proof" ? trick : "genuine";
      if (held && variant === "genuine" && !(parts[0] === "o" && parts[2] === held.offer_id)) {
        return go(`#/o/${encodeURIComponent(parts[1])}/${encodeURIComponent(held.offer_id)}`);
      }
      if (parts[0] === "c") return await purchaseScreen(token, parts[1], { variant });
      if (parts[2]) return await purchaseScreen(token, parts[1], { offerId: parts[2], variant });
    }
    setRole(null, "Pick a side: buy a report as the maintainer, or prove one as the researcher");
    return await challengesScreen(token);
  } catch (e) {
    if (token === state.view) loadError(e.message);
  } finally {
    clearTimeout(timeout);
  }
}

function startBrowserNode() {
  if (state.nodeStarted) return;
  let nodeOk;
  let nodeFail;
  state.nodeStarted = new Promise((ok, fail) => ((nodeOk = ok), (nodeFail = fail)));
  state.nodeStarted.catch(() => {});
  if (!window.crossOriginIsolated) {
    nodeFail(new Error("this page is not cross-origin isolated, so the Fiber node cannot run"));
    setNodeStatus("fail", "This browser cannot run the Fiber node here (no cross-origin isolation).");
  } else if (!navigator.locks) {
    nodeFail(new Error("this browser has no Web Locks"));
    setNodeStatus("fail", "This browser is too old to run the Fiber node safely.");
  } else {
    // One node per browser profile: a second tab would run a second copy of the same state.
    navigator.locks.request("proofdesk-node", { ifAvailable: true }, async (lock) => {
      if (!lock) {
        state.nodeError = "Proofdesk is open in another tab";
        state.repaintPay?.();
        nodeFail(new Error("Proofdesk is open in another tab"));
        setNodeStatus("fail", "Proofdesk is already open in another tab of this browser. Use that tab: one node must never run twice.");
        return;
      }
      try {
        const node = await startNode();
        nodeOk(node);
        if (!state.scratch) {
          await resumePurchases();
          // Once the hub has closed this browser's channel there is nothing to make ready: Pay
          // stays disabled for offers without a purchase here, and a settled report opens without
          // a channel. Only a purchase still in flight on it needs the readiness checks.
          if (!channelClosed() || purchases.open(store).length) {
            prepareChannel(timings).catch(() => {}); // The node watcher retries failed readiness checks.
          }
        }
      } catch (e) {
        state.nodeError = e.message;
        state.repaintPay?.();
        nodeFail(e);
        setNodeStatus("fail", `Your Fiber node could not start: ${e.message}`);
      }
      await new Promise(() => {}); // hold the lock for the life of the tab
    });
  }
}

async function boot() {
  document.getElementById("evidence-close").addEventListener("click", () => closeEvidence());
  document.querySelector(".skip").addEventListener("click", (e) => {
    e.preventDefault();
    main().focus();
  });
  menu.addEventListener("click", () => menu.setAttribute("aria-expanded", String(menu.getAttribute("aria-expanded") !== "true")));
  document.querySelector(".sidenav").addEventListener("click", () => menu.setAttribute("aria-expanded", "false"));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (menu.getAttribute("aria-expanded") === "true") {
      menu.setAttribute("aria-expanded", "false");
      menu.focus();
    } else closeEvidence();
  });
  sessionReady = Promise.all([getJson("/api/config"), getJson("/api/demo-maintainer-key")]).then(
    ([cfg, maintainer]) => {
      state.cfg = cfg;
      state.maintainer = maintainer;
      return true;
    },
    (e) => {
      setNodeStatus("fail", `The Proofdesk server is not answering: ${e.message}`);
      return false;
    },
  );
  window.addEventListener("hashchange", route);
  // Keep the catalogue and offline example lightweight for new visitors. An offer
  // route still starts the node, and existing purchases can resume from home.
  await route();
  if ((await sessionReady) && purchases.open(store).length) startBrowserNode();
}

// Exposed for the tests in test/ui and test/e2e.
window.proofdesk = { state, purchases, pay, resumePurchases, watchNode, openEvidence };
boot();
