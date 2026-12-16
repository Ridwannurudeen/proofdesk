Proofdesk: read-only judge review
================================
Start with index.html. Select Verify the sample. No account, wallet, backend,
browser extension, or payment is needed. The comparison uses the fixed public
inventory fixture and bundled verification key. The old export omits the South
depot's 9 units; the fixed export matches all three checks. Preview numbers
are not verified until the signed sample passes. The optional JSON download
contains the fixed public input, its SHA-256 digest and the computed comparison;
it is not a payment receipt or an independently signed result.

Offline fallback: open proofdesk-offline.html directly in a modern browser.
It is a standalone file and does not request fonts, scripts, or APIs. If
Web Crypto or Ed25519 is unavailable, the page withholds a verified result.

This release bundle is intentionally read-only. It does not show channel setup,
a payment, report delivery, a real inventory ledger, independent authorship, or
confidential handling. Any genuine Fiber recording and its environment should
be supplied and evaluated separately. No prior recording is linked here.

For a release owner with explicit hosting approval, publish only the four files
listed in this bundle, not the application source directory. Verify index.html
in a fresh browser session as well as proofdesk-offline.html without a service.
An independently served backup URL and public accessibility must still be checked
after hosting; a local test does not establish either.

SHA256SUMS.txt fingerprints the three content files. A matching digest checks
integrity, not who authored the files.
