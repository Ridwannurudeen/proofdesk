# Proofdesk. `make verify` checks published offers' proofs locally. It needs only a Rust
# toolchain: the verify-only CLI has no prover and no risc0 toolchain.
#
#   make verify                       every offer under offers/
#   make verify OFFER=offers/<id>     one offer folder (receipt.bin, meta.json)
#   make verify MAINTAINER_PUBKEY=02..  also require the challenge to be signed by your key
#   make verify-samples               verify the two bundled stock offers offline
#
# The challenge file is challenges/<challenge_id>.json of this repository, and its signature
# challenges/<challenge_id>.sig is always checked (against MAINTAINER_PUBKEY when given,
# otherwise against the key the file names).

CARGO_TARGET_DIR ?= $(HOME)/proofdesk-target
export CARGO_TARGET_DIR
VERIFY_BIN := $(CARGO_TARGET_DIR)/verify-only/release/proofdesk
OFFER ?=
MAINTAINER_PUBKEY ?=
PIN := $(if $(MAINTAINER_PUBKEY),--maintainer-pubkey $(MAINTAINER_PUBKEY),)

.PHONY: verify verify-bin verify-samples

verify-bin:
	cargo build --release --locked --manifest-path prover/Cargo.toml -p proofdesk --no-default-features \
	  --target-dir $(CARGO_TARGET_DIR)/verify-only

verify: verify-bin
	@if [ -n "$(OFFER)" ]; then \
	  $(VERIFY_BIN) verify "$(OFFER)" $(PIN); \
	else \
	  found=0; status=0; \
	  for d in offers/*/; do \
	    [ -f "$$d/receipt.bin" ] || continue; found=1; \
	    $(VERIFY_BIN) verify "$$d" $(PIN) || status=1; \
	  done; \
	  if [ $$found -eq 0 ]; then echo "no offers under offers/; pass OFFER=<offer folder>"; exit 1; fi; \
	  exit $$status; \
	fi

verify-samples: verify-bin
	@set -e; \
	for program in chrono-1705 molecule-117; do \
	  challenge="challenges/$$program.json"; \
	  key=$$(sed -n 's/^[[:space:]]*"maintainer_pubkey": "\([0-9a-f]*\)"[,]*$$/\1/p' "$$challenge"); \
	  "$(VERIFY_BIN)" verify "samples/$$program" --challenge "$$challenge" --maintainer-pubkey "$$key"; \
	done
