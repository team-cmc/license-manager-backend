const rateLimit = require('express-rate-limit');

exports.licenseLimiter = rateLimit({
    windowMs: 1 * 60 * 1000, // 1 Minute
    max: 10, // Max 10 Requests pro Minute pro IP
    message: { error: "Zu viele Anfragen. Bitte warten." }
});