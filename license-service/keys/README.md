# license-service/keys/

This directory holds the **RSA private key** the License Service uses to sign
offline licenses (`POST /api/license/generate-offline`).

## What's already here

`offline_private.pem` — the **demo key** that matches the public key shipped with
the BasicIntegration sample. It exists so the quickstart works end-to-end
out-of-the-box. The License Service detects this key on boot and prints a
prominent warning to the logs.

> **⚠ This key is public — it ships inside the Asset Store package.**
> Do not use it in production. Replace it with one you generated yourself
> before deploying anywhere real.

## Replacing it for your own project

1. In Unity: `Window → License Manager → Key Setup Wizard`.
2. Generate a 2048-bit RSA pair. The wizard auto-assigns the public key to your
   `LicenseConfiguration` and exports the private key to a path you choose
   outside your Unity project.
3. Copy that exported private key here, overwriting the demo:

```bash
cp /path/to/your_exported_private.pem  license-service/keys/offline_private.pem
docker compose restart license-service
```

The boot warning disappears and `/generate-offline` now signs with your key.

## How the contract works

| File | Where it lives | What it does |
|------|----------------|--------------|
| `offline_private.pem` | here (license-service) | Signs offline-license payloads |
| `LicensePublicKey.txt` | inside your Unity build (`LicenseConfiguration.PublicKeyOverride`) | Verifies the signature on the client |

The two must be a matching pair. The Unity client rejects any offline license
whose signature doesn't verify against the public key it was built with.

## Going without offline licenses

Delete `offline_private.pem` (do **not** delete the directory) and restart the
License Service. `POST /generate-offline` then returns HTTP 503 with a clear
error message; `acquire`, `heartbeat`, and `release` keep working normally.
