// Public, fixed language example. No imported application state, service, or signer.
export const signedExample = Object.freeze({
  rule: "Use the singular only for one report.",
  cases: Object.freeze([
    Object.freeze({ count: 0, expected: "0 reports" }),
    Object.freeze({ count: 1, expected: "1 report" }),
    Object.freeze({ count: 2, expected: "2 reports" }),
  ]),
});

const publicKey = { kty: "OKP", crv: "Ed25519", x: "3yLzCWECQLzLHMY7_ptFvSS1bPpkS4T1lYZueiNl3xA" };
const signature = "r/62YdFJ55zKAsa2FjAeEmFA2/0MWMTPBnSFmzMmm5+BG3/Y5soPpx2oubsX8ChYw2LenZCiSbD0EXyM3QLqCg==";

export async function checkExample(example) {
  const key = await crypto.subtle.importKey("jwk", publicKey, "Ed25519", false, ["verify"]);
  const bytes = new TextEncoder().encode(JSON.stringify(example));
  return crypto.subtle.verify("Ed25519", key, Uint8Array.from(atob(signature), c => c.charCodeAt(0)), bytes);
}

export function compareCounts() {
  return signedExample.cases.map(({ count, expected }) => {
    const before = count + " reports";
    const after = count + (count === 1 ? " report" : " reports");
    return { count, before, after, expected };
  });
}

function mount() {
  const byId = id => document.getElementById(id);
  const primary = byId("action");
  const alternate = byId("copy");
  const status = byId("status");
  const results = byId("results");
  const changed = structuredClone(signedExample);
  changed.cases[1].expected = "1 reports";
  let sample = signedExample;
  let stage;

  function message(text, state = "") {
    status.dataset.state = state;
    status.textContent = text;
  }

  function reset() {
    stage = "check";
    primary.disabled = false;
    primary.textContent = "Check signature";
    alternate.disabled = false;
    alternate.textContent = sample === signedExample ? "Try an altered copy" : "Restore signed copy";
    byId("version").textContent = sample === signedExample ? "Original sample" : "Altered copy";
    byId("expected").textContent = sample.cases[1].expected;
    byId("coverage").textContent = sample === signedExample
      ? "The signature covers this wording and both plural examples."
      : "This copy adds an extra s. The signature is still the original one.";
    byId("preview").hidden = false;
    results.hidden = true;
    byId("rows").replaceChildren();
    byId("summary").textContent = "";
    message(sample === signedExample
      ? "Check the sample before comparing both versions."
      : "One letter changed. Check whether the original signature still matches.");
  }

  alternate.addEventListener("click", () => {
    sample = sample === signedExample ? changed : signedExample;
    reset();
  });

  function compare() {
    const rows = compareCounts();
    const before = rows.filter(r => r.before === r.expected).length;
    const after = rows.filter(r => r.after === r.expected).length;
    for (const row of rows) {
      const tr = document.createElement("tr");
      const heading = document.createElement("th");
      heading.scope = "row";
      heading.textContent = row.expected;
      tr.append(heading);
      for (const actual of [row.before, row.after]) {
        const td = document.createElement("td");
        const match = actual === row.expected;
        td.dataset.match = String(match);
        td.append(actual);
        const label = document.createElement("small");
        label.textContent = match ? "Pass" : "Fail";
        td.append(label);
        tr.append(td);
      }
      byId("rows").append(tr);
    }
    const ok = before === 2 && after === 3 && rows[1].before !== rows[1].expected;
    byId("summary").textContent = "Original: " + before + "/3 correct. Revised: " + after + "/3 correct.";
    byId("preview").hidden = true;
    results.hidden = false;
    message(ok ? "Only the one-report label changed. Both plural counts still pass."
      : "Unexpected comparison. Check each label in the table.", ok ? "ok" : "bad");
    stage = "done";
    primary.textContent = "Start over";
    results.focus({ preventScroll: true });
    if (results.getBoundingClientRect().bottom > window.innerHeight) {
      results.scrollIntoView({ block: "nearest" });
    }
  }

  primary.addEventListener("click", async () => {
    if (stage === "done") return reset();
    if (stage === "compare") return compare();
    if (stage !== "check") return;
    stage = "busy";
    primary.disabled = true;
    alternate.disabled = true;
    message("Checking the sample signature.");
    try {
      if (!await checkExample(sample)) {
        stage = "rejected";
        message("Signature mismatch. Comparison blocked. Restore the signed copy.", "bad");
        primary.textContent = "Comparison blocked";
        return;
      }
      stage = "compare";
      message("Signature matches this sample key. Now check all three counts.", "ok");
      primary.textContent = "Compare both versions";
      primary.disabled = false;
    } catch {
      stage = "unsupported";
      message("Signature check unavailable. Try a current browser or run the offline tests with Node 22 or newer.", "bad");
      primary.textContent = "Check unavailable";
    } finally {
      alternate.disabled = false;
      if (stage === "rejected" || stage === "unsupported") alternate.focus({ preventScroll: true });
      else primary.focus({ preventScroll: true });
    }
  });

  byId("rule").textContent = signedExample.rule;
  reset();
}

if (typeof document !== "undefined" && document.getElementById("action") && document.getElementById("results")) mount();
