#!/bin/bash
# Tests for make-offers.sh and check_invoice.py (review 3, findings 2 and 3). Run in WSL:
#   prover/scripts/test-make-offers.sh [make-offers.sh] [check_invoice.py] [--no-live]
# Arguments default to the scripts next to this one; pass other copies to test them instead.
# The live part makes one offer in a temporary offers directory (one proof, one unpaid invoice
# on the researcher node at FIBER_RPC) and checks file permissions; --no-live skips it.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd -P)"
ROOT="$(cd "$HERE/../.." && pwd -P)"
MO=${1:-$HERE/make-offers.sh}
CI=${2:-$HERE/check_invoice.py}
LIVE=1; [ "${3:-}" = "--no-live" ] && LIVE=0
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
fails=0
pass() { echo "PASS $*"; }
fail() { echo "FAIL $*"; fails=$((fails + 1)); }
# refused NAME PATTERN CMD... : must fail, with PATTERN in its output
refused() {
  local name=$1 pat=$2; shift 2
  if out=$("$@" 2>&1); then fail "$name: was accepted"
  elif echo "$out" | grep -q -- "$pat"; then pass "$name ($(echo "$out" | tail -1 | cut -c1-120))"
  else fail "$name: failed for another reason: $(echo "$out" | tail -1 | cut -c1-160)"; fi
}

echo "== make-offers.sh guards"
refused "non-loopback http FIBER_RPC" "must be http://127.0.0.1" env FIBER_RPC=http://10.0.0.5:8227 SECRETS_DIR="$WORK/s1" OFFERS_DIR="$WORK/o1" bash "$MO" molecule-117 1
refused "FIBER_RPC with user:password" "must not contain user:password" env FIBER_RPC=http://u:p@127.0.0.1:8227 SECRETS_DIR="$WORK/s1" OFFERS_DIR="$WORK/o1" bash "$MO" molecule-117 1
refused "SECRETS_DIR inside OFFERS_DIR" "is inside OFFERS_DIR" env SECRETS_DIR="$WORK/o2/keys" OFFERS_DIR="$WORK/o2" bash "$MO" molecule-117 1
refused "SECRETS_DIR inside the repository" "inside the repository" env SECRETS_DIR="$ROOT/prover/keys-test" OFFERS_DIR="$WORK/o3" bash "$MO" molecule-117 1
[ -e "$ROOT/prover/keys-test" ] && { fail "a refused SECRETS_DIR was created"; rm -rf "$ROOT/prover/keys-test"; }

echo "== check_invoice.py"
H=$(python3 -c 'import hashlib; print(hashlib.sha256(bytes([7]*32)).hexdigest())')
PAYEE=03964395fd24c564b45a9967b290cdaec3c29c65b79fb16c155d85f7280f6108e6
printf '%s\n' "$(printf '07%.0s' $(seq 32))" > "$WORK/k.hex"
reply() { # reply [extra attr json] [payment hash]
  python3 - "$H" "$PAYEE" "${1:-}" "${2:-0x$H}" <<'EOF'
import json, sys
h, payee, extra, ph = sys.argv[1:5]
attrs = [{"description": "x"}, {"expiry_time": "0x278d00"}, {"hash_algorithm": "sha256"}, {"payee_public_key": payee}]
if extra: attrs.append(json.loads(extra))
print(json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"invoice": {"currency": "Fibt", "amount": "0x5f5e100",
    "data": {"payment_hash": ph, "attrs": attrs}}}}))
EOF
}
# The old checker took its inputs as arguments; adapt so both run on the same cases.
run_ci() { # run_ci K_FILE < reply
  if grep -q 'sys.argv\[4\]), sys.argv\[5\]' "$CI"; then
    local r; r=$(cat); python3 "$CI" "$H" 100000000 "$PAYEE" "$r" "$(python3 -c 'import sys,hashlib; print(hashlib.sha256(bytes.fromhex(open(sys.argv[1]).read().strip())).hexdigest())' "$1" 2>/dev/null)"
  else python3 -I "$CI" "$H" 100000000 "$PAYEE" "$1"; fi
}
if out=$(reply | run_ci "$WORK/k.hex" 2>&1); then pass "a matching invoice passes"; else fail "a matching invoice was refused: $out"; fi
refused "repeated attribute (two descriptions)" "repeated invoice attributes" bash -c "$(declare -f reply run_ci); H=$H PAYEE=$PAYEE CI=$CI; reply '{\"description\": \"y\"}' | run_ci $WORK/k.hex"
refused "repeated payee attribute" "repeated invoice attributes" bash -c "$(declare -f reply run_ci); H=$H PAYEE=$PAYEE CI=$CI; reply '{\"payee_public_key\": \"$PAYEE\"}' | run_ci $WORK/k.hex"
refused "payment hash is not H" "is not H" bash -c "$(declare -f reply run_ci); H=$H PAYEE=$PAYEE CI=$CI; reply '' 0x$(printf '11%.0s' $(seq 32)) | run_ci $WORK/k.hex"
refused "same, with PYTHONOPTIMIZE=1" "is not H" env PYTHONOPTIMIZE=1 bash -c "$(declare -f reply run_ci); H=$H PAYEE=$PAYEE CI=$CI; reply '' 0x$(printf '11%.0s' $(seq 32)) | run_ci $WORK/k.hex"
printf '%szz\n' "$(printf '07%.0s' $(seq 31))" > "$WORK/k-bad.hex"
refused "k file that is not 32 bytes of hex" "32 bytes of hex" bash -c "$(declare -f reply run_ci); H=$H PAYEE=$PAYEE CI=$CI; reply | run_ci $WORK/k-bad.hex"

if [ $LIVE -eq 1 ]; then
  echo "== live: one offer, permissions"
  mkdir -p "$WORK/home"
  if out=$(env SECRETS_DIR="$WORK/home/new/secrets" OFFERS_DIR="$WORK/offers" bash "$MO" molecule-117 1 2>&1); then
    pass "one offer made"
    perm() { stat -c %a "$1"; }
    [ "$(perm "$WORK/home/new")" = 700 ] && pass "created parent dir is 700" || fail "created parent dir is $(perm "$WORK/home/new")"
    [ "$(perm "$WORK/home/new/secrets")" = 700 ] && pass "secrets dir is 700" || fail "secrets dir is $(perm "$WORK/home/new/secrets")"
    kf=$(ls "$WORK/home/new/secrets"/*.k.hex)
    [ "$(perm "$kf")" = 600 ] && pass "k file is 600" || fail "k file is $(perm "$kf")"
    find "$WORK/offers" -name '*.k*' | grep -q . && fail "a k file is under offers" || pass "no k under offers"
  else
    fail "make one offer: $(echo "$out" | tail -2)"
  fi
fi

echo
[ $fails -eq 0 ] && echo "ALL PASSED (make-offers)" || echo "$fails FAILED (make-offers)"
exit $fails
