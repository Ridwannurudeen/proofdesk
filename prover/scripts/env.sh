#!/bin/bash
# Source this inside WSL (Ubuntu) before building or proving:  source prover/scripts/env.sh
# Build output goes to ~/proofdesk-target, outside the repository.
export CARGO_TARGET_DIR="$HOME/proofdesk-target"
export PATH="$HOME/.cargo/bin:$HOME/.risc0/bin:$PATH"

# Optional GPU build and prove. Needs the CUDA toolchain from a conda-forge env at ~/cuda-env
# (no root needed). Skipped silently when it is absent, then proving runs on the CPU.
if [ -d "$HOME/cuda-env" ]; then
  export PATH="$HOME/cuda-env/bin:$PATH"
  export CUDA_PATH="$HOME/cuda-env" CUDA_HOME="$HOME/cuda-env"
  export LIBRARY_PATH="$HOME/cuda-env/lib:$HOME/cuda-env/targets/x86_64-linux/lib:/usr/lib/wsl/lib"
  export LD_LIBRARY_PATH="/usr/lib/wsl/lib:$HOME/cuda-env/lib"
  export CPATH="$HOME/cuda-env/targets/x86_64-linux/include"
  export CUDA_LIBRARY_PATH="$HOME/cuda-env"
  export PROTOC="$HOME/cuda-env/bin/protoc" LIBCLANG_PATH="$HOME/cuda-env/lib"
fi
