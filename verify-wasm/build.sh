#!/bin/bash
# Builds verify-wasm/pkg (wasm-bindgen --target web), which app/ loads.
# Needs: rustup target wasm32-unknown-unknown and wasm-bindgen-cli 0.2.130
# (cargo install wasm-bindgen-cli --version 0.2.130 --locked).
set -euo pipefail
cd "$(dirname "$0")"
TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/proofdesk-target}"
want="wasm-bindgen 0.2.130"
have="$(wasm-bindgen --version)"
[ "$have" = "$want" ] || { echo "need $want, found $have" >&2; exit 1; }
CARGO_TARGET_DIR="$TARGET_DIR" cargo build --release --locked --target wasm32-unknown-unknown
rm -rf pkg
wasm-bindgen --target web --out-dir pkg \
  "$TARGET_DIR/wasm32-unknown-unknown/release/proofdesk_verify_wasm.wasm"
# The same package.json wasm-pack writes; app/ finds the entry module through it.
cat > pkg/package.json <<'EOF'
{
  "name": "proofdesk-verify-wasm",
  "version": "0.1.0",
  "type": "module",
  "module": "proofdesk_verify_wasm.js",
  "types": "proofdesk_verify_wasm.d.ts",
  "files": ["proofdesk_verify_wasm_bg.wasm", "proofdesk_verify_wasm.js", "proofdesk_verify_wasm.d.ts"],
  "sideEffects": ["./snippets/*"]
}
EOF
ls -l pkg
