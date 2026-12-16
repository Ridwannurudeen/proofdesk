
const status = document.getElementById("review-status");
const result = document.getElementById("result");
const summary = document.getElementById("result-summary");
const verify = document.getElementById("verify");
const download = document.getElementById("download-evidence");
let sampleUrl;

function clearSampleRecord() {
  download.removeAttribute("href");
  if (sampleUrl) URL.revokeObjectURL(sampleUrl);
  sampleUrl = undefined;
}

async function makeSampleRecord(comparison) {
  const fixture = publicReleaseFixture();
  const bytes = new TextEncoder().encode(JSON.stringify(fixture));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const record = {
    kind: "proofdesk.fixed-inventory-sample-check.v1",
    scope: "synthetic public inventory sample only",
    signature: "verified against the bundled sample key",
    fixtureSha256: [...digest].map(n => n.toString(16).padStart(2, "0")).join(""),
    fixture,
    comparison,
    limits: "This browser-generated record is not a payment receipt, independent attestation, or verification of a real release.",
  };
  return URL.createObjectURL(new Blob([JSON.stringify(record, null, 2) + "\n"],{type:"application/json"}));
}
const checkRows = [...document.querySelectorAll(".checks tbody tr")];

if (globalThis.crypto?.subtle) verify.disabled = false;
else status.textContent = "Signature verification is unavailable in this browser.";

verify.addEventListener("click", async event => {
  if (!event.isTrusted || verify.disabled) return;
  const returnFocus = document.activeElement === verify && event.detail === 0;
  verify.disabled = true;
  result.hidden = true;
  clearSampleRecord();
  verify.textContent = "Verify the sample";
  status.textContent = "Checking the sample signature.";
  try {
    if (!await verifyReleaseFixture()) {
      status.textContent = "Signature mismatch. No result was verified.";
      return;
    }
    const comparison = compareReleaseExports();
    const { controls, omitted, originalMatches, revisedMatches } = comparison;
    controls.forEach(({ expected, original, revised }, i) => {
      [expected, original, revised].forEach((value, col) => {
        const cell = checkRows[i].cells[col + 1];
        cell.textContent = String(value);
        cell.toggleAttribute("data-different", col > 0 && value !== expected);
      });
    });
    summary.textContent = omitted.map(({ depot, units }) => depot + " depot: " + units + " units omitted. ").join("")
      + "Old export passes " + originalMatches + " of " + controls.length
      + " checks. Fixed export passes " + revisedMatches + " of " + controls.length + ".";
    sampleUrl = await makeSampleRecord(comparison);
    download.href = sampleUrl;
    result.hidden = false;
    verify.textContent = "Verify again";
    status.textContent = "Sample signature verified. The export comparison is ready.";
  } catch {
    clearSampleRecord();
    status.textContent = "Signature verification is unavailable in this browser. No result was verified.";
  } finally {
    verify.disabled = false;
    if (returnFocus && document.activeElement === document.body) verify.focus({preventScroll:true});
  }
});
