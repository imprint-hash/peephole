#!/usr/bin/env bash
# Build the contract and put it on Stellar testnet. Writes deployment.json.
set -euo pipefail
cd "$(dirname "$0")/.."
STELLAR=${STELLAR:-.tools/stellar}
WASM=target/wasm32v1-none/release/peephole.wasm
"$STELLAR" contract build
export STELLAR_ACCOUNT
STELLAR_ACCOUNT=$(node -p 'JSON.parse(require("fs").readFileSync(".secrets/keys.json","utf8")).deployer')
ID=$("$STELLAR" contract deploy --wasm "$WASM" --network testnet)
USDC=$("$STELLAR" contract id asset --network testnet --asset USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5)
HASH=$(sha256sum "$WASM" | cut -d' ' -f1)
printf '{\n  "network": "testnet",\n  "rpc": "https://soroban-testnet.stellar.org",\n  "contract": "%s",\n  "usdc": "%s",\n  "wasm_sha256": "%s"\n}\n' "$ID" "$USDC" "$HASH" > deployment.json
cat deployment.json
