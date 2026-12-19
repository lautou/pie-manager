#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Writes the data an upgrade must keep (portfolios, brokers, products, every portfolio's
# transactions) as sorted JSON, to diff before and after an upgrade. Fails when there is no
# transaction at all: an empty snapshot would let a broken upgrade pass.
# Usage: snapshot-data.sh OUTPUT_FILE [API base URL, default http://127.0.0.1:14943]
set -euo pipefail

OUT="$1"
API="${2:-http://127.0.0.1:14943}"

get() { curl -4sf "${API}$1"; }

portfolios=$(get /api/portfolios/)
transactions=$(for id in $(jq -r '.[].id' <<<"$portfolios"); do
  get "/api/transactions/?portfolio_id=${id}"
done | jq -s 'add // []')
jq -S -n --argjson portfolios "$portfolios" --argjson brokers "$(get /api/brokers/)" \
  --argjson products "$(get /api/products/)" --argjson transactions "$transactions" \
  '{portfolios: $portfolios, brokers: $brokers, products: $products, transactions: $transactions}' > "$OUT"

count=$(jq '.transactions | length' "$OUT")
echo "${OUT}: $(jq '.portfolios | length' "$OUT") portfolios, ${count} transactions"
[ "$count" -gt 0 ] || { echo "::error::no transaction in the snapshot"; exit 1; }
