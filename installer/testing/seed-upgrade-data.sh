#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Seeds a fresh install with fictional data through the API, before an upgrade test: a broker,
# an ETF with a manual price, a deposit, a buy and a sell with linked fees, then the demo
# portfolio. A fresh install has no broker, so the demo alone creates no transaction.
# Only uses endpoints that exist since v1.9.2, since it runs against the previous release.
# Usage: seed-upgrade-data.sh [API base URL, default http://127.0.0.1:14943]
set -euo pipefail

API="${1:-http://127.0.0.1:14943}"
# GNU date first, then BSD date (macOS).
days_ago() { date -d "-$1 days" +%F 2>/dev/null || date -v-"$1"d +%F; }
TODAY=$(date +%F)
DEPOSIT_DATE=$(days_ago 60)
BUY_DATE=$(days_ago 45)
SELL_DATE=$(days_ago 10)

post() { curl -4sf -X POST -H 'Content-Type: application/json' -d "$2" "${API}$1"; }

PORTFOLIO_ID=$(post /api/portfolios/ '{"name": "Upgrade test"}' | jq -r .id)
BROKER_ID=$(post /api/brokers/ "{\"name\": \"Test broker\", \"portfolio_ids\": [${PORTFOLIO_ID}]}" | jq -r .id)

post /api/products/ '{"ticker": "LIQUIDITE.EURO", "name": "Cash EUR", "category": "Actif", "instrument_type": "Cash", "currency": "EUR"}' >/dev/null
post /api/products/ '{"ticker": "FRAIS.COURTAGE.EUR", "name": "Brokerage fee EUR", "category": "Frais", "fee_type": "Courtage", "currency": "EUR"}' >/dev/null
post /api/products/ '{"ticker": "TEST.ETF", "name": "Test world ETF", "category": "Actif", "instrument_type": "ETF", "currency": "EUR"}' >/dev/null
post /api/prices/ "{\"ticker\": \"TEST.ETF\", \"date\": \"${TODAY}\", \"price\": 112.5, \"currency\": \"EUR\"}" >/dev/null

transaction() {
  post /api/transactions/ "{\"portfolio_id\": ${PORTFOLIO_ID}, \"account_id\": ${BROKER_ID}, \"type\": \"Actif\", \"currency\": \"EUR\", \"exchange_rate\": 1.0, $1}" >/dev/null
}
transaction "\"date\": \"${DEPOSIT_DATE}\", \"operation\": \"Achat\", \"ticker\": \"LIQUIDITE.EURO\", \"quantity\": 5000, \"unit_price\": 1.0"
transaction "\"date\": \"${BUY_DATE}\", \"operation\": \"Achat\", \"ticker\": \"TEST.ETF\", \"quantity\": -20, \"unit_price\": 100.25, \"fees\": [{\"ticker\": \"FRAIS.COURTAGE.EUR\", \"amount\": 2.5}]"
transaction "\"date\": \"${SELL_DATE}\", \"operation\": \"Vente\", \"ticker\": \"TEST.ETF\", \"quantity\": 5, \"unit_price\": 108.75, \"fees\": [{\"ticker\": \"FRAIS.COURTAGE.EUR\", \"amount\": 1.5}]"

post /api/portfolios/demo '{}' >/dev/null
echo "Seeded portfolio ${PORTFOLIO_ID} on broker ${BROKER_ID}, plus the demo portfolio"
