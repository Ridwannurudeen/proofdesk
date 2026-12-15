# Verify two stock offers

From the repository root, run `make verify-samples` with GNU Make and Rust. Cargo may fetch the locked dependencies on the first build. Verifying the receipts requires no Fiber node or payment.

| Sample | Original offer |
| --- | --- |
| `chrono-1705` | `chrono-1705-2062c81eb2f31e23` |
| `molecule-117` | `molecule-117-09ffdf8b40b04a20` |

Each folder contains the original receipt, offer metadata and testnet invoice. The payment keys and plaintext inputs are absent. The invoices are included as records of the offers. The offline check verifies the signed stock challenge, its proof and the payee in `meta.json`. It shows that the rule fails for the sealed input on the old revision. Invoice status and the fixed revision are outside this check.
