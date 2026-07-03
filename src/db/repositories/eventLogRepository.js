// src/db/repositories/eventLogRepository.js
// Audit trail publish events — metadata saja, TANPA isi payload (privasi + ukuran).
// Writes bersifat fire-and-forget (jangan block response publish).

const pool = require('../pool');

/** Catat satu event publish (satu baris per channel). */
async function insert(appId, channel, event, deliveredTo) {
  await pool.query(
    `INSERT INTO event_log (app_id, channel, event, delivered_to)
     VALUES (:app_id, :channel, :event, :delivered_to)`,
    { app_id: appId, channel, event, delivered_to: deliveredTo }
  );
}

/**
 * Statistik event untuk satu app dalam rentang waktu terakhir.
 * @param {string} appId
 * @param {number} hoursBack  berapa jam ke belakang (default 24)
 * @returns {{ total_events: number, total_delivered: number }}
 */
async function statsForApp(appId, hoursBack = 24) {
  // Hitung cutoff di JS agar kompatibel dengan prepared statement MySQL
  const since = new Date(Date.now() - hoursBack * 3600 * 1000);
  const rows = await pool.query(
    `SELECT
       COUNT(*)                       AS total_events,
       COALESCE(SUM(delivered_to), 0) AS total_delivered
     FROM event_log
     WHERE app_id = :app_id
       AND created_at >= :since`,
    { app_id: appId, since }
  );
  return {
    total_events: Number(rows[0].total_events),
    total_delivered: Number(rows[0].total_delivered),
  };
}

/** Event terbaru untuk satu app (untuk admin panel). */
async function recentForApp(appId, limit = 50) {
  return pool.query(
    `SELECT id, channel, event, delivered_to, created_at
     FROM event_log
     WHERE app_id = :app_id
     ORDER BY created_at DESC
     LIMIT :limit`,
    { app_id: appId, limit: Math.min(limit, 200) }
  );
}

module.exports = { insert, statsForApp, recentForApp };
