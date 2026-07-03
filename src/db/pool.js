// src/db/pool.js
// MySQL connection pool (mysql2/promise).
//
// Kenapa pool? Tanpa pool, tiap query buka koneksi baru lalu tutup → lambat.
// Dengan pool, ada N koneksi reusable yang dipinjam saat query lalu dikembalikan.

const mysql = require('mysql2/promise');
const config = require('../config/env');
const logger = require('../services/logger');

let pool = null;

/**
 * Ambil pool (singleton). Dibuat sekali, dipakai ulang.
 */
function getPool() {
  if (pool) return pool;

  const { host, port, user, database, password, connectionLimit } = config.db;
  if (!database) {
    throw new Error('Konfigurasi DB tidak lengkap: DB_NAME wajib di-set di .env');
  }

  pool = mysql.createPool({
    host,
    port,
    user,
    password,
    database,
    waitForConnections: true,
    connectionLimit,
    queueLimit: 0,
    charset: 'utf8mb4',
    namedPlaceholders: true, // izinkan query pakai :nama (dipakai repository)
  });

  logger.info('MySQL pool dibuat', { host, port, database, connectionLimit });
  return pool;
}

/**
 * Jalankan query. Pakai prepared statement (aman dari SQL injection).
 * @param {string} sql
 * @param {object|array} [params]
 * @returns {Promise<any>} rows
 */
async function query(sql, params) {
  const [rows] = await getPool().query(sql, params);
  return rows;
}

/**
 * Cek koneksi DB hidup (untuk health endpoint).
 */
async function ping() {
  const conn = await getPool().getConnection();
  try {
    await conn.ping();
    return true;
  } finally {
    conn.release();
  }
}

/**
 * Tutup pool dengan rapi (saat graceful shutdown).
 */
async function close() {
  if (pool) {
    await pool.end();
    pool = null;
    logger.info('MySQL pool ditutup');
  }
}

module.exports = { getPool, query, ping, close };
