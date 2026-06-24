const db     = require('../config/db');
const crypto = require('crypto');
const fs     = require('fs');

// Generating an offline license is a privileged operation — only users holding
// the `licenseAdmin` realm role may call it. See DockerQuickstart README for
// how to assign this role in Keycloak (or your own OIDC provider).
const OFFLINE_LICENSE_ADMIN_ROLE = 'licenseAdmin';

// POST /license/generate-offline
// Signs an offline license payload for the requesting user's company.
// The Unity client verifies it offline using the matching public key bundled
// with the build (LicenseConfiguration.PublicKeyOverride).
exports.generateOfflineLicense = async (req, res) => {
    const companyId = req.user.companyId;
    const roles     = req.user.roles || [];
    const { productIdentifiers, hardwareGuid, expiryDate } = req.body;

    if (!companyId)
        return res.status(403).json({ error: "No company associated with this account." });
    if (!roles.includes(OFFLINE_LICENSE_ADMIN_ROLE))
        return res.status(403).json({ error: `Only users with the '${OFFLINE_LICENSE_ADMIN_ROLE}' realm role can generate offline licenses.` });
    if (!Array.isArray(productIdentifiers) || productIdentifiers.length === 0)
        return res.status(400).json({ error: "productIdentifiers must be a non-empty array." });
    if (!hardwareGuid)
        return res.status(400).json({ error: "hardwareGuid is required." });

    // Verify the private key is present before touching the DB.
    let privateKey;
    try {
        privateKey = fs.readFileSync(process.env.OFFLINE_PRIVATE_KEY_PATH, 'utf8');
    } catch {
        return res.status(503).json({
            error: "Offline license signing key not configured.",
            hint:  "Copy your RSA private key to license-service/keys/offline_private.pem and restart the service. See license-service/keys/README.md."
        });
    }

    const client = await db.connect();
    try {
        await client.query('BEGIN');

        for (const pid of productIdentifiers) {
            await client.query(
                `INSERT INTO user_assignments
                 (company_id, product_identifier, session_guid, is_active, is_offline_license, expiry_date, last_heartbeat)
                 VALUES ($1, $2, $3, true, true, $4, NOW())
                 ON CONFLICT (session_guid, product_identifier, company_id)
                 WHERE session_guid IS NOT NULL
                 DO UPDATE SET expiry_date = $4, is_active = true`,
                [companyId, pid, hardwareGuid, expiryDate || null]
            );
        }

        const payloadObj = {
            huid: hardwareGuid,
            pids: productIdentifiers,
            cid:  companyId,
            exp:  expiryDate || null
        };
        const payload   = JSON.stringify(payloadObj);
        const sign      = crypto.createSign('SHA256');
        sign.update(payload);
        const signature = sign.sign(privateKey, 'hex');

        await client.query('COMMIT');

        console.log(`[OFFLINE_LICENSE] Issued for company=${companyId} device=${hardwareGuid} pids=${productIdentifiers.join(',')}`);
        res.json({ data: payload, sig: signature });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
};
