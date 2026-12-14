#!/bin/bash
# End-to-end test of the proof core for one challenge (run inside WSL, after the guests are
# built and challenges/<id>.json is written):
#   prover/scripts/test-offer.sh molecule-117 <maintainer key file> [payee pubkey hex]
# 1. a good input cannot be proved;
# 2. the bad input proves to an offer that verifies and opens (old fails, fixed passes);
# 3. altered receipt, wrong image id, wrong challenge hash, wrong payee, wrong key and wrong k
#    are all rejected, by the CLI and by verify-wasm/pkg (if built).
# Work files go to a temporary directory outside the repository and are removed at the end.
set -uo pipefail
ID=${1:?challenge id}
KEY=${2:?maintainer key file}
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
source "$ROOT/prover/scripts/env.sh"
BIN="${PROOFDESK_BIN:-$CARGO_TARGET_DIR/release/proofdesk}"
CH="$ROOT/challenges/$ID.json"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
fails=0
pass() { echo "PASS $*"; }
fail() { echo "FAIL $*"; fails=$((fails + 1)); }
expect_ok() { local name=$1; shift; if out=$("$@" 2>&1); then pass "$name"; else fail "$name: $out"; fi; }
expect_err() { local name=$1; shift; if out=$("$@" 2>&1); then fail "$name: was accepted"; else pass "$name: rejected ($(echo "$out" | tail -1))"; fi; }
# expect_msg NAME PATTERN CMD... : must be rejected, with PATTERN in the error (the right check fired)
expect_msg() {
  local name=$1 pat=$2; shift 2
  if out=$("$@" 2>&1); then fail "$name: was accepted"
  elif echo "$out" | grep -q -- "$pat"; then pass "$name: rejected ($(echo "$out" | tail -1))"
  else fail "$name: rejected for another reason: $(echo "$out" | tail -1)"; fi
}

PAYEE=${3:-$("$BIN" keygen "$WORK/payee.key")}

expect_err "good input cannot be proved" \
  "$BIN" prove --challenge "$CH" --input "$ROOT/prover/inputs/$ID.good.json" --payee "$PAYEE" --out "$WORK/offers" --secret-out "$WORK/secrets"

start=$(date +%s.%N)
if ! "$BIN" prove --challenge "$CH" --input "$ROOT/prover/inputs/$ID.bad.json" --payee "$PAYEE" --out "$WORK/offers" --secret-out "$WORK/secrets"; then
  fail "bad input proves"; exit 1
fi
pass "bad input proves ($(awk "BEGIN{printf \"%.1f\", $(date +%s.%N) - $start}") s)"
OFFER=$(find "$WORK/offers" -mindepth 1 -maxdepth 1 -type d | head -1)
KF="$WORK/secrets/$(basename "$OFFER").k.hex"
[ -f "$KF" ] && pass "k is in the secrets directory" || fail "k file $KF missing"
if find "$WORK/offers" -name '*.k.hex' | grep -q .; then fail "a k file is under the offers directory"; else pass "no k under the offers directory"; fi
expect_err "secrets directory inside the offers directory is refused" \
  "$BIN" prove --challenge "$CH" --input "$ROOT/prover/inputs/$ID.bad.json" --payee "$PAYEE" --out "$WORK/offers" --secret-out "$WORK/offers/keys"
echo "offer $OFFER, receipt $(stat -c %s "$OFFER/receipt.bin") bytes"

expect_ok "genuine offer verifies" "$BIN" verify "$OFFER" --challenge "$CH"
expect_ok "genuine offer opens: old fails, fixed passes" "$BIN" open "$OFFER" "$KF" "$KEY" --challenge "$CH"
expect_ok "k can come from stdin" sh -c "\"$BIN\" open \"$OFFER\" - \"$KEY\" --challenge \"$CH\" < \"$KF\""
expect_err "k as hex on the command line is refused" "$BIN" open "$OFFER" "$(cat "$KF")" "$KEY" --challenge "$CH"

# Altered receipt: flip one byte at several places.
size=$(stat -c %s "$OFFER/receipt.bin")
for at in 100 $((size / 2)) $((size - 40)); do
  cp -r "$OFFER" "$WORK/alt"
  python3 - "$WORK/alt/receipt.bin" "$at" <<'EOF'
import sys
p, at = sys.argv[1], int(sys.argv[2])
b = bytearray(open(p, "rb").read()); b[at] ^= 1; open(p, "wb").write(b)
EOF
  expect_err "altered receipt (byte $at)" "$BIN" verify "$WORK/alt" --challenge "$CH"
  rm -rf "$WORK/alt"
done

# Challenge files the buyer must refuse. Each variant lives in its own folder as <id>.json
# (+ <id>.sig). `resign KEYFILE FILE` signs with that key, so the check under test is reached.
SIGN="$ROOT/challenges/sign.mjs"
resign() { node "$SIGN" "$1" "$2" > /dev/null; }
variant() { # variant NAME PYTHON-EXPR-ON-c : writes $WORK/NAME/$ID.json, unsigned
  mkdir -p "$WORK/$1"
  python3 - "$CH" "$WORK/$1/$ID.json" "$2" "${3:-}" <<'EOF'
import json, sys
c = json.load(open(sys.argv[1])); arg = sys.argv[4]
exec(sys.argv[3])
open(sys.argv[2], "w").write(json.dumps(c, indent=2) + "\n")
EOF
}
MPUB=$(node -e 'const c = require("crypto").createECDH("secp256k1"); c.setPrivateKey(require("fs").readFileSync(process.argv[1], "utf8").trim(), "hex"); console.log(c.getPublicKey("hex", "compressed"))' "$KEY")
[[ $MPUB =~ ^0[23][0-9a-f]{64}$ ]] || fail "could not derive the maintainer public key"
OTHER=$("$BIN" keygen "$WORK/other.key")

expect_ok "genuine offer verifies with the maintainer key pinned" "$BIN" verify "$OFFER" --challenge "$CH" --maintainer-pubkey "$MPUB"

mkdir -p "$WORK/unsigned"; cp "$CH" "$WORK/unsigned/$ID.json"
expect_msg "unsigned challenge" "is not signed" "$BIN" verify "$OFFER" --challenge "$WORK/unsigned/$ID.json"

variant price 'c["price_shannons"] = c["price_shannons"] * 10'
cp "${CH%.json}.sig" "$WORK/price/$ID.sig"
expect_msg "price raised after signing" "signature does not verify" "$BIN" verify "$OFFER" --challenge "$WORK/price/$ID.json"

variant swapped 'c["image_id"] = "00" * 32'
resign "$WORK/other.key" "$WORK/swapped/$ID.json"
expect_msg "image id swapped, signed by another key" "signature does not verify" "$BIN" verify "$OFFER" --challenge "$WORK/swapped/$ID.json"

variant takeover 'c["image_id"] = "00" * 32; c["maintainer_pubkey"] = arg' "$OTHER"
resign "$WORK/other.key" "$WORK/takeover/$ID.json"
expect_msg "challenge re-keyed and re-signed by another key, maintainer key pinned" "not the expected" \
  "$BIN" verify "$OFFER" --challenge "$WORK/takeover/$ID.json" --maintainer-pubkey "$MPUB"
expect_msg "same, opened with the maintainer's own key" "not the expected" \
  "$BIN" open "$OFFER" "$KF" "$KEY" --challenge "$WORK/takeover/$ID.json"

# With valid signatures by the real key, the remaining checks are reached.
variant wrongid 'c["image_id"] = "00" * 32'
resign "$KEY" "$WORK/wrongid/$ID.json"
expect_msg "wrong image id (signed)" "does not verify against the image id" "$BIN" verify "$OFFER" --challenge "$WORK/wrongid/$ID.json"

mkdir -p "$WORK/wronghash"
{ cat "$CH"; printf ' '; } > "$WORK/wronghash/$ID.json"
resign "$KEY" "$WORK/wronghash/$ID.json"
expect_msg "wrong challenge hash (signed)" "journal names challenge file sha256" "$BIN" verify "$OFFER" --challenge "$WORK/wronghash/$ID.json"

variant wrongm 'c["maintainer_pubkey"] = arg' "$OTHER"
resign "$WORK/other.key" "$WORK/wrongm/$ID.json"
expect_msg "challenge with another maintainer key (signed by it)" "journal names challenge file sha256" \
  "$BIN" verify "$OFFER" --challenge "$WORK/wrongm/$ID.json"
# Payee in meta.json changed.
cp -r "$OFFER" "$WORK/payee"
printf '{"challenge_id": "%s", "payee": "%s"}\n' "$ID" "$OTHER" > "$WORK/payee/meta.json"
expect_err "meta.json payee differs from the proof" "$BIN" verify "$WORK/payee" --challenge "$CH"

openssl rand -hex 32 > "$WORK/wrong.k"
expect_msg "open with a wrong maintainer key" "not the expected" "$BIN" open "$OFFER" "$KF" "$WORK/other.key" --challenge "$CH"
expect_msg "open with a wrong k" "wrong k" "$BIN" open "$OFFER" "$WORK/wrong.k" "$KEY" --challenge "$CH"
expect_err "open with the payee's key" "$BIN" open "$OFFER" "$KF" "$WORK/payee.key" --challenge "$CH"

if [ -f "$ROOT/verify-wasm/pkg/proofdesk_verify_wasm_bg.wasm" ]; then
  echo "verify-wasm/pkg:"
  if node "$ROOT/verify-wasm/test/run.mjs" "$OFFER" "$CH" "$KF" "$KEY"; then pass "verify-wasm tests"; else fail "verify-wasm tests"; fi
else
  fail "verify-wasm/pkg is not built"
fi

echo
[ $fails -eq 0 ] && echo "ALL PASSED ($ID)" || echo "$fails FAILED ($ID)"
exit $fails
