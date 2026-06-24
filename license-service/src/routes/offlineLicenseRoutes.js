const express = require('express');
const router  = express.Router();
const offlineLicenseController = require('../controllers/offlineLicenseController');
const { verifyJWT } = require('../middleware/auth');

router.post('/license/generate-offline', verifyJWT, offlineLicenseController.generateOfflineLicense);

module.exports = router;
