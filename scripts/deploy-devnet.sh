#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
export PATH="$HOME/.avm/bin:$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"

wallet="${ANCHOR_WALLET:-$HOME/.config/solana/sunhoard-admin.json}"
rpc="${SOLANA_RPC_URL:-https://api.devnet.solana.com}"
program_key=target/deploy/realms-keypair.json
program_binary=target/deploy/realms.so

mkdir -p target/deploy
if [[ ! -f "$program_key" ]]; then
  solana-keygen new --no-bip39-passphrase --silent --outfile "$program_key"
fi
anchor keys sync -p realms --provider.cluster localnet
anchor keys sync -p realms --provider.cluster devnet
program_id="$(solana-keygen pubkey "$program_key")"
programs/realms/build.sh

balance_lamports() {
  solana --url "$rpc" --keypair "$wallet" --commitment confirmed balance --lamports |
    awk '$2 == "lamports" {print $1}'
}

before="$(balance_lamports)"
[[ "$before" =~ ^[0-9]+$ ]] || { echo "Unable to read the wallet balance" >&2; exit 1; }
solana --url "$rpc" --keypair "$wallet" --commitment confirmed program deploy \
  --fee-payer "$wallet" --max-sign-attempts 60 --program-id "$program_key" "$program_binary"
after="$(balance_lamports)"
[[ "$after" =~ ^[0-9]+$ ]] || { echo "Unable to read the wallet balance" >&2; exit 1; }

printf 'Program ID %s\n' "$program_id"
printf 'Deploy cost, measured as wallet balance decrease: %s lamports\n' "$((before - after))"
