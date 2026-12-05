#!/bin/bash
# Deploys the program, lists the markets, runs the rescue story. Needs ~2 devnet SOL in the deployer wallet.
set -euo pipefail
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
cd "$(dirname "$0")/.."
NOTES=../solperp-notes
KEY=$NOTES/secrets/devnet-deployer.json
URL=https://api.devnet.solana.com

balance=$(solana balance -u $URL -k $KEY | cut -d' ' -f1)
echo "deployer $(solana-keygen pubkey $KEY): $balance SOL"
awk "BEGIN{exit !($balance >= 1.2)}" || { echo "Not enough SOL. Send devnet SOL from https://faucet.solana.com and run again."; exit 1; }

solana program deploy target/deploy/solperp.so --program-id $NOTES/secrets/program-keypair.json -u $URL -k $KEY
pnpm tsx scripts/init-protocol.ts
pnpm tsx scripts/e2e-devnet.ts | tee -a $NOTES/e2e-devnet.txt
