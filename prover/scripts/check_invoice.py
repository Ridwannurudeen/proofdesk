"""Checks a Fiber parse_invoice reply against an offer (used by make-offers.sh).

usage: python3 -I check_invoice.py <H hex> <price shannons> <payee pubkey hex> <k file> < reply.json

H must come from the verified journal (proofdesk verify), not from the prover's output.
Every check exits non-zero with a reason; nothing relies on `assert`, so -O cannot skip one.
"""
import json
import re
import sys

HEX32 = re.compile(r"[0-9a-f]{64}")


def fail(msg):
    sys.exit("invoice check failed: " + msg)


def main():
    if len(sys.argv) != 5:
        fail("usage: check_invoice.py <H> <price> <payee> <k file> < reply.json")
    h, price, payee, k_file = sys.argv[1].lower(), sys.argv[2], sys.argv[3].lower(), sys.argv[4]
    if not HEX32.fullmatch(h):
        fail("H must be 32 bytes of hex")
    if not price.isdigit():
        fail("price must be a number of shannons")
    with open(k_file, encoding="ascii") as f:
        k_text = f.read().strip()
    if not HEX32.fullmatch(k_text.lower()):
        fail("the k file must hold exactly 32 bytes of hex")
    import hashlib

    if hashlib.sha256(bytes.fromhex(k_text)).hexdigest() != h:
        fail("sha256(k) is not the journal's H")

    try:
        reply = json.load(sys.stdin)
    except ValueError as e:
        fail(f"the reply is not JSON ({e})")
    if not isinstance(reply, dict) or "error" in reply or "result" not in reply:
        fail("parse_invoice returned an error: " + json.dumps(reply.get("error") if isinstance(reply, dict) else reply))
    inv = reply["result"].get("invoice") or {}
    data = inv.get("data") or {}
    attrs = data.get("attrs")
    if not isinstance(attrs, list) or not all(isinstance(a, dict) and len(a) == 1 for a in attrs):
        fail("invoice attributes are malformed")
    keys = [next(iter(a)) for a in attrs]
    repeated = sorted({k for k in keys if keys.count(k) > 1})
    if repeated:
        fail("repeated invoice attributes: " + ", ".join(repeated))
    attr = {next(iter(a)): next(iter(a.values())) for a in attrs}

    if str(data.get("payment_hash", "")).lower() != "0x" + h:
        fail(f"invoice payment hash {data.get('payment_hash')} is not H {h}")
    try:
        amount = int(str(inv.get("amount")), 16)
    except ValueError:
        fail(f"invoice amount {inv.get('amount')!r} is not hex")
    if amount != int(price):
        fail(f"invoice amount {amount} is not the price {price}")
    if inv.get("currency") != "Fibt":
        fail(f"invoice currency {inv.get('currency')!r} is not Fibt (testnet)")
    if attr.get("hash_algorithm") != "sha256":
        fail(f"invoice hash algorithm {attr.get('hash_algorithm')!r} is not sha256")
    if str(attr.get("payee_public_key", "")).lower() != payee:
        fail(f"invoice payee {attr.get('payee_public_key')!r} is not {payee}")
    if "expiry_time" not in attr:
        fail("invoice has no explicit expiry")
    if "udt_script" in attr:
        fail("invoice asks for a UDT token")
    print(f"invoice ok: hash = H = sha256(k), amount {price}, sha256, payee {payee}, no repeated attributes")


main()
