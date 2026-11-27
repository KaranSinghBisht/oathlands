#!/usr/bin/env bash
# Builds crates/wasm for wasm32 and runs wasm-bindgen twice: --target nodejs into app/wasm/node (relay)
# and --target web into app/wasm/web (browser). Both outputs are committed; the host has no Rust toolchain.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

LOCK_VERSION="$(awk '/^name = "wasm-bindgen"$/ { getline; gsub(/version = |"/, ""); print; exit }' Cargo.lock)"
if ! command -v wasm-bindgen >/dev/null 2>&1; then
  echo "wasm-bindgen is not installed; run: cargo install wasm-bindgen-cli --version ${LOCK_VERSION} --locked" >&2
  exit 1
fi
CLI_VERSION="$(wasm-bindgen --version | awk '{ print $2 }')"
if [ "$CLI_VERSION" != "$LOCK_VERSION" ]; then
  echo "wasm-bindgen CLI is ${CLI_VERSION} but Cargo.lock pins ${LOCK_VERSION}" >&2
  exit 1
fi

cargo build -p wasm --release --target wasm32-unknown-unknown
WASM="target/wasm32-unknown-unknown/release/wasm.wasm"

for target in nodejs web; do
  out="app/wasm/$([ "$target" = nodejs ] && echo node || echo web)"
  rm -rf "$out"
  mkdir -p "$out"
  wasm-bindgen "$WASM" --target "$target" --out-dir "$out" --out-name oathlands
done
# app/package.json declares "type": "module"; the nodejs output is CommonJS, so mark its folder as such.
printf '{\n  "type": "commonjs"\n}\n' > app/wasm/node/package.json

echo "built with wasm-bindgen ${CLI_VERSION}:"
for f in "$WASM" app/wasm/node/oathlands_bg.wasm app/wasm/web/oathlands_bg.wasm; do
  printf '  %-48s %8d bytes\n' "$f" "$(wc -c < "$f")"
done
