#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
export PATH="$HOME/.avm/bin:$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"

programs/realms/build.sh
cargo +1.93.0 test --locked --manifest-path programs/realms/tests-svm/Cargo.toml -- "$@"
