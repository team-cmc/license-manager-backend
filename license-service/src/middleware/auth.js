const jwt = require('jsonwebtoken');
const jwksClient = require('jwks-rsa');
const db = require('../config/db');

const client = jwksClient({
    // Nutze den DNS-Namen deines Containers
    jwksUri: process.env.KC_ISSUER + '/protocol/openid-connect/certs',
    requestHeaders: {}, // Optional
    timeout: 30000 // Erhöhe den Timeout für Docker-Netzwerke
});

function getKey(header, callback) {
    client.getSigningKey(header.kid, (err, key) => {
        if (err || !key) {
            return callback(err || new Error('Key not found'));
        }
        const signingKey = key.getPublicKey();
        callback(null, signingKey);
    });
}

const verifyJWT = (req, res, next) => {
    
    if (req.method === 'OPTIONS') {
        return next();
    }

    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Kein Token' });

    jwt.verify(token, getKey, {
        algorithms: ['RS256']
    }, async (err, decoded) => {
        if (err) {
            console.error("JWT Verify Error:", err.message);
            return res.status(401).json({ error: 'Token ungültig', detail: err.message });
        }

        const fullGroups = decoded.groups || [];
        // fullGroups sieht z.B. so aus: ["/FirmaA/Marketing", "/FirmaA"]

        let companyName = null;
        let subgroups = [];

        if (fullGroups.length > 0) {
            // Wir nehmen die erste Gruppe. Keycloak liefert meistens "/Firma" oder "/Firma/Abteilung"
            const firstGroup = fullGroups[0];
            
            // Robustere Extraktion der Company ID (Name der Root-Gruppe)
            if (firstGroup.startsWith('/')) {
                 const parts = firstGroup.split('/');
                 // parts[0] ist leer, parts[1] ist die Company
                 companyName = parts[1];
            } else {
                 // Fallback: Falls kein Slash da ist, ist der ganze String die Company
                 companyName = firstGroup;
            }

            // Optional: Alle Sub-Gruppen sammeln
            subgroups = fullGroups.map(g => {
                const p = g.split('/');
                return p[p.length - 1]; // Nimmt das letzte Element, z.B. "Marketing"
            }).filter(name => name !== companyName); // Die Company selbst nicht als Subgroup zählen
        }

        let companyId = null;
        if (companyName) {
            try {
                const resDb = await db.query('SELECT kc_group_id FROM companies WHERE name = $1', [companyName]);
                if (resDb.rows.length > 0) {
                    companyId = resDb.rows[0].kc_group_id;
                } else {
                    console.warn(`Company UUID not found for name: ${companyName}`);
                    // STRICT MODE: No fallback. If DB doesn't know the company, it's an error.
                    // Assuming valid users always belong to a synced company.
                    // But for CMC Admin we might not have a company context always?
                    // CMC Admins typically don't belong to a tenant group or belong to a special one.
                    // If no companyName was extracted, companyId remains null.
                }
            } catch (dbError) {
                console.error("Error resolving company UUID:", dbError);
                return res.status(500).json({ error: "Internal Server Error during Company Resolution" });
            }
        }

        if (companyName && !companyId) {
             // If we had a name but found no ID, deny access to avoid ambiguity
             // Exception: Maybe CMC Admins operate without a company ID in token? 
             // But if they have a group, it should match.
             return res.status(403).json({ error: "Company Configuration not found." });
        }

        console.log(`Resolved Auth: User=${decoded.sub}, Company=${companyName} -> UUID=${companyId}`);

        req.user = {
            sub: decoded.sub,
            preferred_username: decoded.preferred_username || decoded.sub,
            email: decoded.email,
            roles: decoded.realm_access?.roles || [],
            companyId: companyId,
            groups: subgroups || []
        };
        next();
    });
};

module.exports = { verifyJWT };
