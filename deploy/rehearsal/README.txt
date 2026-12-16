Proofdesk: a one-letter fix

This is an invented report counter, not a sealed offer. No account or payment
is needed. No hidden input, zero-knowledge receipt or Fiber call is involved.

1. Extract the complete ZIP first. Open rehearsal.html in a current browser
   with Ed25519 support. You can disconnect from the internet.
2. Select Check signature, then Compare both versions. The old counter gets
   one label wrong. The revised counter must get all three labels right.
3. Choose Try an altered copy and check again. The revised expectation no
   longer matches the original signature. Restore the signed copy to reset.

Or, with Node.js 22 or newer, run this in the extracted folder:

  node replay.mjs

The ZIP also contains a standalone Rust version. If you have Rust installed,
compile its three tests in the extracted folder:

  rustc --edition 2021 --test report-count.rs -o report-check.exe

On Windows run .\report-check.exe. On Linux and macOS run ./report-check.exe.
The third test checks all 256 unsigned byte counts, beyond the three signed
examples. This is native code, not a proof or a hosted guest program.

The command checks file digests, the included Ed25519 signature, and the
three labels using the same fixed rule as the browser. The sample signature
covers UTF-8 bytes of the compact JSON object in example.json, preserving
field order. The public key and signature are in rehearsal.mjs. No signing
key is included. The key is part of this sample, not the identity of a real
maintainer. The included checksums detect accidental changes; they are not
independent evidence of who created or distributed the files.
