#!/bin/sh
# ─────────────────────────────────────────────────────────────────────────────
# Keycloak Init — creates the two demo users and assigns roles.
#
#   demo-user   : member of DemoCompany (inherits reqProduct + optProduct roles)
#   demo-admin  : member of DemoCompany + holds the `licenseAdmin` realm role
#                 (required to call POST /license/generate-offline)
#
# Runs once via the keycloak-init Docker service. Idempotent.
# ─────────────────────────────────────────────────────────────────────────────

KC_URL="${KC_URL:-http://keycloak-service:8080}"
REALM="demo"
GROUP_ID="11111111-2222-3333-4444-555555555555"  # fixed UUID — matches realm-demo.json + seed SQL
ADMIN_ROLE="licenseAdmin"

# ── Fail fast if any required env var is missing or empty ───────────────────
# Catches the common case where .env was generated before DEMO_ADMIN_* were added
# to .env.example. Without this guard, the script silently creates a user with
# username="" which Keycloak rejects with 400.
for V in KC_ADMIN KC_ADMIN_PASSWORD DEMO_USERNAME DEMO_PASSWORD DEMO_ADMIN_USERNAME DEMO_ADMIN_PASSWORD; do
  eval "VAL=\${$V}"
  if [ -z "$VAL" ]; then
    echo "[init] ERROR: required env var '$V' is empty." >&2
    echo "[init]        Your .env is missing variables that were added to .env.example." >&2
    echo "[init]        Either copy the new keys from .env.example into your .env," >&2
    echo "[init]        or run: cp .env.example .env  (overwrites — back up first if you customised it)." >&2
    exit 1
  fi
done

# ── 0. Install dependencies ──────────────────────────────────────────────────
echo "[init] Installing curl and jq..."
apk add --no-cache curl jq > /dev/null 2>&1

# ── 1. Wait for Keycloak realm to be up ─────────────────────────────────────
echo "[init] Waiting for Keycloak realm '${REALM}'..."
until curl -sf "${KC_URL}/realms/${REALM}" > /dev/null 2>&1; do
  sleep 3
done
echo "[init] Keycloak is up."

# ── 2. Obtain admin token ────────────────────────────────────────────────────
echo "[init] Requesting admin token..."
TOKEN_RESPONSE=$(curl -sf -X POST \
  "${KC_URL}/realms/master/protocol/openid-connect/token" \
  -d "client_id=admin-cli" \
  -d "username=${KC_ADMIN}" \
  -d "password=${KC_ADMIN_PASSWORD}" \
  -d "grant_type=password")

TOKEN=$(echo "$TOKEN_RESPONSE" | jq -r '.access_token')
if [ -z "$TOKEN" ] || [ "$TOKEN" = "null" ]; then
  echo "[init] ERROR: Failed to get admin token. Check KC_ADMIN / KC_ADMIN_PASSWORD."
  exit 1
fi
echo "[init] Admin token obtained."

# ── Helper: create_user <username> <password> ───────────────────────────────
# Echoes the resulting USER_ID on success, exits non-zero on failure.
create_user() {
  USERNAME="$1"
  PASSWORD="$2"

  HEADERS=$(curl -s -D - -o /dev/null \
    -X POST "${KC_URL}/admin/realms/${REALM}/users" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Content-Type: application/json" \
    -d "{
      \"username\":        \"${USERNAME}\",
      \"email\":           \"${USERNAME}@example.com\",
      \"firstName\":       \"Demo\",
      \"lastName\":        \"User\",
      \"enabled\":         true,
      \"emailVerified\":   true,
      \"requiredActions\": [],
      \"credentials\": [{
        \"type\":      \"password\",
        \"value\":     \"${PASSWORD}\",
        \"temporary\": false
      }]
    }")

  HTTP_STATUS=$(echo "$HEADERS" | grep "^HTTP/" | awk '{print $2}' | tr -d '\r')
  LOCATION=$(echo "$HEADERS"   | grep -i "^location:" | awk '{print $2}' | tr -d '\r')

  if [ "$HTTP_STATUS" = "201" ]; then
    USER_ID=$(basename "$LOCATION")
  elif [ "$HTTP_STATUS" = "409" ]; then
    USER_ID=$(curl -sf \
      "${KC_URL}/admin/realms/${REALM}/users?username=${USERNAME}&exact=true" \
      -H "Authorization: Bearer ${TOKEN}" \
      | jq -r '.[0].id')
  else
    echo "[init] ERROR: Unexpected HTTP status '${HTTP_STATUS}' creating user '${USERNAME}'." >&2
    echo "$HEADERS" >&2
    return 1
  fi

  if [ -z "$USER_ID" ] || [ "$USER_ID" = "null" ]; then
    echo "[init] ERROR: Could not determine user ID for '${USERNAME}'." >&2
    return 1
  fi

  echo "$USER_ID"
}

# ── Helper: add_to_group <user-id> <user-label> ─────────────────────────────
add_to_group() {
  USER_ID="$1"
  LABEL="$2"
  GRP_STATUS=$(curl -s -o /dev/null -w "%{http_code}" \
    -X PUT "${KC_URL}/admin/realms/${REALM}/users/${USER_ID}/groups/${GROUP_ID}" \
    -H "Authorization: Bearer ${TOKEN}")

  if [ "$GRP_STATUS" = "204" ]; then
    echo "[init] ${LABEL}: added to DemoCompany."
  else
    echo "[init] ${LABEL}: group assignment HTTP ${GRP_STATUS} — likely already a member."
  fi
}

# ── Helper: ensure_realm_role <role-name> <description> ─────────────────────
# Creates the role if missing — guards against stale Keycloak state where the
# realm was imported before this role existed in realm-demo.json.
ensure_realm_role() {
  ROLE_NAME="$1"
  ROLE_DESC="$2"

  HTTP=$(curl -s -o /dev/null -w "%{http_code}" \
    "${KC_URL}/admin/realms/${REALM}/roles/${ROLE_NAME}" \
    -H "Authorization: Bearer ${TOKEN}")
  if [ "$HTTP" = "200" ]; then
    echo "[init] Realm role '${ROLE_NAME}' already present."
    return 0
  fi

  echo "[init] Realm role '${ROLE_NAME}' missing — creating it."
  CREATE_STATUS=$(curl -s -o /dev/null -w "%{http_code}" \
    -X POST "${KC_URL}/admin/realms/${REALM}/roles" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Content-Type: application/json" \
    -d "{\"name\":\"${ROLE_NAME}\",\"description\":\"${ROLE_DESC}\"}")
  if [ "$CREATE_STATUS" != "201" ] && [ "$CREATE_STATUS" != "409" ]; then
    echo "[init] ERROR: Could not create realm role '${ROLE_NAME}' (HTTP ${CREATE_STATUS})." >&2
    return 1
  fi
}

# ── Helper: assign_realm_role <user-id> <role-name> ─────────────────────────
assign_realm_role() {
  USER_ID="$1"
  ROLE_NAME="$2"

  ROLE_JSON=$(curl -sf \
    "${KC_URL}/admin/realms/${REALM}/roles/${ROLE_NAME}" \
    -H "Authorization: Bearer ${TOKEN}")
  if [ -z "$ROLE_JSON" ]; then
    echo "[init] ERROR: Role '${ROLE_NAME}' not found in realm '${REALM}'." >&2
    return 1
  fi
  ROLE_ID=$(echo "$ROLE_JSON" | jq -r '.id')

  ROLE_STATUS=$(curl -s -o /dev/null -w "%{http_code}" \
    -X POST "${KC_URL}/admin/realms/${REALM}/users/${USER_ID}/role-mappings/realm" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Content-Type: application/json" \
    -d "[{\"id\":\"${ROLE_ID}\",\"name\":\"${ROLE_NAME}\"}]")

  if [ "$ROLE_STATUS" = "204" ]; then
    echo "[init] Assigned realm role '${ROLE_NAME}' to user."
  else
    echo "[init] Realm role assignment HTTP ${ROLE_STATUS} — likely already assigned."
  fi
}

# ── Helper: ensure_client_sub_mapper <client-id>
# In Keycloak 26 the `sub` claim is no longer added to access tokens by default
# unless the client has an explicit oidc-sub-mapper (or inherits the 'basic'
# client scope). The License Service relies on `sub` to identify the user.
# This helper installs the mapper idempotently if it's missing.
ensure_client_sub_mapper() {
  CLIENT_ID="$1"
  CLIENT_UUID=$(curl -sf \
    "${KC_URL}/admin/realms/${REALM}/clients?clientId=${CLIENT_ID}" \
    -H "Authorization: Bearer ${TOKEN}" \
    | jq -r '.[0].id')
  if [ -z "$CLIENT_UUID" ] || [ "$CLIENT_UUID" = "null" ]; then
    echo "[init] ERROR: Client '${CLIENT_ID}' not found." >&2
    return 1
  fi

  HAS_SUB=$(curl -sf \
    "${KC_URL}/admin/realms/${REALM}/clients/${CLIENT_UUID}/protocol-mappers/models" \
    -H "Authorization: Bearer ${TOKEN}" \
    | jq -r '[.[] | select(.protocolMapper == "oidc-sub-mapper")] | length')
  if [ "$HAS_SUB" -gt 0 ] 2>/dev/null; then
    echo "[init] Client '${CLIENT_ID}': sub mapper already present."
    return 0
  fi

  echo "[init] Client '${CLIENT_ID}': installing missing sub mapper."
  MAP_STATUS=$(curl -s -o /dev/null -w "%{http_code}" \
    -X POST "${KC_URL}/admin/realms/${REALM}/clients/${CLIENT_UUID}/protocol-mappers/models" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Content-Type: application/json" \
    -d '{
      "name": "sub",
      "protocol": "openid-connect",
      "protocolMapper": "oidc-sub-mapper",
      "consentRequired": false,
      "config": {
        "introspection.token.claim": "true",
        "access.token.claim": "true"
      }
    }')
  if [ "$MAP_STATUS" != "201" ] && [ "$MAP_STATUS" != "409" ]; then
    echo "[init] ERROR: Could not install sub mapper on '${CLIENT_ID}' (HTTP ${MAP_STATUS})." >&2
    return 1
  fi
}

# ── 3. Ensure required realm role + sub mapper (self-heal stale realm state) ─
ensure_realm_role "${ADMIN_ROLE}" "Allowed to call privileged endpoints such as POST /license/generate-offline" || exit 1
ensure_client_sub_mapper "application-client" || exit 1

# ── 4. Create standard demo user ─────────────────────────────────────────────
echo "[init] Creating user '${DEMO_USERNAME}'..."
DEMO_USER_ID=$(create_user "${DEMO_USERNAME}" "${DEMO_PASSWORD}") || exit 1
echo "[init] '${DEMO_USERNAME}' id=${DEMO_USER_ID}."
add_to_group "${DEMO_USER_ID}" "${DEMO_USERNAME}"

# ── 5. Create admin demo user + assign licenseAdmin role ────────────────────
echo "[init] Creating user '${DEMO_ADMIN_USERNAME}'..."
ADMIN_USER_ID=$(create_user "${DEMO_ADMIN_USERNAME}" "${DEMO_ADMIN_PASSWORD}") || exit 1
echo "[init] '${DEMO_ADMIN_USERNAME}' id=${ADMIN_USER_ID}."
add_to_group "${ADMIN_USER_ID}" "${DEMO_ADMIN_USERNAME}"
assign_realm_role "${ADMIN_USER_ID}" "${ADMIN_ROLE}"

echo "[init] Done. Press Play in Unity!"
echo "[init]   Standard login : ${DEMO_USERNAME} / ${DEMO_PASSWORD}"
echo "[init]   Admin login    : ${DEMO_ADMIN_USERNAME} / ${DEMO_ADMIN_PASSWORD}  (can generate offline licenses)"
