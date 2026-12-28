#!/bin/bash
# Copyright 2026 Google LLC
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#      http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# ---------------------------------------------------------------------------
# Step 6 - Advanced API Security demo setup
#   * Custom Security Profile V2 (aigw-ai-security) combining AI + API checks
#   * Security Monitoring Condition attaching google-default to APIGEE_ENV
#   * Security Action (aigw-security-flag-abuse) flagging Abuse Detection bots
#     on aigw-security-demo with header X-Aigw-Security-Flag
# ---------------------------------------------------------------------------
set -euo pipefail
source "$(dirname "$0")/lib.sh"
load_env
require_cmds gcloud jq curl
get_token

ORG_URL="${APIGEE_API}/${PROJECT_ID}"

# 1. Custom AI + API Security Profile V2
PROFILE_ID="aigw-ai-security"
log "Ensuring Security Profile V2: ${PROFILE_ID}"
api GET "${ORG_URL}/securityProfilesV2/${PROFILE_ID}" >/dev/null
if is_2xx; then
  ok "SecurityProfileV2 ${PROFILE_ID} already exists"
else
  BODY='{
    "description": "AI Gateway + API Security profile (Model Armor, Semantic Cache, Auth, Threat & Traffic Management)",
    "riskAssessmentType": "APIGEE",
    "profileAssessmentConfigs": {
      "auth-policies-check": { "weight": "MAJOR" },
      "threat-policies-check": { "weight": "MAJOR" },
      "traffic-management-policies-check": { "weight": "MAJOR" },
      "cors-policies-check": { "weight": "MODERATE" },
      "sanitize-user-prompt-policy-check": { "weight": "MAJOR" },
      "sanitize-model-response-policy-check": { "weight": "MAJOR" },
      "semantic-cache-lookup-policy-check": { "weight": "MINOR" }
    }
  }'
  resp=$(api POST "${ORG_URL}/securityProfilesV2?securityProfileV2Id=${PROFILE_ID}" "${BODY}")
  is_2xx && ok "Created SecurityProfileV2 ${PROFILE_ID}" || warn "SecurityProfileV2 ${PROFILE_ID}: (${HTTP_CODE}) ${resp}"
fi

# 2. Ensure google-default is monitoring APIGEE_ENV
log "Checking Security Monitoring Condition for ${APIGEE_ENV}"
conds=$(api GET "${ORG_URL}/securityMonitoringConditions")
if echo "${conds}" | jq -e --arg env "${APIGEE_ENV}" '.securityMonitoringConditions[]? | select(.scope==$env and .profile=="google-default")' >/dev/null 2>&1; then
  ok "Monitoring condition google-default -> ${APIGEE_ENV} already active"
else
  BODY=$(jq -n --arg env "${APIGEE_ENV}" '{ profile: "google-default", scope: $env, includeAllResources: {} }')
  resp=$(api POST "${ORG_URL}/securityMonitoringConditions" "${BODY}")
  is_2xx && ok "Created Monitoring Condition google-default -> ${APIGEE_ENV}" || warn "Monitoring condition: (${HTTP_CODE}) ${resp}"
fi

# 3. Demo Security Action flagging Abuse Detection on aigw-security-demo
ACTION_ID="aigw-security-flag-abuse"
log "Ensuring Security Action: ${ACTION_ID} on ${APIGEE_ENV}"
api GET "${ORG_URL}/environments/${APIGEE_ENV}/securityActions/${ACTION_ID}" >/dev/null
if is_2xx; then
  ok "SecurityAction ${ACTION_ID} already exists"
else
  BODY='{
    "description": "Flag traffic classified by Abuse Detection (Flooder, Scraper, Robot Abuser) on aigw-security-demo",
    "state": "ENABLED",
    "apiProxies": ["aigw-security-demo"],
    "conditionConfig": {
      "botReasons": ["Flooder", "Static Content Scraper", "Advanced API Scraper", "Robot Abuser"]
    },
    "flag": {
      "headers": [
        { "name": "X-Aigw-Security-Flag", "value": "abuse-detected" }
      ]
    }
  }'
  resp=$(api POST "${ORG_URL}/environments/${APIGEE_ENV}/securityActions?securityActionId=${ACTION_ID}" "${BODY}")
  is_2xx && ok "Created SecurityAction ${ACTION_ID}" || warn "SecurityAction ${ACTION_ID}: (${HTTP_CODE}) ${resp}"
fi
