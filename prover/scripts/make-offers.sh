#!/bin/bash
# Makes N offers for one challenge (the pool of SPEC "Offer"):
#   prover/scripts/make-offers.sh <challenge id> <n>
# For each offer: a fresh k, a proof, an invoice on the researcher's Fiber node with
# payment_preimage = k and hash_algorithm sha256, and offers/<offer-id>/{receipt.bin,
# invoice.txt, meta.json}. Every k goes to $SECRETS_DIR, never under offers/ or the repository.
#
# Env (all optional):
#   FIBER_RPC    researcher node JSON-RPC (default http://127.0.0.1:8227). Only http to this
#                machine (127.0.0.1, localhost, [::1]) or https, and no user:password in it:
#                new_invoice carries k.
#   PAYEE        payee node pubkey (default: the pubkey of FIBER_RPC's node)
#   INPUT        input file (default prover/inputs/<id>.bad.json)
#   OFFERS_DIR   default <repo>/offers
#   SECRETS_DIR  default ~/proofdesk-secrets/k; must be outside OFFERS_DIR and the repository
#   PROOFDESK_BIN  default $CARGO_TARGET_DIR/release/proofdesk
set -euo pipefail
# Everything this script creates (secrets dir, k files) is owner-only from the start.
umask 077
die() { echo "make-offers: $*" >&2; exit 1; }
ID=${1:?usage: make-offers.sh <challenge id> <n>}
N=${2:?usage: make-offers.sh <challenge id> <n>}
[[ $N =~ ^[1-9][0-9]*$ ]] || die "n must be a positive number"
ROOT="$(cd "$(dirname "$0")/../.." && pwd -P)"
source "$ROOT/prover/scripts/env.sh"
BIN="${PROOFDESK_BIN:-$CARGO_TARGET_DIR/release/proofdesk}"
FIBER_RPC=${FIBER_RPC:-http://127.0.0.1:8227}
OFFERS_DIR=${OFFERS_DIR:-$ROOT/offers}
SECRETS_DIR=${SECRETS_DIR:-$HOME/proofdesk-secrets/k}
INPUT=${INPUT:-$ROOT/prover/inputs/$ID.bad.json}
CH="$ROOT/challenges/$ID.json"
CHECK="$ROOT/prover/scripts/check_invoice.py"
[ -f "$CH" ] || die "no challenge file $CH"

# k travels in new_invoice: only to this machine over http, or over https; never with credentials.
case "$FIBER_RPC" in
  *@*) die "FIBER_RPC must not contain user:password (it shows in ps and logs)" ;;
  http://127.0.0.1|http://127.0.0.1:*|http://127.0.0.1/*|http://localhost|http://localhost:*|http://localhost/*|http://\[::1\]|http://\[::1\]:*|http://\[::1\]/*) ;;
  https://?*) ;;
  *) die "FIBER_RPC must be http://127.0.0.1, http://localhost, http://[::1] or https://: $FIBER_RPC" ;;
esac

# The secrets directory must be outside the offers directory and the repository.
inside() { case "$1/" in "$2"/*) return 0 ;; *) return 1 ;; esac; }
S_ABS=$(realpath -m "$SECRETS_DIR")
O_ABS=$(realpath -m "$OFFERS_DIR")
inside "$S_ABS" "$O_ABS" && die "SECRETS_DIR $S_ABS is inside OFFERS_DIR $O_ABS"
inside "$O_ABS" "$S_ABS" && die "OFFERS_DIR $O_ABS is inside SECRETS_DIR $S_ABS"
inside "$S_ABS" "$ROOT" && die "SECRETS_DIR $S_ABS is inside the repository $ROOT"

rpc() {
  curl -sS --fail --max-time 60 -H 'content-type: application/json' \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$1\",\"params\":$2}" "$FIBER_RPC"
}
# json <python expression on d> : reads JSON on stdin, prints the value, fails on an RPC error
json() {
  python3 -I -c '
import json, sys
d = json.load(sys.stdin)
if isinstance(d, dict) and "error" in d: sys.exit("rpc error: " + json.dumps(d["error"]))
print(eval(sys.argv[1]))' "$1"
}

NODE_PUB=$(rpc node_info '[]' | json 'd["result"]["pubkey"]') || die "researcher node at $FIBER_RPC is not answering"
PAYEE=${PAYEE:-$NODE_PUB}
[ "$PAYEE" = "$NODE_PUB" ] || echo "warning: PAYEE $PAYEE is not the invoicing node $NODE_PUB; buyers will reject these offers" >&2
PRICE=$(json 'd["price_shannons"]' < "$CH")
mkdir -p "$OFFERS_DIR" "$SECRETS_DIR"
chmod 700 "$SECRETS_DIR"

made=0
for i in $(seq 1 "$N"); do
  out=$("$BIN" prove --challenge "$CH" --input "$INPUT" --payee "$PAYEE" \
    --out "$OFFERS_DIR" --secret-out "$SECRETS_DIR" --fiber-rpc "$FIBER_RPC")
  echo "$out"
  offer=$(echo "$out" | sed -n 's/^offer id: *//p')
  [[ $offer =~ ^$ID-[0-9a-f]{16}$ ]] || die "unexpected offer id from prove: $offer"
  dir="$OFFERS_DIR/$offer"
  # A published offer that fails a check is moved aside (hidden), so it is never served.
  reject() { mv "$dir" "$OFFERS_DIR/.rejected-$offer"; die "$1; moved the offer to $OFFERS_DIR/.rejected-$offer"; }
  # H from the verified journal, not from the prover's output.
  checked=$("$BIN" verify "$dir" --challenge "$CH") || reject "proofdesk verify failed"
  h=$(echo "$checked" | sed -n 's/^  H  *\([0-9a-f]\{64\}\)$/\1/p')
  [[ $h =~ ^[0-9a-f]{64}$ ]] || reject "could not read H from proofdesk verify"
  inv=$(tr -d '\n' < "$dir/invoice.txt")
  reply=$(rpc parse_invoice "[{\"invoice\":\"$inv\"}]") || reject "parse_invoice failed"
  echo "$reply" | python3 -I "$CHECK" "$h" "$PRICE" "$PAYEE" "$SECRETS_DIR/$offer.k.hex" || reject "the invoice check failed"
  made=$((made + 1))
  echo "[$made/$N] $dir"
done
echo "made $made offer(s) for $ID in $OFFERS_DIR; k files in $SECRETS_DIR"
