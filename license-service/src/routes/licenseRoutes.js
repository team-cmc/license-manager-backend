const express = require('express');
const router = express.Router();
const licenseController = require('../controllers/licenseController');
const { verifyJWT } = require('../middleware/auth');
const { licenseLimiter } = require('../middleware/rateLimiter');

// The 3-endpoint contract — every License Service implementation must expose these.
router.post('/license/acquire',   licenseLimiter, verifyJWT, licenseController.acquireLicense);
router.post('/license/heartbeat',                 verifyJWT, licenseController.heartbeat);
router.post('/license/release',                   verifyJWT, licenseController.releaseLicense);

module.exports = router;
