// src/api/middleware/adminAuth.js
// Proteksi endpoint admin dengan header X-Admin-Key == ADMIN_API_KEY.

const crypto = require('crypto');
const config = require('../../config/env');
const logger = require('../../services/logger');

/** Bandingkan string secara constant-time (anti timing attack). */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireAdmin(req, res, next) {
  if (!config.adminApiKey) {
    logger.error('ADMIN_API_KEY belum di-set di .env');
    return res.status(500).json({
      status: 'error',
      error: 'Server belum dikonfigurasi (ADMIN_API_KEY)',
      code: 'ADMIN_NOT_CONFIGURED',
    });
  }

  const key = req.headers['x-admin-key'];
  if (!key || !safeEqual(key, config.adminApiKey)) {
    logger.warn('Akses admin ditolak', { ip: req.ip, path: req.path });
    return res.status(401).json({
      status: 'error',
      error: 'X-Admin-Key tidak valid',
      code: 'ADMIN_UNAUTHORIZED',
    });
  }

  next();
}

module.exports = { requireAdmin };
