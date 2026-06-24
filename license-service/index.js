const express = require('express');
const fs      = require('fs');
const crypto  = require('crypto');
const routes  = require('./src/routes');

const app = express();
app.set('trust proxy', 1);

// ── CORS — required for WebGL browser builds ────────────────────────────────
// The Unity WebGL player makes cross-origin requests carrying a Bearer token (no
// cookies), so a wildcard origin is safe here. The browser blocks the real request
// unless the preflight OPTIONS returns a 2xx with these headers.
// Demo default is permissive; set CORS_ALLOW_ORIGIN to your game's exact origin in production.
const CORS_ALLOW_ORIGIN = process.env.CORS_ALLOW_ORIGIN || '*';
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', CORS_ALLOW_ORIGIN);
    res.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
});

app.use(express.json());
app.use('/api', routes);

// ── Offline signing key check ───────────────────────────────────────────────
// SHA-256 of the public-domain demo key shipped with the BasicIntegration sample.
// If the loaded private key matches, we're in quickstart-demo mode — log a
// prominent warning so nobody accidentally ships this in production.
const SAMPLE_KEY_SHA256 = '6eb571ac7bae3d7b8fac75b1ee54f90acc7bc727561477fdfb89c8873bd011be';

const keyPath = process.env.OFFLINE_PRIVATE_KEY_PATH;
if (keyPath && fs.existsSync(keyPath)) {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(keyPath)).digest('hex');
    if (sha === SAMPLE_KEY_SHA256) {
        console.warn('');
        console.warn('  ╔════════════════════════════════════════════════════════════════════╗');
        console.warn('  ║  ⚠  USING SAMPLE OFFLINE SIGNING KEY                              ║');
        console.warn('  ║                                                                    ║');
        console.warn('  ║  This key matches the demo key shipped with the BasicIntegration  ║');
        console.warn('  ║  sample. It is public and MUST NOT be used in production.         ║');
        console.warn('  ║                                                                    ║');
        console.warn('  ║  Replace license-service/keys/offline_private.pem with a key you  ║');
        console.warn('  ║  generated via the Unity Key Setup Wizard before going live.      ║');
        console.warn('  ╚════════════════════════════════════════════════════════════════════╝');
        console.warn('');
    } else {
        console.log(`Offline signing key loaded from ${keyPath}`);
    }
} else {
    console.log(`Offline signing not configured (${keyPath || 'OFFLINE_PRIVATE_KEY_PATH unset'}). POST /license/generate-offline will return 503.`);
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`License Service running on port ${PORT}`);
});
