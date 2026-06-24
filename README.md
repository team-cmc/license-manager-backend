# License Manager — Docker Quickstart

A minimal backend stack for local development and testing of the
**Datahub License Manager** Unity package.

Starts in under 2 minutes. No cloud account required.

---

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine + Compose v2)
- The **Basic Integration** sample imported into your Unity project
  (`Package Manager → Datahub License Manager → Samples → Basic Integration → Import`)

---

## Quickstart (3 steps)

```bash
# 1. Copy environment file
cp .env.example .env

# 2. Start all services
docker compose up -d

# 3. Wait ~60 s for first-time startup, then press Play in Unity
```

The following happens automatically:
- **PostgreSQL** starts and initialises the `license_service` schema
- **Keycloak** starts and imports the `demo` realm
  (includes `DemoCompany` group with `reqProduct` + `optProduct` roles mapped)
- **keycloak-init** creates the demo user `demo-user / demo-password`
  and adds them to `DemoCompany` via the Keycloak Admin REST API
- **license-service** connects and is ready on `http://localhost:3001`

### Useful URLs

| Service           | URL                                  | Credentials           |
|-------------------|--------------------------------------|-----------------------|
| Keycloak Admin    | http://localhost:8080/admin          | admin / adminpassword |
| Keycloak Health   | http://localhost:9000/health/ready   | —                     |
| License API       | http://localhost:3001/api/           | Bearer token required |

---

## Unity Configuration

The included `SampleLicenseConfig.asset` already points to this stack:

| Field      | Value                               |
|------------|-------------------------------------|
| Base URL   | `http://localhost:3001/api/license` |
| Authority  | `http://localhost:8080/realms/demo` |
| Client ID  | `application-client`                |

The login window will open automatically on Play. Log in with `demo-user / demo-password`.

---

## API Reference

All endpoints require `Authorization: Bearer <access_token>`.
The token is obtained automatically by the Unity client via the OIDC login flow.

### License endpoints — used by the Unity client

| Method | Path                    | Body / Query                                          | Description                                                  |
|--------|-------------------------|-------------------------------------------------------|--------------------------------------------------------------|
| GET    | `/api/license/available`  | —                                                     | Returns all products and whether the user can acquire them   |
| POST   | `/api/license/acquire`    | `{ productIds[], session_guid, mandatoryIds[] }`      | Acquires floating seats; atomically rolls back if any mandatory product fails |
| POST   | `/api/license/heartbeat`  | `{ productIds[], session_guid, mandatoryIds[] }`      | Renews seat leases; seats not heartbeated within 5 min are auto-released |
| POST   | `/api/license/release`    | `{ productIds[] }`                                    | Explicitly releases seats (called on application quit)       |

### Admin endpoints — for testing and debugging

These endpoints are restricted to users belonging to a company (any user in `DemoCompany` can use them).
Pass `?groupId=<company-uuid>` where required — the DemoCompany UUID is `11111111-2222-3333-4444-555555555555`.

| Method | Path                                  | Body                                                              | Description                                          |
|--------|---------------------------------------|-------------------------------------------------------------------|------------------------------------------------------|
| POST   | `/api/license/acquire`                | `{ productIds[], session_guid, mandatoryIds[] }`                  | Acquire seats for the requesting user                |
| POST   | `/api/license/heartbeat`              | `{ productIds[], session_guid, mandatoryIds[] }`                  | Keep acquired seats alive                            |
| POST   | `/api/license/release`                | `{ productIds[] }`                                                | Release the user's seats                             |
| POST   | `/api/license/generate-offline`       | `{ productIdentifiers[], hardwareGuid, expiryDate }`              | Signs an offline license — requires the `licenseAdmin` realm role |

The first three endpoints form the contract any License Service implementation must satisfy.
`/generate-offline` is privileged: callers must hold the `licenseAdmin` realm role
(`demo-admin` does, `demo-user` does not).

#### Example: generate an offline license

```bash
# 1. Get a token as the admin user
TOKEN=$(curl -sf -X POST http://localhost:8080/realms/demo/protocol/openid-connect/token \
  -d "client_id=application-client" \
  -d "username=demo-admin" \
  -d "password=demo-admin-password" \
  -d "grant_type=password" \
  | jq -r '.access_token')

# 2. Sign an offline license for a specific device
curl -s -X POST http://localhost:3001/api/license/generate-offline \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "productIdentifiers": ["reqProduct", "optProduct"],
    "hardwareGuid":       "YOUR-DEVICE-UUID-HERE",
    "expiryDate":         "2026-12-31T00:00:00Z"
  }' | jq
```

The response `{ "data": "...", "sig": "..." }` is saved as a `.lic` file and verified
offline by the Unity client using the public key in `SampleLicenseConfig`.

---

## Customising for Your Own Products

### 1. Change product identifiers

Edit `init-db/03-seed-demo.sql` — replace `reqProduct` / `optProduct` with your own
identifiers, then recreate the database:

```bash
docker compose down -v   # removes pgdata volume
docker compose up -d
```

Regenerate the Unity blueprint to match:
`Window → License Manager → Blueprint Generator`

### 2. Add more users or companies

Use the Keycloak Admin UI at http://localhost:8080/admin, or extend `init-keycloak.sh`
with additional `curl` calls against the Keycloak Admin REST API.

### 3. Swap the offline signing key for production

`license-service/keys/offline_private.pem` ships with a **demo key** that matches
the BasicIntegration sample's public key, so `/generate-offline` works
out-of-the-box. The License Service prints a prominent warning at startup so
you don't miss this.

> **⚠ The demo key is public** (it lives inside the Asset Store package).
> Anyone could forge offline licenses with it. Replace it before you deploy.

To swap in your own key:

1. `Window → License Manager → Key Setup Wizard` in Unity. Generate a 2048-bit
   pair; the wizard auto-assigns the public key to your `LicenseConfiguration`
   and exports the private key to a path you choose outside your Unity project.
2. Overwrite the demo key with yours:

```bash
cp /path/to/your_exported_private.pem  license-service/keys/offline_private.pem
docker compose restart license-service
```

The boot warning disappears. If you delete `offline_private.pem` entirely,
`/generate-offline` returns HTTP 503; all other endpoints (acquire / heartbeat
/ release) keep working.

> **Who can call it:** `/api/license/generate-offline` requires the caller's JWT to
> contain the `licenseAdmin` realm role. The Docker stack ships two demo users:
> `demo-user` (no admin role, regular seat consumer) and `demo-admin` (holds
> `licenseAdmin`). To grant the role to your own users in Keycloak:
> *Users → select user → Role mapping → Assign role → realm role `licenseAdmin`*.
> For other OIDC providers, map an equivalent group/claim into the `realm_access.roles`
> array of the token.

> **Same keypair everywhere:** the private key used here must match the public key
> in `LicenseConfiguration.PublicKeyOverride` in Unity — the Unity client verifies
> every offline license against that public key.

---

## WebGL Builds

The license-service sends permissive CORS headers out of the box
(`Access-Control-Allow-Origin: *` and a `204` on preflight `OPTIONS`), so WebGL
builds talk to this stack **without an extra proxy**.

For production, lock this down: set `CORS_ALLOW_ORIGIN` on the license-service to
your game's exact origin (e.g. `https://play.yourgame.com`), or terminate CORS at
your own reverse proxy.

The `callback.html` in `Samples~/BasicIntegration/StreamingAssets/` must be hosted
at the redirect URI configured in `LicenseConfiguration.RedirectUri`.

---

## Using a Different OIDC Provider

The license-service requires three claims in the JWT access token.

### What the token must contain

| Claim                  | Source in Keycloak               | Used for                                |
|------------------------|----------------------------------|-----------------------------------------|
| `sub`                  | Standard (always present)        | User identity                           |
| `groups[]`             | Group Membership mapper          | Company resolution (`/DemoCompany`)     |
| `realm_access.roles[]` | Realm Roles mapper               | Product permission check (`reqProduct`) |

### Provider mapping guide

| Provider         | `groups` equivalent                                              | `realm_access.roles` equivalent                       |
|------------------|------------------------------------------------------------------|-------------------------------------------------------|
| **Auth0**        | Action: add `groups` array from `app_metadata` to token         | Action: add `realm_access.roles` from `app_metadata`  |
| **Okta**         | Groups claim via Group Filter (e.g. regex `.*`)                  | Custom attribute `roles[]` or app roles               |
| **Azure AD**     | `groups` claim via App Manifest (`"groupMembershipClaims"`)     | `roles` claim via App Roles                           |
| **AWS Cognito**  | `cognito:groups` (rename in Pre Token trigger)                  | Custom attribute via Pre Token Lambda                 |
| **Any OIDC**     | Any custom claim containing the company identifier              | Any claim containing product identifiers as string array |

### Adaptation point in code

Only **`license-service/src/middleware/auth.js`** needs to change — specifically the
two lines that read the company and roles from the decoded token:

```js
// auth.js — adapt to your provider's claim names
const fullGroups = decoded.groups || [];                // ← company path
const roles      = decoded.realm_access?.roles || [];   // ← product roles
```

Everything else (DB queries, seat management, heartbeat logic) is provider-agnostic.

---

## Stopping / Resetting

```bash
# Stop containers, keep data
docker compose down

# Stop and delete all data (clean slate)
docker compose down -v
```

---

## License

This backend quickstart is released under the **MIT License** (see [`LICENSE`](LICENSE)) —
fork it, modify it and run it on your own infrastructure freely.

Third-party components keep their own licenses: Keycloak (Apache-2.0),
PostgreSQL (PostgreSQL License) and the Node.js dependencies (MIT — see each package).

> The **Unity-side asset** (the *Datahub License Manager* package) is licensed separately
> under the **Unity Asset Store EULA**. The MIT license here covers only this backend.
