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
  button.disabled = false;
  button.addEventListener("click", async event => {
    if (!event.isTrusted || button.disabled) return;
    const restoreFocus = event.detail === 0 && document.activeElement === button;
    button.disabled = true;
    status.textContent = "Checking the fixture signature and running the export comparison…";
    delete status.dataset.result;
    resultsPanel.hidden = true;
    resultsSummary.textContent = "";
    for (const row of rows) for (const cell of row.cells) delete cell.dataset.match;
    try {
      const { verifyReleaseFixture, compareReleaseExports } = await import("./release-qa.js");
      if (!await verifyReleaseFixture()) {
        status.textContent = "The fixture signature did not match. Comparison not verified.";
        status.dataset.result = "unverified";
        return;
      }
      const { controls, originalMatches, revisedMatches, originalMissing } = compareReleaseExports();
      controls.forEach(({ expected, original, revised, unit }, i) => {
        const display = value => String(value) + (i === 2 ? " " + unit : "");
        rows[i].cells[1].textContent = display(expected);
        rows[i].cells[2].textContent = display(original);
        rows[i].cells[3].textContent = display(revised);
        rows[i].cells[2].dataset.match = String(original === expected);
        rows[i].cells[3].dataset.match = String(revised === expected);
      });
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
  });
}
