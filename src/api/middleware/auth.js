// src/api/middleware/auth.js
// Middleware auth PUBLISHER (server-to-server) MULTI-TENANT.
// Publisher kirim header:
//   X-API-Key    : api_key app (publik)
//   X-API-Secret : api_secret app (rahasia)
// RT lookup app by api_key, verify secret, lalu set req.appId + req.tenant.

const appsRepo = require('../../db/repositories/appsRepository');
const logger = require('../../services/logger');

async function authenticatePublisher(req, res, next) {
  const apiKey = req.headers['x-api-key'];
  const apiSecret = req.headers['x-api-secret'];

  if (!apiKey || !apiSecret) {
    return res.status(401).json({
      status: 'error',
      error: 'X-API-Key dan X-API-Secret diperlukan',
      code: 'AUTH_MISSING_CREDENTIALS',
    });
  }

  try {
    const app = await appsRepo.findByApiKey(apiKey);

    // Pesan error sengaja sama untuk semua kegagalan (jangan bocorkan app ada/tidak)
    const invalid = () =>
      res.status(401).json({
        status: 'error',
        error: 'Kredensial tidak valid',
        code: 'AUTH_INVALID_CREDENTIALS',
      });

    if (!app || app.status !== 'active') {
      logger.warn('Publish ditolak: app tidak valid/nonaktif', { ip: req.ip });
      return invalid();
    }
    if (!appsRepo.verifyApiSecret(app, apiSecret)) {
      logger.warn('Publish ditolak: api_secret salah', { ip: req.ip, appId: app.app_id });
      return invalid();
    }

    req.appId = app.app_id;
    req.tenant = app; // row app (kalau handler butuh)
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { authenticatePublisher };
