// src/services/revocation.js
// JWT revocation via Redis.
// Key pattern: rt:revoked:{jti} → '1' dengan TTL = sisa lifetime token.
// Jika Redis tidak aktif, semua check langsung return false (tidak diblokir).

const redis = require('./redis');

const KEY_PREFIX = 'rt:revoked:';
const DEFAULT_TTL_SEC = 86400; // 24 jam fallback jika exp tidak diketahui

/**
 * Cek apakah JTI sudah direvokasi.
 * @param {string|undefined} jti
 * @returns {Promise<boolean>}
 */
async function isRevoked(jti) {
  if (!jti) return false;
  const client = redis.getClient();
  if (!client) return false;
  const val = await client.get(`${KEY_PREFIX}${jti}`);
  return val !== null;
}

/**
 * Revokasi sebuah token berdasarkan JTI.
 * @param {string} jti
 * @param {number|undefined} expTimestamp  Unix timestamp kapan token expire (dari claim `exp`)
 */
async function revoke(jti, expTimestamp) {
  const client = redis.getClient();
  if (!client) throw new Error('Revocation membutuhkan Redis (REDIS_ENABLED=true)');

  // TTL = sisa waktu hingga token expire, min 1 detik
  const ttl = expTimestamp
    ? Math.max(1, Math.floor(expTimestamp - Date.now() / 1000))
    : DEFAULT_TTL_SEC;

  await client.set(`${KEY_PREFIX}${jti}`, '1', { EX: ttl });
}

module.exports = { isRevoked, revoke };
