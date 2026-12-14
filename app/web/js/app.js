// Proofdesk maintainer page. Runs a Fiber node in the tab, checks an offer before paying,
// pays once, and opens the report with the key the payment reveals.
// Everything from offers, proofs and reports reaches the DOM through textContent only.
import { BuyerNode, hasNodeState, isNotFound } from "./node.js";
import { importState } from "./state-transfer.js";
import * as purchases from "./purchases.js";
import { routeReason } from "./route.js";
import { checkChallenge, checkSignature, checkReceipt, checkJournal, checkInvoice, invoiceFields, allPass } from "./checks.js";
import { loadVerifier, verifyReceipt, verifyChallengeSignature, openReport, replay, signChallenge } from "./verifier.js";
import { el, fill, hex, unhex, sha256Hex, fromBase64, sleep, shannonsToCkb, hexdump, download, strip0x, printable, maxFeeShannons } from "./util.js";
import { keyFor, myKey, myChallenges, isVisitorId } from "./keys.js";
import { initV2 } from "./v2.js";

const store = window.localStorage;
const FAST_POLL_MS = 250;
const FAST_POLL_FOR_MS = 90000;
const SLOW_POLL_MS = 3000;

const state = {
  cfg: null,
  maintainer: null,
  node: null,
  nodeStarted: null, // promise: resolves with the node, rejects if it cannot start
  usable: false,
  spendable: 0n,
  scratch: false, // node runs with throwaway keys because no channel was free
  verifierError: null,
  polling: new Set(),
  view: 0,
};

// ---------- small helpers ----------

async function getJson(url, opts) {
  const res = await fetch(url, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `${url}: HTTP ${res.status}`), { status: res.status });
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

// ---------- node ----------

function scratchKeys() {
  const k = () => crypto.getRandomValues(new Uint8Array(32));
  return { fiber: hex(k()), ckb: hex(k()) };
}

async function startNode() {
  const cfg = state.cfg;
  let keys = null;
  let prefix = "/wasm";
  if (!hasNodeState()) {
    setNodeStatus("pending", "Getting you a pre-opened payment channel…");
    try {
      const { dump } = await getJson("/api/handoff", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      await importState(dump);
    } catch (e) {
      // No channel to hand out: run a node with throwaway keys so offers can still be
      // checked and paid from the visitor's own node. Its state is never kept.
      state.scratch = true;
      state.scratchReason = e.message;
      state.scratchStatus = e.status;
      keys = scratchKeys();
      prefix = `/scratch-${keys.fiber.slice(0, 8)}`;
    }
  }
  setNodeStatus("pending", "Starting your Fiber node in this tab…");
  const node = new BuyerNode(cfg);
  await node.start({ keys, prefix });
  state.node = node;
  return node;
}

async function watchNode(node) {
  if (state.scratch) {
    setNodeStatus("fail", state.scratchStatus === 503 ? "No pre-opened payment channel is free right now. You can still check offers, and pay from your own node." : `No payment channel for you (${state.scratchReason}). You can still check offers, and pay from your own node.`);
    return;
  }
  for (;;) {
    try {
      setNodeStatus("pending", "Connecting to the Proofdesk hub…");
      await node.connectHub();
      setNodeStatus("pending", "Checking your channel and the route to the researcher…");
      const s = await node.waitUsable();
      state.usable = true;
      state.spendable = s.spendable;
      break;
    } catch (e) {
      state.usable = false;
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
    const before = `${state.usable}/${state.spendable}`;
    try {
      if (!(await node.hubConnected())) await node.connectHub(10000);
      const s = await node.status();
      state.usable = s.connected && s.channels > 0;
      state.spendable = s.spendable;
    } catch {
      state.usable = false;
    }
    if (`${state.usable}/${state.spendable}` !== before) refreshNodeStatus();
  }
}

const maxFeeFor = (price) => maxFeeShannons(price, state.cfg?.hubFeePpm ?? 0);

function refreshNodeStatus() {
  if (state.usable) setNodeStatus("ok", `Ready. Your node has a channel to the Proofdesk hub with ${ckb(state.spendable)} to spend (testnet, funded by the operator).`);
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

// Everything the purchase and report screens need about one offer.
//
// A purchase made in this browser keeps the exact challenge file, signature and offer it
// was checked and paid against (purchases snapshot). Those are used again for that offer, so a
// paid report still opens after the challenge expires and the server removes it, and nothing
// the server sends later can change what was paid for.
async function loadOffer(challengeId, { offerId = null, variant = "genuine" } = {}) {
  const snap = offerId && variant === "genuine" ? purchases.snapshot(store, offerId) : null;
  let challengeBytes;
  let challengeSig;
  let offer;
  let decoy = null;
  if (snap) {
    challengeBytes = fromBase64(snap.challenge_b64);
    challengeSig = snap.signature;
    offer = snap.offer;
  } else {
    const res = await fetch(`/api/challenges/${encodeURIComponent(challengeId)}/file`);
    if (!res.ok) throw new Error(res.status === 404 ? "this challenge does not exist, or has expired" : "unknown challenge");
    challengeBytes = new Uint8Array(await res.arrayBuffer());
    const sigRes = await fetch(`/api/challenges/${encodeURIComponent(challengeId)}/signature`);
    challengeSig = sigRes.ok ? (await sigRes.text()).trim() : null;
    if (offerId) offer = await getJson(`/api/offers/${encodeURIComponent(offerId)}`);
    else {
      const exclude = purchases.closedOfferIds(store).join(",");
      const n = await getJson(`/api/offers/next?challenge=${encodeURIComponent(challengeId)}&exclude=${encodeURIComponent(exclude)}`);
      offer = n.offer;
      decoy = n.decoy_invoice;
    }
  }
  const challenge = JSON.parse(new TextDecoder().decode(challengeBytes));
  const challengeSha256 = await sha256Hex(challengeBytes);
  if (offer.meta.challenge_id !== challengeId) throw new Error("offer is for a different challenge");

  let receipt = fromBase64(offer.receipt_b64);
  let invoice = offer.invoice;
  let alteration = null;
  if (variant === "altered-invoice") {
    invoice = decoy ?? (await localAlteredInvoice(challenge.price_shannons));
    alteration = "On the way to you, the relay swapped this offer's invoice for one of its own. The proof is untouched.";
  } else if (variant === "altered-proof") {
    receipt = receipt.slice();
    receipt[receipt.length >> 1] ^= 0x01;
    alteration = "On the way to you, one bit of the proof was flipped. The invoice is untouched.";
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
  // Can the hub carry this price to the researcher right now? (A dry run on the hub; this
  // is not a buyer check, it decides whether paying from this page can work.)
  const route = variant === "genuine" ? await routeHealth(offer.offer_id) : null;
  return {
    challengeId,
    challenge,
    challengeBytes,
    challengeSha256,
    challengeSig,
    buyer,
    offer,
    receipt,
    receiptSha256: await sha256Hex(receipt),
    invoice,
    fields,
    journal,
    journalJson,
    rows,
    route,
    variant,
    alteration,
    passed: allPass(rows),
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
    el("pre", { class: "mono wrap" }, ctx.invoice),
    extra.length ? [el("h3", {}, "Hash match"), kv(extra)] : null,
  );
  const drawer = document.getElementById("evidence");
  drawer.hidden = false;
  document.getElementById("evidence-close").focus();
}

// ---------- screens ----------

async function challengesScreen(token) {
  show(el("p", { class: "muted" }, "Loading challenges…"));
  const list = await getJson("/api/challenges");
  if (token !== state.view) return;
  const cards = list.map((c) =>
    el(
      "li",
      { class: "card" },
      el("h2", {}, el("a", { href: `#/c/${encodeURIComponent(c.id)}` }, c.challenge.title ?? c.id)),
      el("p", { class: "rule" }, c.challenge.rule),
      kv([
        ["repository", c.challenge.repo],
        ["revision under test", c.challenge.old_rev],
        ["bounty", ckb(c.challenge.price_shannons)],
        ["offers waiting", String(c.offers_open)],
      ]),
      el("p", { class: "buttons" }, el("a", { class: "button", href: `#/c/${encodeURIComponent(c.id)}` }, "Review the offer"), " ", el("a", { class: "button", href: `#/desk/${encodeURIComponent(c.id)}` }, "Prove it (researcher)")),
    ),
  );
  const mine = myChallenges();
  show(
    el("h1", {}, "Challenges"),
    el("p", { class: "lede" }, "Each challenge is a rule a maintainer published about their code. A researcher has proved, privately, that some input breaks it. Check the proof here before paying; the payment itself opens the report."),
    el(
      "section",
      { class: "sides", "aria-label": "Play both sides" },
      el("div", { class: "side" }, el("h2", {}, "Maintainer"), el("p", {}, "Write your own challenge, signed with a key made in this browser, then buy the report for it."), el("a", { class: "button primary", href: "#/maintainer" }, "Write a challenge")),
      el("div", { class: "side" }, el("h2", {}, "Researcher"), el("p", {}, "Find an input that breaks a rule, check it in your browser, and send it to be proved and sealed."), el("a", { class: "button primary", href: "#/desk" }, "Open the researcher's desk")),
    ),
    mine.length
      ? [
          el("h2", {}, "Your challenges"),
          el("ul", { class: "plain" }, mine.map((c) => el("li", {}, el("a", { href: `#/c/${encodeURIComponent(c.id)}` }, c.title ?? c.id), " ", el("span", { class: "muted small" }, `${ckb(c.price_shannons)} · `), el("a", { class: "small", href: `#/desk/${encodeURIComponent(c.id)}` }, "desk")))),
        ]
      : null,
    el("h2", {}, "Published challenges"),
    cards.length ? el("ol", { class: "cards" }, cards) : el("p", { class: "notice" }, "No challenges are published on this server yet."),
  );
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
      el("div", { class: "strip", "aria-hidden": "true" }, el("span", {}, "SEALED · opens when the payment settles")),
      el("p", { class: "muted" }, "What you can see is the encrypted input. Nobody, including Proofdesk, can read it without the key the payment reveals and your maintainer key."),
      el("pre", { class: "mono cipher" }, c ? hexdump(c.subarray(0, 96)) + (c.length > 96 ? `\n… ${c.length - 96} more bytes` : "") : "no verified ciphertext"),
    ),
  );
}

async function purchaseScreen(token, challengeId, opts) {
  show(el("p", { class: "muted" }, "Checking the offer in your browser…"));
  let ctx;
  try {
    ctx = await loadOffer(challengeId, opts);
  } catch (e) {
    if (token !== state.view) return;
    return show(
      el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges")),
      el("h1", {}, "No offer to buy yet"),
      el("p", { class: "notice" }, e.message),
      el("p", { class: "buttons" }, el("a", { class: "button primary", href: `#/desk/${encodeURIComponent(challengeId)}` }, "Prove one at the researcher's desk"), " ", el("a", { class: "button", href: "#/" }, "Back to challenges")),
    );
  }
  if (token !== state.view) return;
  const rec = purchases.get(store, ctx.offer.offer_id);
  if (rec?.state === "settled" && ctx.variant === "genuine") return reportScreen(token, ctx, rec);

  const genuine = ctx.variant === "genuine";
  const payBox = el("div", { class: "pay" });
  const paintPay = () => {
    const current = purchases.get(store, ctx.offer.offer_id);
    fill(payBox, payControls(ctx, current, token));
  };
  paintPay();
  ctx.repaint = paintPay;
  state.repaintPay = () => token === state.view && paintPay();

  const tamper = genuine
    ? el(
        "p",
        { class: "tamper" },
        "Test the checks: ",
        el("a", { href: `#/c/${encodeURIComponent(challengeId)}/altered-invoice` }, "try an offer with a swapped invoice"),
        " or ",
        el("a", { href: `#/c/${encodeURIComponent(challengeId)}/altered-proof` }, "one with a tampered proof"),
        ".",
      )
    : el("p", { class: "tamper" }, el("a", { href: `#/c/${encodeURIComponent(challengeId)}` }, "Back to the genuine offer"));

  show(
    el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges"), " / ", ctx.challenge.title ?? challengeId),
    el("h1", {}, genuine ? "Review and pay" : "Altered offer"),
    !ctx.buyer.held || strip0x(ctx.challenge.maintainer_pubkey) !== ctx.buyer.pubkey
      ? el("p", { class: "alteration", role: "note" }, `This challenge is sealed to maintainer key ${strip0x(ctx.challenge.maintainer_pubkey)}. This browser holds ${ctx.buyer.held ? "a different key" : "no key for it"}, so it cannot open the report and the checks below fail. Only the key's holder can open the report. If the key is yours, load its file on the maintainer screen.`)
      : ctx.buyer.kind === "yours"
        ? el("p", { class: "notice small" }, "Your own challenge: the checks run with the maintainer key in this browser, and the report opens with it, here only.")
        : null,
    ctx.alteration ? el("p", { class: "alteration" }, ctx.alteration) : null,
    !genuine ? el("p", { class: `verdict ${ctx.passed ? "ok" : "fail"}`, role: "status" }, ctx.passed ? "The checks did not catch this alteration. Do not pay." : "Rejected. A check failed, so the pay button stays off and no money moves.") : null,
    el("p", { class: "rule" }, ctx.challenge.rule),
    kv([
      ["repository", ctx.challenge.repo],
      ["revision under test", ctx.challenge.old_rev],
      ["bounty", ckb(ctx.challenge.price_shannons)],
    ]),
    el("div", { class: "split" }, sealedDoc(ctx), el("section", { class: "checkpanel", "aria-label": "Checks" }, el("h2", {}, "Checks, all in your browser"), checklist(ctx.rows), genuine ? payBox : null)),
    el("p", {}, el("button", { type: "button", class: "link", onclick: () => openEvidence(ctx) }, "Open the evidence")),
    genuine && ctx.passed ? ownNodeBox(ctx, token) : null,
    tamper,
  );
}

function payControls(ctx, rec, token) {
  if (rec) return progressView(ctx, rec);
  const price = BigInt(String(ctx.challenge.price_shannons));
  let reason = null;
  if (ctx.payRefused) reason = `Not paid, no money moved: ${ctx.payRefused}. Reload the page to check the offer again.`;
  else if (ctx.paying) reason = "Checking the offer again before paying…";
  else if (!ctx.passed) reason = "A check failed. Paying is disabled for this offer.";
  else if (routeReason(ctx.route, price)) reason = routeReason(ctx.route, price);
  else if (state.scratch) reason = "No pre-opened channel is free, so this page cannot pay. Pay from your own node below.";
  else if (!state.usable) reason = "Waiting for your payment channel to be ready…";
  else if (state.spendable < price + maxFeeFor(price)) reason = `Your channel has ${ckb(state.spendable)}, not enough for this bounty plus routing fee.`;
  const button = el("button", { type: "button", class: "primary", disabled: reason != null, onclick: () => pay(ctx, token) }, `Pay ${ckb(price)} & open`);
  const recorded = reason != null && ctx.passed && state.cfg?.recordedRun ? el("p", { class: "small" }, el("a", { href: "#/recorded" }, "See a recorded run instead"), " (a recording of an earlier real purchase, clearly marked; nothing is paid).") : null;
  return [button, el("p", { class: "muted small" }, reason ?? "One payment, routed through the Proofdesk hub to the researcher. It is sent once and never repeated."), recorded];
}

function progressView(ctx, rec) {
  const words = {
    intent: ["pending", "Sending the payment…"],
    sent: ["pending", rec.slow ? "Pending. The payment has not settled yet. It is not lost and will not be sent again; this page keeps checking, and reloading is safe." : "Payment sent. Waiting for it to settle…"],
    settled: ["ok", "Paid. Opening the report…"],
    failed: ["fail", `The payment failed and no money moved: ${rec.error ?? "unknown reason"}. This offer stays closed in this browser; get a fresh offer to try again.`],
    lost: ["fail", "This tab closed before the payment was sent, and your node has no record of it. No money moved. This offer stays closed in this browser; get a fresh offer."],
  }[rec.state];
  const out = [el("p", { class: `verdict ${words[0]}`, role: "status" }, badge(words[0], words[0] === "ok" ? "Paid" : words[0] === "fail" ? "Failed" : "Pending"), " ", words[1])];
  if (rec.state === "failed" || rec.state === "lost") out.push(el("a", { class: "button", href: `#/c/${encodeURIComponent(ctx.challengeId)}` }, "Get a fresh offer"));
  return out;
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
    el("p", {}, "Pay this invoice from any Fiber testnet node. Your node shows the payment preimage when it settles; paste it here to open the report."),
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
    return { known: isNotFound(e) ? "missing" : "unknown", error: e };
  }
}

// The checks again, at the moment of payment: the same offer is fetched and checked anew
// (expiry against the clock now), and must be the very invoice and proof the user saw.
async function recheck(ctx) {
  if (ctx.variant !== "genuine" || !ctx.passed) return { ok: false, why: "this offer did not pass its checks" };
  try {
    const now = await loadOffer(ctx.challengeId, { offerId: ctx.offer.offer_id });
    if (now.invoice !== ctx.invoice || now.receiptSha256 !== ctx.receiptSha256) return { ok: false, why: "the offer changed since you checked it" };
    if (!now.passed) return { ok: false, why: `a check fails now: ${now.rows.filter((r) => !r.ok).map((r) => r.label).join("; ")}` };
    const why = routeReason(now.route, BigInt(String(now.challenge.price_shannons)));
    if (why) return { ok: false, why };
    return { ok: true };
  } catch (e) {
    return { ok: false, why: e.message };
  }
}

async function pay(ctx, token = state.view) {
  if (ctx.paying) return;
  // Pay stays off while the offer is checked again, and nothing is sent if the visitor has
  // moved to another screen in the meantime.
  ctx.paying = true;
  ctx.repaint();
  const again = await recheck(ctx);
  if (token !== state.view) {
    ctx.paying = false;
    return;
  }
  if (!again.ok) {
    ctx.paying = false;
    ctx.payRefused = again.why;
    ctx.repaint();
    return;
  }
  // The record is stored before anything is sent; begin() refuses a second one.
  let rec;
  try {
    rec = purchases.begin(store, { offer_id: ctx.offer.offer_id, challenge_id: ctx.challengeId, payment_hash: ctx.fields.paymentHash, invoice: ctx.invoice, route: "browser", snapshot: snapshotOf(ctx) });
  } catch (e) {
    ctx.payRefused = e.message;
    ctx.repaint();
    return;
  }
  // Reloading from here must come back to this offer, not a fresh one.
  history.replaceState(null, "", `#/o/${encodeURIComponent(ctx.challengeId)}/${encodeURIComponent(ctx.offer.offer_id)}`);
  ctx.repaint();
  const price = BigInt(String(ctx.challenge.price_shannons));
  try {
    const sp = await state.node.sendPayment(ctx.invoice, maxFeeFor(price));
    if (strip0x(sp.payment_hash) !== ctx.fields.paymentHash) throw new Error("the node paid a different hash");
    purchases.update(store, rec.offer_id, { state: "sent" });
  } catch (e) {
    // Did the node start a payment anyway? Only an explicit not-found means it did not.
    const p = await probe(ctx.fields.paymentHash);
    if (p.known === "found") purchases.update(store, rec.offer_id, { state: "sent" });
    else if (p.known === "missing") purchases.update(store, rec.offer_id, { state: "failed", error: `the node refused to send it (${e.message})` });
    else purchases.update(store, rec.offer_id, { send_error: e.message }); // stays "intent"; follow() resolves it
  }
  if (token === state.view) ctx.repaint();
  await follow(rec.offer_id, () => token === state.view && ctx.repaint());
}

// Poll one purchase until it settles or fails. Never sends anything. A status error leaves
// it pending; only the node's explicit answer (Success, Failed, not found) moves it.
// `onChange` runs only when the record changes.
async function follow(offerId, onChange) {
  if (state.polling.has(offerId)) return;
  state.polling.add(offerId);
  try {
    const t0 = Date.now();
    for (;;) {
      const rec = purchases.get(store, offerId);
      if (!rec || (rec.state !== "sent" && rec.state !== "intent")) break;
      const p = await probe(rec.payment_hash);
      if (rec.state === "intent") {
        if (p.known === "found") purchases.update(store, offerId, { state: "sent" });
        else if (p.known === "missing") {
          purchases.update(store, offerId, rec.send_error ? { state: "failed", error: `the node refused to send it (${rec.send_error})` } : { state: "lost" });
        }
        if (p.known !== "unknown") {
          onChange();
          continue;
        }
      } else if (p.payment?.status === "Success" && p.payment.payment_preimage) {
        if ((await sha256Hex(unhex(p.payment.payment_preimage))) !== rec.payment_hash) {
          purchases.update(store, offerId, { state: "failed", error: "the returned key does not hash to H" });
          onChange();
        } else {
          purchases.update(store, offerId, { state: "settled", preimage: p.payment.payment_preimage });
          if (location.hash.startsWith(`#/c/${encodeURIComponent(rec.challenge_id)}`) || location.hash.startsWith(`#/o/${encodeURIComponent(rec.challenge_id)}/`)) {
            go(`#/o/${encodeURIComponent(rec.challenge_id)}/${encodeURIComponent(offerId)}`);
          }
        }
        break;
      } else if (p.payment?.status === "Failed") {
        purchases.update(store, offerId, { state: "failed", error: p.payment.failed_error ?? "payment failed" });
        onChange();
        break;
      }
      if (Date.now() - t0 > FAST_POLL_FOR_MS && !rec.slow) {
        purchases.update(store, offerId, { slow: true });
        onChange();
      }
      await sleep(Date.now() - t0 > FAST_POLL_FOR_MS ? SLOW_POLL_MS : FAST_POLL_MS);
    }
  } finally {
    state.polling.delete(offerId);
  }
}

// After a reload: pick up every purchase that was in flight. An intent the node answers
// "not found" for is marked lost and is never sent again.
async function resumePurchases() {
  for (const rec of purchases.open(store)) follow(rec.offer_id, () => state.repaintPay?.());
}

// ---------- the opened report ----------

async function reportScreen(token, ctx, rec) {
  const k = rec.preimage;
  const hashOk = (await sha256Hex(unhex(k))) === strip0x(ctx.journal?.H);
  const opened = hashOk && ctx.journal ? openReport(ctx.journalJson, k, ctx.buyer.privkey) : { error: hashOk ? "no verified journal" : "the key does not hash to H" };
  let fix = null;
  let fixError = null;
  try {
    fix = (await getJson(`/api/offers/${encodeURIComponent(ctx.offer.offer_id)}/settled`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preimage: k }) })).fix;
  } catch (e) {
    fixError = e.message;
  }
  if (token !== state.view) return;
  const evidenceExtra = [
    ["key k (from the payment)", k],
    ["sha256(k)", await sha256Hex(unhex(k))],
    ["H in the proof", strip0x(ctx.journal?.H)],
    ["match", hashOk ? "yes" : "NO"],
  ];

  if (opened.error) {
    return show(
      el("h1", {}, "The report did not open"),
      el("p", { class: "verdict fail", role: "status" }, badge("fail", "Failed"), " ", opened.error),
      el("button", { type: "button", class: "link", onclick: () => openEvidence(ctx, evidenceExtra) }, "Open the evidence"),
    );
  }
  const x = opened.x;
  // Your own challenge: tell the server, with your signature, that you have paid and opened
  // it, so it shows as fulfilled. A payment alone (anyone could pay) does not do that.
  if (isVisitorId(ctx.challengeId) && ctx.buyer.kind === "yours" && !store.getItem(`proofdesk.fulfilled.${ctx.offer.offer_id}`)) {
    const statement = new TextEncoder().encode(`proofdesk/v1/fulfilled\n${ctx.challengeId}\n${ctx.offer.offer_id}\n`);
    const s = signChallenge(statement, ctx.buyer.privkey);
    if (s.signature) {
      getJson(`/api/challenges/${encodeURIComponent(ctx.challengeId)}/fulfilled`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ offer_id: ctx.offer.offer_id, signature: s.signature }) })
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
        el("p", { class: `verdict ${ok ? "ok" : "fail"}`, role: "status" }, badge(ok ? "ok" : "fail", ok ? "Rule holds" : r.error ? "Error" : "Still fails"), " ", ok ? "The fixed revision accepts this input correctly." : r.error ?? "The fixed revision still breaks the rule."),
        el("pre", { class: "mono wrap" }, r.detail ?? r.error ?? ""),
      );
      applyFix.disabled = true;
      applyFix.textContent = "Fix applied";
    },
  }, "Apply the fix and replay");

  const relayMsg = el("p", { class: "small", role: "status" });
  const relayTry = () => {
    const relayKey = hex(crypto.getRandomValues(new Uint8Array(32)));
    const r = openReport(ctx.journalJson, k, relayKey);
    fill(
      relayMsg,
      r.error
        ? [badge("ok", "Refused"), ` The relay saw k pass through it, but without your key it gets nothing: ${r.error}`]
        : [badge("fail", "Opened"), " The report opened with the wrong key. Do not trust this build."],
    );
  };

  const text = printable(x);
  const fixPairs = fix && typeof fix === "object" ? Object.entries(fix).map(([a, b]) => [a, typeof b === "string" ? b : JSON.stringify(b)]) : [];

  show(
    el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges"), " / ", ctx.challenge.title ?? ctx.challengeId),
    el("h1", {}, "Report opened"),
    el("div", { class: "split" },
      el("figure", { class: "sealed opened", "aria-label": "Opened report" },
        el("div", { class: "sealed-body" },
          el("p", { class: "doc-head mono" }, `REPORT · ${ctx.challengeId} · offer ${ctx.offer.offer_id}`),
          el("div", { class: "strip", "aria-hidden": "true" }, el("span", {}, "SEALED · opens when the payment settles")),
          el("p", {}, badge("ok", "Opened"), " The payment's key matched the proof and your key opened the sealed input. Its integrity tag checks."),
          text ? [el("h3", {}, "Input, as text"), el("pre", { class: "mono wrap report-text" }, text)] : null,
          el("h3", {}, `Input bytes (${x.length})`),
          el("pre", { class: "mono" }, hexdump(x)),
        ),
      ),
      el("section", { class: "checkpanel", "aria-label": "Replay" },
        el("h2", {}, "Replay in your browser"),
        el("h3", {}, `Old revision ${ctx.challenge.old_rev}`),
        el("p", { class: `verdict ${oldOk ? "repro" : "fail"}`, role: "status" }, badge(oldOk ? "repro" : "fail", oldOk ? "Failure reproduced" : "Not reproduced"), " ", oldOk ? "The rule breaks on this input, as the proof said." : oldRun.error ?? "The old revision did not break the rule."),
        el("pre", { class: "mono wrap" }, oldRun.detail ?? oldRun.error ?? ""),
        el("h3", {}, "Fixed revision"),
        fixPairs.length ? kv(fixPairs) : el("p", { class: "muted small" }, fixError ? `Fix details unavailable: ${fixError}` : "No fix details published."),
        applyFix,
        fixedSlot,
        el("h3", {}, "Keep it"),
        el("button", { type: "button", onclick: () => download(`${ctx.challengeId}-regression-${ctx.offer.offer_id}.bin`, x) }, "Download the input as a regression test"),
        el("h3", {}, "Could the relay have opened it?"),
        el("button", { type: "button", onclick: relayTry }, "Try to open with the relay's key"),
        relayMsg,
      ),
    ),
    el("p", {}, el("button", { type: "button", class: "link", onclick: () => openEvidence(ctx, evidenceExtra) }, "Open the evidence")),
  );
}

// ---------- the recorded run (only when the server has one) ----------

async function recordedScreen(token) {
  show(el("p", { class: "muted" }, "Loading the recorded run…"));
  let r;
  try {
    r = await getJson("/api/recorded-run");
  } catch (e) {
    if (token !== state.view) return;
    return show(el("h1", {}, "No recorded run"), el("p", { class: "notice" }, "This server has no recorded run. Everything on it is live."), el("a", { href: "#/" }, "Back to challenges"));
  }
  if (token !== state.view) return;
  const when = new Date(r.recorded_at);
  const banner = el("p", { class: "recording-banner", role: "note" }, `RECORDED RUN, NOT LIVE. This shows a real purchase made on ${when.toUTCString()} on CKB testnet. No payment happens now. The proof, the key and the replays below are checked again in your browser; the payment details are from the recording.`);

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
    live.push({ id: "open", label: "Your key and k open the report", ok: !opened.error, detail: opened.error ?? `${opened.x.length} bytes` });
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
  show(
    el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges"), " / recorded run"),
    el("h1", {}, "Recorded run"),
    banner,
    el("div", { class: "split" },
      el("section", { class: "checkpanel", "aria-label": "Checked now" },
        el("h2", {}, "Checked now, in your browser"),
        checklist(live),
        replays.length ? [el("h3", {}, "Replay, now"), checklist(replays)] : [el("h3", {}, "Replay, as recorded (not re-run: a check above did not pass)"), kv([["old revision", `${r.replay.old.verdict}: ${r.replay.old.detail ?? ""}`], ["fixed revision", `${r.replay.fixed.verdict}: ${r.replay.fixed.detail ?? ""}`]])],
        opened?.x ? el("button", { type: "button", onclick: () => download(`${r.challenge.id}-regression-${r.offer.offer_id}.bin`, opened.x) }, "Download the input as a regression test") : null,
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

// Which side the visitor is playing, in words (and a colour stripe), in the masthead.
function setRole(role, words) {
  const box = document.getElementById("role");
  if (!box) return;
  box.dataset.role = role ?? "none";
  box.querySelector(".role-name").textContent = role === "maintainer" ? "Maintainer" : role === "researcher" ? "Researcher" : "Visitor";
  box.querySelector(".role-words").textContent = words;
}

const v2 = initV2({ state, show, getJson, kv, checklist, badge, ckb, setRole });

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

async function route() {
  const token = ++state.view;
  state.repaintPay = null;
  document.getElementById("evidence").hidden = true;
  try {
    const parts = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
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
      const variant = parts[0] === "c" && (parts[2] === "altered-invoice" || parts[2] === "altered-proof") ? parts[2] : "genuine";
      if (held && variant === "genuine" && !(parts[0] === "o" && parts[2] === held.offer_id)) {
        return go(`#/o/${encodeURIComponent(parts[1])}/${encodeURIComponent(held.offer_id)}`);
      }
      if (parts[0] === "c") return await purchaseScreen(token, parts[1], { variant });
      if (parts[2]) return await purchaseScreen(token, parts[1], { offerId: parts[2] });
    }
    setRole(null, "Pick a side: buy a report as the maintainer, or prove one as the researcher");
    return await challengesScreen(token);
  } catch (e) {
    if (token === state.view) show(el("h1", {}, "Something went wrong"), el("p", { class: "notice" }, e.message), el("a", { href: "#/" }, "Back to challenges"));
  }
}

async function boot() {
  document.getElementById("evidence-close").addEventListener("click", () => (document.getElementById("evidence").hidden = true));
  document.addEventListener("keydown", (e) => e.key === "Escape" && (document.getElementById("evidence").hidden = true));
  try {
    state.cfg = await getJson("/api/config");
    state.maintainer = await getJson("/api/demo-maintainer-key");
  } catch (e) {
    setNodeStatus("fail", `The Proofdesk server is not answering: ${e.message}`);
    return;
  }
  try {
    await loadVerifier(state.cfg.wasmEntry);
  } catch (e) {
    state.verifierError = e.message;
  }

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
        nodeFail(new Error("Proofdesk is open in another tab"));
        setNodeStatus("fail", "Proofdesk is already open in another tab of this browser. Use that tab: one node must never run twice.");
        return;
      }
      try {
        const node = await startNode();
        nodeOk(node);
        await resumePurchases(node);
        watchNode(node);
      } catch (e) {
        nodeFail(e);
        setNodeStatus("fail", `Your Fiber node could not start: ${e.message}`);
      }
      await new Promise(() => {}); // hold the lock for the life of the tab
    });
  }
  window.addEventListener("hashchange", route);
  route();
}

// Exposed for the tests in test/ui and test/e2e.
window.proofdesk = { state, purchases, pay, resumePurchases, watchNode, openEvidence };
boot();
