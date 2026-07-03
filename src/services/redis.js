// src/services/redis.js
// Redis client singleton.
// Diaktifkan hanya jika REDIS_ENABLED=true.
// Membuat DUA koneksi: pub (baca/tulis umum) + sub (khusus Socket.io adapter).

const { createClient } = require('redis');
const config = require('../config/env');
const logger = require('./logger');

let _pub = null;
let _sub = null;

/**
 * Konek ke Redis. Dipanggil sekali saat startup.
 * Kalau REDIS_ENABLED=false, langsung return tanpa error.
 * @returns {Promise<{pub, sub}|null>}
 */
async function connect() {
  if (!config.redisEnabled) {
    logger.info('Redis dinonaktifkan (REDIS_ENABLED != true) — mode single-instance');
    return null;
  }

  const opts = {
    socket: { host: config.redis.host, port: config.redis.port, reconnectStrategy: (n) => Math.min(n * 100, 3000) },
    password: config.redis.password || undefined,
    database: config.redis.db,
  };

  _pub = createClient(opts);
  _sub = _pub.duplicate();

  _pub.on('error', (err) => logger.error('Redis pub error', { error: err.message }));
  _sub.on('error', (err) => logger.error('Redis sub error', { error: err.message }));

  await Promise.all([_pub.connect(), _sub.connect()]);
  logger.info('Redis connected', { host: config.redis.host, port: config.redis.port });

  return { pub: _pub, sub: _sub };
}

/** Client untuk baca/tulis (presence, revocation). */
function getClient() {
  return _pub;
}

/** Dua klien untuk Socket.io adapter. */
function getAdapterClients() {
  return _pub && _sub ? { pub: _pub, sub: _sub } : null;
}

/** Tutup semua koneksi saat graceful shutdown. */
async function close() {
  if (_pub) { await _pub.quit().catch(() => {}); _pub = null; }
  if (_sub) { await _sub.quit().catch(() => {}); _sub = null; }
  logger.info('Redis closed');
}

module.exports = { connect, getClient, getAdapterClients, close };
