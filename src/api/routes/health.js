// src/api/routes/health.js
// Health check — untuk monitoring/uptime probe.

const express = require('express');
const pool = require('../../db/pool');

/**
 * Factory: butuh io untuk menghitung jumlah koneksi aktif.
 */
function createHealthRouter(io) {
  const router = express.Router();

  router.get('/health', async (req, res) => {
    // Cek koneksi DB
    let db = 'up';
    try {
      await pool.ping();
    } catch (err) {
      db = 'down';
    }

    const healthy = db === 'up';
    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'healthy' : 'degraded',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      connections: io.engine ? io.engine.clientsCount : 0,
      db,
    });
  });

  return router;
}

module.exports = createHealthRouter;
