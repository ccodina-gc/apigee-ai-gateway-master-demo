#!/usr/bin/env bash
# Copyright 2026 Google LLC
# Idempotent provisioning for Apigee Monetization (MCP & LLM tiers).
# Creates 5 monetized API Products, 5 PUBLISHED monthly USD Rate Plans,
# a POSTPAID demo developer with 5 active Subscriptions & Apps, plus an
# unsubscribed developer + app for negative MonetizationLimitsCheck demos.

set -euo pipefail

PROJECT_ID="${PROJECT_ID:?Set PROJECT_ID}"
APIGEE_ENV="${APIGEE_ENV:-eval}"
MINT_DEVELOPER="${MINT_DEVELOPER:-aigw-monetization@example.com}"
MINT_UNSUB_DEV="${MINT_UNSUB_DEV:-aigw-unsubscribed@example.com}"
MINT_CURRENCY="${MINT_CURRENCY:-USD}"

TOKEN="$(gcloud auth print-access-token)"
API="https://apigee.googleapis.com/v1/organizations/${PROJECT_ID}"

apigee() {
  local method="$1" path="$2" body="${3:-}"
  if [[ -n "$body" ]]; then
    curl -sS -w "\n%{http_code}" -X "$method" \
      -H "Authorization: Bearer ${TOKEN}" \
      -H "Content-Type: application/json" \
      "${API}/${path}" -d "$body"
  else
    curl -sS -w "\n%{http_code}" -X "$method" \
      -H "Authorization: Bearer ${TOKEN}" \
      "${API}/${path}"
  fi
}

echo "==> Ensuring Monetization add-on is enabled on ${PROJECT_ID}"
curl -sfS -X POST \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  "${API}:setAddons" \
  -d '{"addonsConfig":{"monetizationConfig":{"enabled":true},"apiSecurityConfig":{"enabled":true},"advancedApiOpsConfig":{"enabled":true}}}' >/dev/null || true

create_developer() {
  local email="$1" first="$2" last="$3" user="$4"
  echo "==> Ensuring developer ${email}"
  apigee POST "developers" "{
    \"email\": \"${email}\",
    \"firstName\": \"${first}\",
    \"lastName\": \"${last}\",
    \"userName\": \"${user}\"
  }" >/dev/null || true
  apigee PUT "developers/${email}/monetizationConfig" '{"billingType":"POSTPAID"}' >/dev/null || true
}

create_developer "$MINT_DEVELOPER" "AIGW" "Monetization" "aigw-monetization"
create_developer "$MINT_UNSUB_DEV" "AIGW" "Unsubscribed" "aigw-unsubscribed"

provision_plan() {
  local product="$1" display="$2" proxies_json="$3" quota="$4" units="$5" nanos="$6" app_name="$7"
  echo "==> Provisioning product ${product} (${display}, ${quota} req/min)"
  apigee POST "apiproducts" "{
    \"name\": \"${product}\",
    \"displayName\": \"${display}\",
    \"description\": \"Monetized AI Gateway plan (${quota} req/min)\",
    \"approvalType\": \"auto\",
    \"environments\": [\"${APIGEE_ENV}\"],
    \"proxies\": ${proxies_json},
    \"quota\": \"${quota}\",
    \"quotaInterval\": \"1\",
    \"quotaTimeUnit\": \"minute\",
    \"attributes\": [{\"name\": \"access\", \"value\": \"public\"}]
  }" >/dev/null || true

  local existing
  existing=$(curl -sS -H "Authorization: Bearer ${TOKEN}" "${API}/apiproducts/${product}/rateplans?expand=true")
  if ! grep -q '"PUBLISHED"' <<<"$existing"; then
    echo "    Creating PUBLISHED monthly ${MINT_CURRENCY} Rate Plan for ${product}"
    apigee POST "apiproducts/${product}/rateplans" "{
      \"apiproduct\": \"${product}\",
      \"displayName\": \"${display} - Monthly ${MINT_CURRENCY}\",
      \"description\": \"Pay-per-call monthly postpaid plan\",
      \"billingPeriod\": \"MONTHLY\",
      \"currencyCode\": \"${MINT_CURRENCY}\",
      \"consumptionPricingType\": \"FIXED_PER_UNIT\",
      \"consumptionPricingRates\": [{
        \"fee\": {\"currencyCode\": \"${MINT_CURRENCY}\", \"units\": \"${units}\", \"nanos\": ${nanos}}
      }],
      \"state\": \"PUBLISHED\"
    }" >/dev/null || true
  fi

  echo "    Ensuring subscription & app ${app_name} for ${MINT_DEVELOPER}"
  apigee POST "developers/${MINT_DEVELOPER}/subscriptions" "{\"apiproduct\":\"${product}\"}" >/dev/null || true
  apigee POST "developers/${MINT_DEVELOPER}/apps" "{
    \"name\": \"${app_name}\",
    \"apiProducts\": [\"${product}\"]
  }" >/dev/null || true
}

provision_plan "aigw-mint-mcp-bronze" "MCP Bronze" '["aigw-mcp-discovery","aigw-sse-mcp-bigquery"]' 10 "0" 50000000 "aigw-mint-mcp-bronze-app"
provision_plan "aigw-mint-mcp-silver" "MCP Silver" '["aigw-mcp-discovery","aigw-sse-mcp-bigquery"]' 25 "0" 100000000 "aigw-mint-mcp-silver-app"
provision_plan "aigw-mint-mcp-gold"   "MCP Gold"   '["aigw-mcp-discovery","aigw-sse-mcp-bigquery"]' 100 "0" 250000000 "aigw-mint-mcp-gold-app"
provision_plan "aigw-mint-llm-bronze" "LLM Bronze" '["aigw-llm-routing","aigw-sse-mcp-bigquery"]'  10 "0" 20000000 "aigw-mint-llm-bronze-app"
provision_plan "aigw-mint-llm-gold"   "LLM Gold"   '["aigw-llm-routing","aigw-sse-mcp-bigquery"]'  60 "0" 50000000 "aigw-mint-llm-gold-app"

echo "==> Ensuring unsubscribed app for negative MonetizationLimitsCheck demo"
apigee POST "developers/${MINT_UNSUB_DEV}/apps" '{
  "name": "aigw-mint-unsubscribed-app",
  "apiProducts": ["aigw-mint-mcp-bronze", "aigw-mint-llm-bronze"]
}' >/dev/null || true

echo "==> Done! Monetization products, rate plans, subscriptions and apps are ready."
