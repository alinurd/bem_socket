// src/api/routes/admin.js
// Endpoint admin untuk kelola apps (tenant) + monitoring. Diproteksi X-Admin-Key.
//
//   POST   /admin/apps                  buat app (return kredensial SEKALI)
//   GET    /admin/apps                  daftar apps (tanpa secret)
//   GET    /admin/apps/:appId           detail app (tanpa secret)
//   PATCH  /admin/apps/:appId           update name/status/settings
//   DELETE /admin/apps/:appId           hapus app
//   GET    /admin/apps/:appId/stats     statistik koneksi + event per app
//   GET    /admin/stats                 ringkasan global semua app

const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const { requireAdmin } = require('../middleware/adminAuth');
const appsRepo = require('../../db/repositories/appsRepository');
const cryptoSvc = require('../../services/crypto');
const pool = require('../../db/pool');
const connectionsRepo = require('../../db/repositories/connectionsRepository');
const eventLogRepo = require('../../db/repositories/eventLogRepository');
const revocation = require('../../services/revocation');
const presence = require('../../services/presenceStore');
const { classifyChannel, namespaced } = require('../../services/channels');
const logger = require('../../services/logger');

/** Bungkus async handler supaya error diteruskan ke error handler Express. */
const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Ambil daftar channel aktif milik satu app dari Socket.io rooms (in-memory). */
function getActiveChannels(io, appId) {
  const prefix = `${appId}:`;
  const channels = [];
  for (const room of io.sockets.adapter.rooms.keys()) {
    if (room.startsWith(prefix)) channels.push(room.slice(prefix.length));
  }
  return channels;
}

function createAdminRouter(io) {
  const router = express.Router();

  // Semua route admin butuh X-Admin-Key
  router.use('/admin', requireAdmin);

  // ---- CREATE ----
  router.post(
    '/admin/apps',
    asyncH(async (req, res) => {
      const { name, app_id, jwt_secret, jwt_alg, settings } = req.body || {};
      if (!name) {
        return res.status(400).json({
          status: 'error',
          error: 'name diperlukan',
          code: 'VALIDATION_ERROR',
        });
      }

      const created = await appsRepo.create({ name, app_id, jwt_secret, jwt_alg, settings });
      logger.info('App dibuat', { app_id: created.app_id, name: created.name });

      res.status(201).json({
        status: 'success',
        message:
          'SIMPAN kredensial ini SEKARANG — api_secret & jwt_secret tidak bisa dilihat lagi.',
        app: created,
      });
    })
  );

  // ---- LIST ----
  router.get(
    '/admin/apps',
    asyncH(async (req, res) => {
      const apps = await appsRepo.list({
        limit: req.query.limit,
        offset: req.query.offset,
      });
      res.json({ status: 'success', count: apps.length, apps });
    })
  );

  // ---- GET ONE ----
  router.get(
    '/admin/apps/:appId',
    asyncH(async (req, res) => {
      const app = await appsRepo.findById(req.params.appId);
      if (!app) {
        return res
          .status(404)
          .json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });
      }
      res.json({ status: 'success', app: appsRepo.toPublic(app) });
    })
  );

  // ---- UPDATE ----
  router.patch(
    '/admin/apps/:appId',
    asyncH(async (req, res) => {
      const existing = await appsRepo.findById(req.params.appId);
      if (!existing) {
        return res
          .status(404)
          .json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });
      }
      const { name, status, settings } = req.body || {};
      const updated = await appsRepo.update(req.params.appId, { name, status, settings });
      logger.info('App diupdate', { app_id: req.params.appId });
      res.json({ status: 'success', app: appsRepo.toPublic(updated) });
    })
  );

  // ---- DELETE ----
  router.delete(
    '/admin/apps/:appId',
    asyncH(async (req, res) => {
      const ok = await appsRepo.remove(req.params.appId);
      if (!ok) {
        return res
          .status(404)
          .json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });
      }
      logger.info('App dihapus', { app_id: req.params.appId });
      res.json({ status: 'success', message: 'App dihapus' });
    })
  );

  // ---- STATS PER APP ----
  router.get(
    '/admin/apps/:appId/stats',
    asyncH(async (req, res) => {
      const app = await appsRepo.findById(req.params.appId);
      if (!app) {
        return res
          .status(404)
          .json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });
      }

      const [connections, eventStats, channels] = await Promise.all([
        connectionsRepo.countByApp(req.params.appId),
        eventLogRepo.statsForApp(req.params.appId, 24),
        Promise.resolve(getActiveChannels(io, req.params.appId)),
      ]);

      res.json({
        status: 'success',
        app_id: req.params.appId,
        name: app.name,
        connections,
        channels: {
          active: channels.length,
          list: channels,
        },
        events_24h: {
          total: eventStats.total_events,
          delivered: eventStats.total_delivered,
        },
      });
    })
  );

  // ---- GLOBAL STATS ----
  router.get(
    '/admin/stats',
    asyncH(async (req, res) => {
      const apps = await appsRepo.list({ limit: 200 });

      const perApp = await Promise.all(
        apps.map(async (app) => {
          const [connections, eventStats] = await Promise.all([
            connectionsRepo.countByApp(app.app_id),
            eventLogRepo.statsForApp(app.app_id, 24),
          ]);
          const channels = getActiveChannels(io, app.app_id);
          return {
            app_id: app.app_id,
            name: app.name,
            status: app.status,
            connections,
            active_channels: channels.length,
            events_24h: eventStats.total_events,
          };
        })
      );

      const totalConnections = perApp.reduce((s, a) => s + a.connections, 0);
      const totalChannels = perApp.reduce((s, a) => s + a.active_channels, 0);

      res.json({
        status: 'success',
        total_connections: totalConnections,
        total_active_channels: totalChannels,
        app_count: apps.length,
        apps: perApp,
      });
    })
  );

  // ---- CONNECTIONS PER APP ----
  // GET /admin/apps/:appId/connections — siapa saja yang sedang online
  router.get(
    '/admin/apps/:appId/connections',
    asyncH(async (req, res) => {
      const app = await appsRepo.findById(req.params.appId);
      if (!app) return res.status(404).json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });

      const connections = await connectionsRepo.listByApp(req.params.appId);
      res.json({
        status: 'success',
        app_id: req.params.appId,
        count: connections.length,
        connections,
      });
    })
  );

  // ---- CHANNELS PER APP (dengan presence members) ----
  // GET /admin/apps/:appId/channels
  router.get(
    '/admin/apps/:appId/channels',
    asyncH(async (req, res) => {
      const app = await appsRepo.findById(req.params.appId);
      if (!app) return res.status(404).json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });

      const channelNames = getActiveChannels(io, req.params.appId);
      const channels = await Promise.all(
        channelNames.map(async (ch) => {
          const ns = namespaced(req.params.appId, ch);
          const room = io.sockets.adapter.rooms.get(ns);
          const type = classifyChannel(ch);
          const members = type === 'presence' ? await presence.snapshot(ns) : null;
          return {
            channel: ch,
            type,
            subscriber_count: room ? room.size : 0,
            members,
          };
        })
      );

      // Urutkan: presence dulu, lalu private, lalu public
      const order = { presence: 0, private: 1, public: 2 };
      channels.sort((a, b) => (order[a.type] ?? 3) - (order[b.type] ?? 3));

      res.json({ status: 'success', app_id: req.params.appId, count: channels.length, channels });
    })
  );

  // ---- RECENT EVENTS PER APP ----
  // GET /admin/apps/:appId/events?limit=50
  router.get(
    '/admin/apps/:appId/events',
    asyncH(async (req, res) => {
      const app = await appsRepo.findById(req.params.appId);
      if (!app) return res.status(404).json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });

      const limit = Math.min(parseInt(req.query.limit) || 50, 200);
      const events = await eventLogRepo.recentForApp(req.params.appId, limit);
      res.json({ status: 'success', app_id: req.params.appId, count: events.length, events });
    })
  );

  // ---- ROTATE JWT SECRET ----
  // POST /admin/apps/:appId/rotate-jwt-secret
  router.post(
    '/admin/apps/:appId/rotate-jwt-secret',
    asyncH(async (req, res) => {
      const app = await appsRepo.findById(req.params.appId);
      if (!app) return res.status(404).json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });
      if (app.jwt_alg === 'RS256') {
        return res.status(400).json({ status: 'error', error: 'RS256 pakai public key eksternal, tidak bisa di-rotate dari sini', code: 'UNSUPPORTED' });
      }

      const newSecret    = crypto.randomBytes(32).toString('hex');
      const newSecretEnc = cryptoSvc.encrypt(newSecret);

      await pool.query(
        'UPDATE apps SET jwt_secret_enc = :enc WHERE app_id = :app_id',
        { enc: newSecretEnc, app_id: app.app_id }
      );

      logger.warn('JWT secret dirotasi', { app_id: app.app_id });
      res.json({
        status:     'success',
        jwt_secret: newSecret,
        warning:    'Semua token lama tidak valid. Simpan jwt_secret ini SEKARANG — tidak bisa dilihat lagi.',
      });
    })
  );

  // ---- ROTATE API SECRET ----
  // POST /admin/apps/:appId/rotate-api-secret
  router.post(
    '/admin/apps/:appId/rotate-api-secret',
    asyncH(async (req, res) => {
      const app = await appsRepo.findById(req.params.appId);
      if (!app) return res.status(404).json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });

      const newSecret     = cryptoSvc.generateApiSecret();
      const newSecretHash = cryptoSvc.hashSecret(newSecret);

      await pool.query(
        'UPDATE apps SET api_secret_hash = :hash WHERE app_id = :app_id',
        { hash: newSecretHash, app_id: app.app_id }
      );

      logger.warn('API secret dirotasi', { app_id: app.app_id });
      res.json({
        status:     'success',
        api_secret: newSecret,
        warning:    'API secret lama tidak valid. Simpan SEKARANG — tidak bisa dilihat lagi.',
      });
    })
  );

  // ---- GENERATE TEST TOKEN ----
  // POST /admin/apps/:appId/tokens
  // Body: { userId, channels, userInfo, ttlMinutes }
  router.post(
    '/admin/apps/:appId/tokens',
    asyncH(async (req, res) => {
      const app = await appsRepo.findById(req.params.appId);
      if (!app) return res.status(404).json({ status: 'error', error: 'App tidak ditemukan', code: 'NOT_FOUND' });

      const { userId = 'test_user', channels = [], userInfo = {}, ttlMinutes = 60 } = req.body || {};
      const jwtSecret = appsRepo.getJwtVerificationKey(app);
      const now = Math.floor(Date.now() / 1000);
      const ttl = Math.min(Math.max(1, parseInt(ttlMinutes) || 60), 1440); // max 24h

      const payload = {
        sub:       String(userId),
        channels:  Array.isArray(channels) ? channels : [],
        user_info: typeof userInfo === 'object' ? userInfo : {},
        iat:       now,
        exp:       now + ttl * 60,
        jti:       `admin_${Date.now()}`,
      };

      const token = jwt.sign(payload, jwtSecret, { algorithm: app.jwt_alg || 'HS256' });

      logger.info('Test token digenerate', { app_id: app.app_id, userId, ttlMinutes: ttl });
      res.json({ status: 'success', token, payload, api_key: app.api_key });
    })
  );

  // ---- TOKEN REVOCATION ----
  // POST /admin/tokens/revoke  body: { jti, exp? }
  router.post(
    '/admin/tokens/revoke',
    asyncH(async (req, res) => {
      const { jti, exp } = req.body || {};
      if (!jti || typeof jti !== 'string') {
        return res.status(400).json({
          status: 'error',
          error: 'jti diperlukan dan harus string',
          code: 'VALIDATION_ERROR',
        });
      }
      await revocation.revoke(jti, exp);
      logger.info('Token direvokasi', { jti });
      res.json({ status: 'success', message: `Token ${jti} direvokasi` });
    })
  );

  return router;
}

module.exports = createAdminRouter;
