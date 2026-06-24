const express = require('express');
const router = express.Router();
const licenseRoutes        = require('./licenseRoutes');
const offlineLicenseRoutes = require('./offlineLicenseRoutes');

router.use(licenseRoutes);
router.use(offlineLicenseRoutes);

module.exports = router;
