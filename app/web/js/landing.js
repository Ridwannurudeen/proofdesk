// Motion is finishing feedback, not part of evidence verification.
const revealTiming = { missing: 170, corrected: 220, easing: "cubic-bezier(.2, .65, .25, 1)" };

// Redirect existing application bookmarks without booting the app on the landing page.
function forwardLegacyBookmark() {
  if (!location.hash.startsWith("#/")) return false;
  location.replace("/app" + location.search + location.hash);
  return true;
}
if (!forwardLegacyBookmark()) {
  window.addEventListener("hashchange", forwardLegacyBookmark);
  const button = document.getElementById("landing-verify");
  const status = document.getElementById("landing-status");
  const rows = [...document.querySelectorAll(".exhibit-table tbody tr")];
  const resultsPanel = document.getElementById("exhibit-results");
  const resultsSummary = document.getElementById("exhibit-summary");
  const missingRow = resultsPanel.querySelector('[data-evidence-step="missing"]');
  const correctedTotal = resultsPanel.querySelector('[data-evidence-step="corrected"]');
  const depotLoss = missingRow?.querySelector(".exhibit-depot-loss");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reveal = [];
  function stopReveal() {
    for (const animation of reveal) animation.cancel();
    reveal = [];
  }
  function playReveal() {
    if (reducedMotion.matches || typeof missingRow?.animate !== "function" || !correctedTotal) return;
    const { missing, corrected, easing } = revealTiming;
    const frames = [{ opacity: 0 }, { opacity: 1 }];
    reveal = [
      missingRow.animate(frames, { duration: missing, easing }),
      correctedTotal.animate(frames, { delay: missing, duration: corrected, easing, fill: "backwards" }),
    ];
  }
  reducedMotion.addEventListener?.("change", () => { if (reducedMotion.matches) stopReveal(); });
  button.disabled = false;
  button.addEventListener("click", async event => {
    if (!event.isTrusted || button.disabled) return;
    const restoreFocus = event.detail === 0 && document.activeElement === button;
    button.disabled = true;
    status.textContent = "Checking the fixture signature and running the export comparison…";
    delete status.dataset.result;
    stopReveal();
    resultsPanel.hidden = true;
    resultsSummary.textContent = "";
    if (depotLoss) depotLoss.textContent = "";
    for (const row of rows) for (const cell of row.cells) delete cell.dataset.match;
    try {
      const { verifyReleaseFixture, compareReleaseExports } = await import("./release-qa.js");
      if (!await verifyReleaseFixture()) {
        status.textContent = "The fixture signature did not match. Comparison not verified.";
        status.dataset.result = "unverified";
        return;
      }
      const { controls, omitted, originalMatches, revisedMatches, originalMissing } = compareReleaseExports();
      controls.forEach(({ expected, original, revised, unit }, i) => {
        const display = value => String(value) + (i === 2 ? " " + unit : "");
        rows[i].cells[1].textContent = display(expected);
        rows[i].cells[2].textContent = display(original);
        rows[i].cells[3].textContent = display(revised);
        rows[i].cells[2].dataset.match = String(original === expected);
        rows[i].cells[3].dataset.match = String(revised === expected);
      });
      if (depotLoss) depotLoss.textContent = omitted.map(({ depot, units }) => depot + " depot: " + units + " units omitted").join("; ");
      status.textContent = "Sample signature verified against the included public key.";
      resultsSummary.textContent = "Old export misses " + originalMissing + " units and passes " + originalMatches + " of " + controls.length + " checks. Fixed export passes " + revisedMatches + " of " + controls.length + ".";
      resultsPanel.hidden = false;
      status.dataset.result = "verified";
      button.textContent = "Verify again";
    } catch {
      status.textContent = "Signature verification is unavailable in this browser. The comparison remains unverified.";
      status.dataset.result = "unverified";
    } finally {
      button.disabled = false;
      if (restoreFocus && document.activeElement === document.body) button.focus({ preventScroll: true });
    }
    if (status.dataset.result === "verified") playReveal();
  });
}
