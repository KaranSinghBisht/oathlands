#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
export PATH="$HOME/.avm/bin:$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"

# A fresh checkout can build and test the declared ID without its deployment key.
anchor build --ignore-keys
mkdir -p app/idl
cp target/idl/realms.json app/idl/realms.json
