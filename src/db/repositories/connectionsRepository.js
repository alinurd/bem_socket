// src/db/repositories/connectionsRepository.js
// Tracking koneksi WebSocket aktif ke tabel `connections`.
// Tujuan: monitoring & dashboard — bukan auth.
// Writes bersifat fire-and-forget (jangan block koneksi WS).

const pool = require('../pool');

/** Catat koneksi baru. */
async function add(appId, socketId, userId) {
  await pool.query(
    `INSERT INTO connections (app_id, socket_id, user_id)
     VALUES (:app_id, :socket_id, :user_id)`,
    { app_id: appId, socket_id: socketId, user_id: userId || null }
  );
}

/** Hapus koneksi saat disconnect. */
async function remove(socketId) {
  await pool.query('DELETE FROM connections WHERE socket_id = :socket_id', {
    socket_id: socketId,
  });
}

/** Hitung koneksi aktif untuk satu app. */
async function countByApp(appId) {
  const rows = await pool.query(
    'SELECT COUNT(*) AS cnt FROM connections WHERE app_id = :app_id',
    { app_id: appId }
  );
  return Number(rows[0].cnt);
}

/**
 * Hapus semua entri connections.
 * Dipanggil saat server startup: entri lama sudah tidak valid setelah restart.
 */
async function clearAll() {
  await pool.query('DELETE FROM connections');
}

/** Daftar koneksi aktif untuk satu app (untuk admin panel). */
async function listByApp(appId) {
  return pool.query(
    `SELECT socket_id, user_id, connected_at
     FROM connections
     WHERE app_id = :app_id
     ORDER BY connected_at DESC`,
    { app_id: appId }
  );
}

module.exports = { add, remove, countByApp, clearAll, listByApp };
