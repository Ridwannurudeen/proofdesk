
const status = document.getElementById("review-status");
const result = document.getElementById("result");
const summary = document.getElementById("result-summary");
const verify = document.getElementById("verify");
const checkRows = [...document.querySelectorAll(".checks tbody tr")];

if (globalThis.crypto?.subtle) verify.disabled = false;
else status.textContent = "Signature verification is unavailable in this browser.";

verify.addEventListener("click", async event => {
  if (!event.isTrusted || verify.disabled) return;
  const returnFocus = document.activeElement === verify && event.detail === 0;
  verify.disabled = true;
  result.hidden = true;
  verify.textContent = "Verify the sample";
  status.textContent = "Checking the sample signature.";
  try {
    if (!await verifyReleaseFixture()) {
      status.textContent = "Signature mismatch. No result was verified.";
      return;
    }
    const { controls, omitted, originalMatches, revisedMatches } = compareReleaseExports();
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
    result.hidden = false;
    verify.textContent = "Verify again";
    status.textContent = "Sample signature verified. The export comparison is ready.";
  } catch {
    status.textContent = "Signature verification is unavailable in this browser. No result was verified.";
  } finally {
    verify.disabled = false;
    if (returnFocus && document.activeElement === document.body) verify.focus({preventScroll:true});
  }
});
