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
  button.disabled = false;
  button.addEventListener("click", async event => {
    if (!event.isTrusted || button.disabled) return;
    const restoreFocus = event.detail === 0 && document.activeElement === button;
    button.disabled = true;
    status.textContent = "Checking the sample signature…";
    delete status.dataset.result;
    for (const row of rows) for (const cell of row.cells) delete cell.dataset.match;
    try {
      const { checkExample, signedExample, compareCounts } = await import("./rehearsal.js");
      if (!await checkExample(signedExample)) {
        status.textContent = "The sample signature did not match. Comparison not verified.";
        status.dataset.result = "unverified";
        return;
      }
      const result = compareCounts();
      let before = 0;
      let after = 0;
      result.forEach(({ expected, before: original, after: revised }, i) => {
        rows[i].cells[0].textContent = expected;
        rows[i].cells[1].textContent = original;
        rows[i].cells[2].textContent = revised;
        rows[i].cells[1].dataset.match = String(original === expected);
        rows[i].cells[2].dataset.match = String(revised === expected);
        before += Number(original === expected);
        after += Number(revised === expected);
      });
      status.textContent = "Sample signature verified. Original " + before + "/" + result.length + ", revised " + after + "/" + result.length + ".";
      status.dataset.result = "verified";
      button.textContent = "Check sample again";
    } catch {
      status.textContent = "Signature verification is unavailable in this browser. The comparison remains unverified.";
      status.dataset.result = "unverified";
    } finally {
      button.disabled = false;
      if (restoreFocus && document.activeElement === document.body) button.focus({ preventScroll: true });
    }
  });
}
