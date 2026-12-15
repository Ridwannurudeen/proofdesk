// Version 2 screens (SPEC "Version 2"): the maintainer's screen (#/maintainer: your key, a new
// challenge, your challenges) and the researcher's desk (#/desk and #/desk/<challenge id>).
// All text from the server or the visitor goes in through textContent (el/fill); the
// visitor's key goes only to the WASM module in this tab.
import { el, fill, download, sha256Hex, strip0x, sleep } from "./util.js";
import { createKey, keyFor, myChallenges, myJobs, myKey, parseKeyFile, rememberChallenge, rememberJob, storeKey, MY_KEY_ITEM } from "./keys.js";
import { encodeInput, hasV2, replay, signChallenge, verifyChallengeSignature } from "./verifier.js";

const PROGRAM_IDS = ["molecule-117", "chrono-1705"];
const FIELD_ORDER = ["id", "title", "repo", "old_rev", "rule", "image_id", "price_shannons", "network", "maintainer_pubkey", "expires_at"];
const VISITOR_ID = /^(molecule-117|chrono-1705)-u[0-9a-f]{16}$/;
const DAY = 86400000;
const JOB_POLL_MS = 2000;

export const programOf = (id) => (VISITOR_ID.exec(id ?? "") ?? [null, id])[1];

// The bytes the maintainer signs and the server stores: fields in the SPEC's order, JSON with
// two-space indent and one trailing newline.
export function challengeBytes(c) {
  const ordered = Object.fromEntries(FIELD_ORDER.map((k) => [k, c[k]]));
  return new TextEncoder().encode(JSON.stringify(ordered, null, 2) + "\n");
}

export function buildChallenge(program, { priceCkb, days, name, pubkey, now = Date.now(), rand = crypto.getRandomValues(new Uint8Array(8)) }) {
  const suffix = [...rand].map((b) => b.toString(16).padStart(2, "0")).join("");
  const title = String(name ?? "").trim();
  return {
    id: `${program.program}-u${suffix}`,
    title: title || program.title,
    repo: program.repo,
    old_rev: program.old_rev,
    rule: program.rule,
    image_id: program.image_id,
    price_shannons: Math.round(Number(priceCkb) * 1e8),
    network: "testnet",
    maintainer_pubkey: pubkey,
    expires_at: new Date(now + Number(days) * DAY).toISOString(),
  };
}

// The researcher's checks on a challenge, in the browser: the signature is by the key the
// challenge names, the program fields are the program's, it is for testnet and still open.
export function deskChecks({ challenge, id, sigCheck, program, nowMs = Date.now() }) {
  const row = (rid, label, ok, detail) => ({ id: rid, label, ok, detail });
  const rows = [];
  rows.push(row("id", "Challenge file is the one you opened", challenge.id === id, `id ${challenge.id}`));
  rows.push(row("signature", "Signed by the maintainer key it names", sigCheck?.ok === true, sigCheck?.error ? `no valid signature: ${sigCheck.error}` : sigCheck?.ok ? `key ${challenge.maintainer_pubkey}` : "the signature does not verify: the file was changed or signed by someone else"));
  const fieldsOk = program != null && ["repo", "old_rev", "rule", "image_id"].every((f) => challenge[f] === program[f]);
  rows.push(row("program", "Rule, revision and program are the published ones", fieldsOk, program ? `program ${program.program}, image ${program.image_id}` : `unknown program ${programOf(id)}`));
  rows.push(row("network", "Challenge is for testnet", challenge.network === "testnet", `network ${challenge.network}`));
  if ("expires_at" in challenge) {
    const exp = Date.parse(challenge.expires_at);
    rows.push(row("expiry", "Challenge is still open", Number.isFinite(exp) && exp > nowMs, `${Number.isFinite(exp) && exp > nowMs ? "open until" : "expired"} ${challenge.expires_at}`));
  }
  return rows;
}

export function jobWords(v) {
  if (!v) return ["fail", "Unknown", "The server no longer knows this job."];
  if (v.status === "queued") return ["pending", "Queued", `Position ${v.position} in the queue, waiting ${Math.round(v.elapsed_ms / 1000)} s.${v.prover_online ? "" : " The prover is offline right now; the job waits until it comes back (up to 2 hours)."}`];
  if (v.status === "proving") return ["pending", "Proving", `The prover is working on it. ${Math.round(v.elapsed_ms / 1000)} s so far.`];
  if (v.status === "ready") return ["ok", "Offer ready", v.offer_paid ? "The sealed offer has been paid." : "The sealed offer is unpaid. The buyer can choose whether to pay."];
  return ["fail", "Failed", v.error ?? "the prover gave no reason"];
}

export function initV2(ui) {
  const { state, show, getJson, kv, checklist, badge, ckb, setRole, loading, retryButton } = ui;

  async function programs() {
    if (!state.programs) state.programs = await getJson("/api/programs");
    return state.programs;
  }

  const v2Missing = () =>
    state.verifierError
      ? `The proof verifier did not load (${state.verifierError}), so this screen cannot make keys, sign or replay.`
      : !hasV2()
        ? "The proof verifier on this server is an older build without the maintainer and researcher functions."
        : null;

  // ---------- maintainer ----------

  function keySection(onChange) {
    const box = el("section", { class: "checkpanel", "aria-labelledby": "key-h" });
    const msg = el("p", { class: "small", role: "status" });
    const fileInput = el("input", { type: "file", accept: ".txt,.key,text/plain", id: "key-file", class: "visually-hidden-file" });
    fileInput.addEventListener("change", async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      if (f.size > 1024) return (msg.textContent = "That file is too big to be a key file.");
      try {
        const k = parseKeyFile(await f.text());
        storeKey(k);
        msg.textContent = "Key loaded from the file. It stays in this browser.";
        paint();
        onChange();
      } catch (e) {
        msg.textContent = `Not loaded: ${e.message}.`;
      }
      fileInput.value = "";
    });
    const paint = () => {
      const k = myKey();
      fill(
        box,
        el("h2", { id: "key-h" }, "Your maintainer key"),
        el("p", { class: "small muted" }, "Your browser stores the private key, signs challenges and decrypts reports locally. The server receives your public key and signature. You can save the private key to a file and load it in another browser."),
        k
          ? [
              kv([["public key", k.pubkey]]),
              el(
                "p",
                { class: "buttons" },
                el("button", { type: "button", onclick: () => download("proofdesk-maintainer-key.txt", k.privkey + "\n", "text/plain") }, "Save key file"),
                " ",
                el("label", { class: "button", for: "key-file" }, "Load another key file"),
                " ",
                el(
                  "button",
                  {
                    type: "button",
                    class: "link",
                    onclick: () => {
                      if (!confirm("Forget this key? Without its file you cannot open reports for challenges signed with it.")) return;
                      localStorage.removeItem(MY_KEY_ITEM);
                      msg.textContent = "Key forgotten in this browser.";
                      paint();
                      onChange();
                    },
                  },
                  "Forget this key",
                ),
              ),
            ]
          : [
              el("p", {}, badge("pending", "No key"), " This browser has no maintainer key yet."),
              el(
                "p",
                { class: "buttons" },
                el(
                  "button",
                  {
                    type: "button",
                    class: "primary",
                    onclick: () => {
                      try {
                        createKey();
                        msg.textContent = "New key made. Save the key file if you want to keep it.";
                      } catch (e) {
                        msg.textContent = `No key made: ${e.message}.`;
                      }
                      paint();
                      onChange();
                    },
                  },
                  "Make my key",
                ),
                " ",
                el("label", { class: "button", for: "key-file" }, "Load a key file"),
              ),
            ],
        fileInput,
        msg,
      );
    };
    paint();
    return box;
  }

  function newChallengeSection(progs, onPublished) {
    const box = el("section", { class: "checkpanel", "aria-labelledby": "new-h" });
    const programSel = el("select", { id: "nc-program" }, progs.map((p) => el("option", { value: p.program }, `${p.program}: ${p.repo}`)));
    const priceSel = el("select", { id: "nc-price" }, [1, 2, 3, 4, 5].map((n) => el("option", { value: String(n), selected: n === 1 }, `${n} CKB`)));
    const daysIn = el("input", { id: "nc-days", type: "number", min: "1", max: "30", step: "1", value: "7", inputmode: "numeric" });
    const nameIn = el("input", { id: "nc-name", type: "text", maxlength: "60", autocomplete: "off", placeholder: "optional, at most 60 characters" });
    const rule = el("p", { class: "rule" });
    const previewHead = el("h3", {}, "The exact file you sign");
    const preview = el("pre", { class: "mono wrap", "aria-label": "The file you will sign" });
    const msg = el("div", { role: "status" });
    const button = el("button", { type: "button", class: "primary" }, "Sign and publish");
    // The draft and its exact bytes are made only when the form changes. The click signs these
    // very bytes, the ones on screen, and after publishing they stay on screen.
    let draft = null;
    let draftBytes = null;
    const current = () => progs.find((p) => p.program === programSel.value);
    const refresh = () => {
      const p = current();
      rule.textContent = p ? p.rule : "";
      const k = myKey();
      const days = Number(daysIn.value);
      const errors = [];
      if (!k) errors.push("make or load your key first");
      if (!Number.isInteger(days) || days < 1 || days > 30) errors.push("expiry is 1 to 30 whole days");
      if (nameIn.value.trim().length > 60) errors.push("the name is at most 60 characters");
      if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(nameIn.value)) errors.push("the name may not contain control characters");
      draft = p && errors.length === 0 ? buildChallenge(p, { priceCkb: Number(priceSel.value), days, name: nameIn.value, pubkey: k.pubkey }) : null;
      draftBytes = draft ? challengeBytes(draft) : null;
      previewHead.textContent = "The exact file you sign";
      preview.textContent = draft ? new TextDecoder().decode(draftBytes) : `Nothing to sign yet: ${errors.join("; ")}.`;
      button.disabled = draft == null;
    };
    for (const i of [programSel, priceSel, daysIn, nameIn]) i.addEventListener("input", refresh);
    button.addEventListener("click", async () => {
      const k = myKey();
      if (!draft || !draftBytes || !k || k.pubkey !== draft.maintainer_pubkey) return refresh();
      button.disabled = true;
      const bytes = draftBytes;
      const signed = draft;
      const s = signChallenge(bytes, k.privkey);
      if (s.error) {
        fill(msg, el("p", { class: "verdict fail" }, badge("fail", "Not signed"), " ", s.error));
        button.disabled = false;
        return;
      }
      fill(msg, el("p", { class: "verdict pending" }, badge("pending", "Publishing"), " Sending the signed file (not your key)…"));
      try {
        let b64 = "";
        for (const b of bytes) b64 += String.fromCharCode(b);
        const r = await getJson("/api/challenges", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challenge_b64: btoa(b64), signature: s.signature }) });
        rememberChallenge({ id: r.id, title: signed.title, price_shannons: signed.price_shannons, expires_at: signed.expires_at, created_at: new Date().toISOString() });
        const link = `${location.origin}/#/c/${encodeURIComponent(r.id)}`;
        // The signed file stays on screen as published; changing the form starts a new draft.
        previewHead.textContent = "Signed and published: this exact file";
        button.disabled = true;
        fill(
          msg,
          el("p", { class: "verdict ok" }, badge("ok", "Published"), " Signed with your key and published, unlisted. Anyone with the link can see the challenge. Decrypting a purchased offer requires your private maintainer key and the payment key."),
          kv([["challenge id", r.id], ["buy page", link]]),
          el("p", { class: "buttons" }, el("a", { class: "button primary", href: `#/desk/${encodeURIComponent(r.id)}` }, "Next: prove it at the researcher's desk"), " ", el("a", { class: "button", href: `#/c/${encodeURIComponent(r.id)}` }, "Its buy page")),
          el("p", { class: "small muted" }, "To write another challenge, change the form: that makes a new draft with a new id."),
        );
        onPublished();
      } catch (e) {
        fill(msg, el("p", { class: "verdict fail" }, badge("fail", "Not published"), " ", e.message));
        button.disabled = false; // the same file may be sent again
      }
    });
    fill(
      box,
      el("h2", { id: "new-h" }, "New challenge"),
      el("div", { class: "form" },
        el("label", { for: "nc-program" }, "Program (the rule and the code revision)"), programSel,
        rule,
        el("label", { for: "nc-price" }, "Bounty"), priceSel,
        el("label", { for: "nc-days" }, "Open for (days, 1 to 30)"), daysIn,
        el("label", { for: "nc-name" }, "Name"), nameIn,
      ),
      previewHead,
      preview,
      el("p", {}, button),
      msg,
    );
    refresh();
    box.refresh = refresh;
    return box;
  }

  async function challengeStatus(id) {
    try {
      const s = await getJson(`/api/challenges/${encodeURIComponent(id)}`);
      if (s.fulfilled) return ["ok", "Fulfilled", "you have paid for a report and opened it"];
      return ["pending", "Open", [s.offers_open ? `${s.offers_open} sealed offer(s) waiting for you` : "no offer yet", s.offers_paid ? ` · ${s.offers_paid} paid by someone, not confirmed by you` : ""].join("")];
    } catch (e) {
      return e.status === 404 ? ["fail", "Gone", "expired or removed"] : ["fail", "Unknown", e.message];
    }
  }

  function myChallengesSection() {
    const box = el("section", { class: "checkpanel", "aria-labelledby": "mine-h" });
    const paint = async () => {
      const list = myChallenges();
      if (list.length === 0) return fill(box, el("h2", { id: "mine-h" }, "Your challenges"), el("p", { class: "muted" }, "None yet. Challenges you publish from this browser appear here (the server does not list them)."));
      const items = await Promise.all(
        list.map(async (c) => {
          const [kind, word, detail] = await challengeStatus(c.id);
          return el(
            "li",
            {},
            el("p", {}, badge(kind, word), " ", el("strong", {}, c.title ?? c.id), " ", el("span", { class: "muted small" }, `${ckb(c.price_shannons)} · until ${String(c.expires_at).slice(0, 10)}`)),
            el("p", { class: "small" }, detail, " · ", el("a", { href: `#/desk/${encodeURIComponent(c.id)}` }, "researcher's desk"), " · ", el("a", { href: `#/c/${encodeURIComponent(c.id)}` }, "buy page")),
            el("p", { class: "mono small muted" }, c.id),
          );
        }),
      );
      fill(box, el("h2", { id: "mine-h" }, "Your challenges"), el("ul", { class: "plain" }, items));
    };
    paint();
    box.refresh = paint;
    return box;
  }

  async function maintainerScreen(token) {
    setRole("maintainer", "You are the maintainer: writing a challenge");
    show(loading("Loading…"));
    const missing = v2Missing();
    let progs = [];
    try {
      progs = await programs();
    } catch (e) {
      if (token !== state.view) return;
      return show(el("h1", {}, "Write a challenge"), el("p", { class: "notice" }, `The server did not list its programs: ${e.message}`), retryButton());
    }
    if (token !== state.view) return;
    if (missing) return show(el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges"), " / maintainer"), el("h1", {}, "Write a challenge"), el("p", { class: "notice" }, missing), retryButton());
    const mine = myChallengesSection();
    let form;
    const keyBox = keySection(() => form?.refresh());
    form = newChallengeSection(progs, () => mine.refresh());
    show(
      el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges"), " / maintainer"),
      el("h1", {}, "Write a challenge"),
      el("p", { class: "lede" }, "Play the maintainer. Make a key, then publish a challenge for one of the demo rules. Send an example from the researcher's desk and come back to check the proof. You can choose to pay for the key."),
      el("div", { class: "split" }, keyBox, form),
      mine,
    );
  }

  // ---------- researcher's desk ----------

  function honestNote(id) {
    return el(
      "details",
      { class: "own-node", open: true },
      el("summary", {}, "What happens to your input in this demo"),
      el("p", {}, "Our server and the demo prover both see the input you submit. The demo prover seals the input and holds the payment key. If the buyer pays, the money goes to the demo researcher's Fiber node. Decrypting the offer as a buyer requires the payment key and the challenge's private maintainer key. The stock challenges share a demo maintainer key."),
      el("p", {}, "Run the prover and a Fiber node yourself to keep the original input on your machine while you make the offer."),
      el(
        "pre",
        { class: "mono wrap" },
        [
          "# in a clone of the repository (Linux or WSL), with the RISC Zero toolchain",
          "source prover/scripts/env.sh && cd prover",
          "PROOFDESK_DOCKER_GUEST=1 cargo build --release -p proofdesk",
          "P=$CARGO_TARGET_DIR/release/proofdesk",
          "# the challenge file and the maintainer's signature next to it, under the challenge's own name",
          `curl -o ${id}.json ${location.origin}/api/challenges/${id}/file`,
          `curl -o ${id}.sig ${location.origin}/api/challenges/${id}/signature`,
          "# prove; k goes to your secret dir, the invoice to your own fnn node",
          `$P prove --challenge ${id}.json --input input.json --payee <your node pubkey> \\`,
          "         --out offers --secret-out ~/proofdesk-secrets --fiber-rpc http://127.0.0.1:8227",
        ].join("\n"),
      ),
    );
  }

  function inputForm(program, example, onChange) {
    const fields = {};
    const box = el("div", { class: "form" });
    if (program === "chrono-1705") {
      fields.format = el("input", { id: "in-format", type: "text", autocomplete: "off", spellcheck: "false", class: "mono", placeholder: "%Y-%m-%dT%H:%M:%S%.3fZ" });
      fields.text = el("input", { id: "in-text", type: "text", autocomplete: "off", spellcheck: "false", class: "mono", placeholder: "2025-06-03T13:48:36.123Z" });
      fill(box, el("label", { for: "in-format" }, "format (built from %Y %m %d %H %M %S %.3f %.6f %.9f and literals)"), fields.format, el("label", { for: "in-text" }, "text to parse"), fields.text);
    } else {
      fields.buffer_hex = el("textarea", { id: "in-hex", rows: "3", autocomplete: "off", spellcheck: "false", class: "mono", placeholder: "10000000 0c000000 …" });
      fill(box, el("label", { for: "in-hex" }, "buffer_hex (the BytesVec buffer, hex, spaces allowed)"), fields.buffer_hex);
    }
    for (const i of Object.values(fields)) i.addEventListener("input", onChange);
    return {
      box,
      value: () => Object.fromEntries(Object.entries(fields).map(([k, i]) => [k, i.value])),
      useExample: () => {
        for (const [k, i] of Object.entries(fields)) i.value = example?.[k] ?? "";
        onChange();
      },
    };
  }

  async function proverLine() {
    try {
      const p = await getJson("/api/prover");
      if (!p.configured) return ["fail", "No prover", "Fresh proofs are paused. You can still try inputs in your browser.", true];
      if (!p.online) return ["fail", "Prover offline", `Fresh proofs are paused. Jobs wait in the queue (${p.waiting} of ${p.max_waiting} places used) until the prover is back.`, true];
      return ["ok", "Prover online", `${p.waiting} job(s) waiting.`];
    } catch (e) {
      return ["fail", "Unknown", `cannot ask the server: ${e.message}`];
    }
  }

  function submissionsSection(token) {
    const box = el("section", { class: "checkpanel", "aria-labelledby": "subs-h" });
    const paint = async () => {
      const list = myJobs();
      const items = await Promise.all(
        list.map(async (j) => {
          let v = null;
          try {
            v = await getJson(`/api/jobs/${j.job_id}`);
          } catch {
            v = null;
          }
          const [kind, word, detail] = jobWords(v);
          return el(
            "li",
            {},
            el("p", {}, badge(kind, word), " ", detail),
            el("p", { class: "small" }, el("span", { class: "mono" }, j.challenge_id), v?.offer_id ? [" · ", el("a", { href: `#/o/${encodeURIComponent(j.challenge_id)}/${encodeURIComponent(v.offer_id)}` }, "the offer")] : null, " · ", el("span", { class: "muted" }, `sent ${String(j.created_at).slice(0, 16).replace("T", " ")}`)),
          );
        }),
      );
      if (token !== state.view) return;
      fill(box, el("h2", { id: "subs-h" }, "Your submissions"), items.length ? el("ul", { class: "plain" }, items) : el("p", { class: "muted" }, "Nothing sent from this browser yet."));
    };
    paint();
    box.refresh = paint;
    return box;
  }

  async function deskIndex(token) {
    setRole("researcher", "You are the researcher: choosing a challenge");
    show(loading("Loading…"));
    const stock = await getJson("/api/challenges");
    if (token !== state.view) return;
    const mine = myChallenges();
    const item = (id, title, sub) => el("li", {}, el("a", { href: `#/desk/${encodeURIComponent(id)}` }, title ?? id), " ", el("span", { class: "muted small" }, sub));
    show(
      el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges"), " / researcher's desk"),
      el("h1", {}, "Researcher's desk"),
      el("p", { class: "lede" }, "Play the researcher. Try an input locally, then send it to our demo prover to make a sealed offer. The buyer can check it and choose whether to pay."),
      el("h2", {}, "Your challenges (from this browser)"),
      mine.length ? el("ul", { class: "plain" }, mine.map((c) => item(c.id, c.title, `${ckb(c.price_shannons)} · ${c.id}`))) : el("p", { class: "muted" }, ["None yet. ", el("a", { href: "#/maintainer" }, "Write one as the maintainer"), " first, or pick a published one."]),
      el("h2", {}, "Published challenges"),
      el("ul", { class: "plain" }, stock.map((c) => item(c.id, c.challenge.title, `${ckb(c.challenge.price_shannons)} · ${c.id}`))),
    );
  }

  async function deskScreen(token, id) {
    setRole("researcher", "You are the researcher: proving a broken rule");
    show(loading("Checking the challenge in your browser…"));
    const missing = v2Missing();
    let challenge;
    let bytes;
    let sig = null;
    let summary;
    let progs;
    try {
      const res = await fetch(`/api/challenges/${encodeURIComponent(id)}/file`);
      if (!res.ok) throw new Error(res.status === 404 ? "this challenge does not exist or has expired" : `HTTP ${res.status}`);
      bytes = new Uint8Array(await res.arrayBuffer());
      challenge = JSON.parse(new TextDecoder().decode(bytes));
      const sr = await fetch(`/api/challenges/${encodeURIComponent(id)}/signature`);
      sig = sr.ok ? (await sr.text()).trim() : null;
      summary = await getJson(`/api/challenges/${encodeURIComponent(id)}`);
      progs = await programs();
    } catch (e) {
      if (token !== state.view) return;
      return show(el("p", { class: "crumbs" }, el("a", { href: "#/desk" }, "Researcher's desk")), el("h1", {}, "No such challenge"), el("p", { class: "notice" }, e.message), retryButton());
    }
    if (token !== state.view) return;
    const program = progs.find((p) => p.program === programOf(id)) ?? null;
    const sigCheck = state.verifierError ? { error: state.verifierError } : verifyChallengeSignature(bytes, sig, challenge.maintainer_pubkey);
    const checks = deskChecks({ challenge, id, sigCheck, program });
    const checksOk = checks.every((r) => r.ok);
    const yours = keyFor(id, state.maintainer, myKey());

    const verdict = el("div", { role: "status", "aria-live": "polite" });
    const sendMsg = el("div", { role: "status", "aria-live": "polite" });
    const prover = el("p", { class: "small", role: "status" });
    const tryBtn = el("button", { type: "button" }, "Try it");
    const proveBtn = el("button", { type: "button", class: "primary", disabled: true }, "Prove and send sealed offer");
    const proveWhy = el("p", { class: "muted small" });
    let broken = null; // the input (as JSON) that broke the rule in the last try
    let sentInput = null; // the input last sent, so the same one is not sent twice by accident
    const form = inputForm(programOf(id), program?.example, () => {
      broken = null;
      fill(verdict);
      paintProve();
    });
    const paintProve = () => {
      let why = null;
      if (!checksOk) why = "A check on the challenge failed, so nothing is sent.";
      else if (summary.fulfilled && /-u[0-9a-f]{16}$/.test(id)) why = "This challenge is fulfilled: its maintainer has already paid for a report.";
      else if (missing) why = missing;
      else if (sentInput != null && sentInput === JSON.stringify(form.value())) why = "Sent: this input is with the prover (see its state below). Change the input and try it again to send another.";
      else if (broken == null || broken !== JSON.stringify(form.value())) why = "Try the input first: it is sent only when it breaks the rule on the old revision.";
      proveBtn.disabled = why != null;
      proveWhy.textContent = why ?? "It breaks the rule. Our server and demo prover will see the input if you send it.";
    };
    tryBtn.addEventListener("click", () => {
      broken = null;
      const input = form.value();
      const enc = missing ? { error: missing } : encodeInput(programOf(id), JSON.stringify(input));
      if (enc.error) {
        fill(verdict, el("p", { class: "verdict fail" }, badge("fail", "Not an input"), " ", enc.error));
        return paintProve();
      }
      const r = replay(id, enc.x, "old");
      if (r.error) fill(verdict, el("p", { class: "verdict fail" }, badge("fail", "Error"), " ", r.error));
      else if (r.verdict === "fails") {
        broken = JSON.stringify(input);
        fill(verdict, el("p", { class: "verdict repro" }, badge("repro", "Rule broken"), ` On the old revision ${challenge.old_rev.slice(0, 12)} the rule fails on this input.`), el("pre", { class: "mono wrap" }, r.detail ?? ""));
      } else fill(verdict, el("p", { class: "verdict ok" }, badge("ok", "Rule holds"), " This input does not break the rule, so there is nothing to prove."), el("pre", { class: "mono wrap" }, r.detail ?? ""));
      paintProve();
    });
    const subs = submissionsSection(token);
    const follow = async (jobId) => {
      for (;;) {
        if (token !== state.view) return;
        let v = null;
        try {
          v = await getJson(`/api/jobs/${jobId}`);
        } catch (e) {
          fill(sendMsg, el("p", { class: "verdict pending" }, badge("pending", "Checking"), ` Cannot reach the server (${e.message}); retrying.`));
          await sleep(JOB_POLL_MS * 2);
          continue;
        }
        const [kind, word, detail] = jobWords(v);
        fill(sendMsg, el("p", { class: `verdict ${kind}` }, badge(kind, word), " ", detail), v.offer_id ? el("p", { class: "buttons" }, el("a", { class: "button primary", href: `#/o/${encodeURIComponent(id)}/${encodeURIComponent(v.offer_id)}` }, yours.held ? "Next: buy it as the maintainer" : "See the offer")) : null);
        if (v.status === "failed") {
          sentInput = null; // a failed job may be sent again
          paintProve();
        }
        if (v.status === "ready" || v.status === "failed") return subs.refresh();
        await sleep(JOB_POLL_MS);
      }
    };
    proveBtn.addEventListener("click", async () => {
      paintProve();
      if (proveBtn.disabled) return;
      proveBtn.disabled = true;
      fill(sendMsg, el("p", { class: "verdict pending" }, badge("pending", "Sending"), " Sending the input to the demo prover…"));
      try {
        const r = await getJson("/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challenge_id: id, input: form.value() }) });
        rememberJob({ job_id: r.job_id, challenge_id: id, created_at: new Date().toISOString() });
        sentInput = JSON.stringify(form.value());
        paintProve();
        subs.refresh();
        follow(r.job_id);
      } catch (e) {
        fill(sendMsg, el("p", { class: "verdict fail" }, badge("fail", "Not sent"), " ", e.message));
        paintProve();
      }
    });
    const paintProver = async () => {
      const [kind, word, detail, paused] = await proverLine();
      if (token !== state.view) return;
      fill(prover, badge(kind, word), " ", detail, paused ? [" ", el("a", { href: "#/" }, "Browse precomputed offers")] : null);
    };
    paintProver();
    const timer = setInterval(() => (token === state.view ? paintProver() : clearInterval(timer)), 10000);

    paintProve();
    const exp = challenge.expires_at ? `until ${challenge.expires_at}` : "no expiry";
    show(
      el("p", { class: "crumbs" }, el("a", { href: "#/" }, "Challenges"), " / ", el("a", { href: "#/desk" }, "researcher's desk"), " / ", challenge.title ?? id),
      el("h1", {}, "Researcher's desk"),
      el("p", { class: "lede" }, challenge.title ?? id),
      el("p", { class: "rule" }, challenge.rule),
      kv([
        ["challenge id", id],
        ["repository", challenge.repo],
        ["Revision", challenge.old_rev],
        ["bounty", ckb(challenge.price_shannons)],
        ["open", exp],
        ["maintainer key", challenge.maintainer_pubkey],
        ["status", summary.fulfilled && /-u[0-9a-f]{16}$/.test(id) ? "fulfilled" : `Sealed reports available · ${summary.offers_open}`],
      ]),
      el("div", { class: "split" },
        el("section", { class: "checkpanel", "aria-label": "Checks on the challenge" }, el("h2", {}, "The challenge, checked in your browser"), checklist(checks)),
        el("section", { class: "checkpanel", "aria-labelledby": "input-h" },
          el("h2", { id: "input-h" }, "Your input"),
          el("p", { class: "buttons" }, el("button", { type: "button", class: "link", disabled: !program?.example, onclick: () => form.useExample() }, "Use the known public example")),
          form.box,
          el("p", { class: "buttons" }, tryBtn),
          verdict,
          el("div", { class: "pay" },
            el("p", { class: "small" }, "Use public examples only. Our server and demo prover see your input. The demo researcher's Fiber node receives the payment."),
            proveBtn, proveWhy, prover, sendMsg, missing ? retryButton() : null,
          ),
        ),
      ),
      honestNote(id),
      subs,
    );
    // pick up a job from this browser that is still running for this challenge
    for (const j of myJobs().filter((x) => x.challenge_id === id)) {
      try {
        const v = await getJson(`/api/jobs/${j.job_id}`);
        if (v.status === "queued" || v.status === "proving") {
          follow(j.job_id);
          break;
        }
      } catch {
        /* gone */
      }
    }
  }

  return { maintainerScreen, deskScreen, deskIndex };
}
