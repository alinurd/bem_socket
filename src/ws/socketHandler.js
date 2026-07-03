// src/ws/socketHandler.js
// WebSocket handler MULTI-TENANT + capability-based.
//
// Connect: client kirim { app_key, token }.
//   1. lookup app via app_key (harus active)
//   2. verify capability JWT pakai jwt_secret PER-APP (alg sesuai app.jwt_alg)
//   3. ekstrak sub / channels / user_info
// Subscribe/Publish: channel di-namespace internal "app_id:channel" (isolasi tenant).

const jwt = require('jsonwebtoken');
const logger = require('../services/logger');
const appsRepo = require('../db/repositories/appsRepository');
const { isValidChannelName, classifyChannel, canSubscribe, namespaced } = require('../services/channels');
const limits = require('../services/limits');
const presence = require('../services/presenceStore');
const revocation = require('../services/revocation');
const connectionsRepo = require('../db/repositories/connectionsRepository');

/**
 * Middleware auth Socket.io (async — query DB untuk app).
 */
async function authenticateSocket(socket, next) {
  const { app_key: appKey, token } = socket.handshake.auth || {};

  if (!appKey || !token) {
    return next(new Error('app_key dan token diperlukan'));
  }

  try {
    // 1. lookup tenant
    const app = await appsRepo.findByApiKey(appKey);
    if (!app || app.status !== 'active') {
      logger.warn('Connect ditolak: app tidak valid/nonaktif', { socketId: socket.id });
      return next(new Error('app_key tidak valid'));
    }

    // 2. verify capability JWT pakai kunci per-app + algoritma yang ditetapkan app
    const verificationKey = appsRepo.getJwtVerificationKey(app);
    const decoded = jwt.verify(token, verificationKey, { algorithms: [app.jwt_alg] });

    // 3. Cek revocation list (jika Redis aktif dan token punya jti)
    if (decoded.jti && await revocation.isRevoked(decoded.jti)) {
      logger.warn('Connect ditolak: token direvokasi', { socketId: socket.id, jti: decoded.jti });
      return next(new Error('Token telah direvokasi'));
    }

    // 4. simpan konteks tenant + user di socket
    socket.appId = app.app_id;
    socket.appSettings = app.settings || {};
    socket.userId = decoded.sub || decoded.user_id;
    socket.channels = Array.isArray(decoded.channels) ? decoded.channels : [];
    socket.userInfo = decoded.user_info || {};
    socket.tokenJti = decoded.jti || null;
    socket.subscribedChannels = new Set(); // channel (nama asli) yang sedang di-subscribe

    logger.info('Socket authenticated', {
      socketId: socket.id,
      appId: socket.appId,
      userId: socket.userId,
      allowedChannels: socket.channels.length,
    });

    next();
  } catch (err) {
    logger.warn('Connect ditolak: JWT invalid', {
      socketId: socket.id,
      error: err.message,
    });
    next(new Error('Token tidak valid atau kadaluarsa'));
  }
}

/**
 * Setup event handlers untuk satu socket.
 */
function handleConnection(socket, io) {
  logger.info('Client connected', {
    socketId: socket.id,
    appId: socket.appId,
    userId: socket.userId,
  });

  // Catat ke DB (fire-and-forget — jangan block handler)
  connectionsRepo
    .add(socket.appId, socket.id, socket.userId)
    .catch((err) => logger.warn('connections.add gagal', { error: err.message }));

  // ===== SUBSCRIBE =====
  socket.on('subscribe', async (data, callback) => {
    const { channel } = data || {};

    if (!channel || !isValidChannelName(channel)) {
      const error = { status: 'error', error: 'channel tidak valid', code: 'INVALID_CHANNEL' };
      if (callback) callback(error);
      return socket.emit('subscribe:error', error);
    }

    // Idempoten: sudah subscribe → langsung sukses, tanpa proses ulang
    if (socket.subscribedChannels.has(channel)) {
      const response = { status: 'success', channel, already: true };
      if (callback) callback(response);
      return;
    }

    // Otorisasi: public -> izinkan; private/presence -> harus ada di capability token
    if (!canSubscribe(channel, socket.channels)) {
      logger.warn('Subscribe denied', {
        socketId: socket.id,
        appId: socket.appId,
        userId: socket.userId,
        channel,
      });
      const error = {
        status: 'error',
        error: 'Tidak punya akses ke channel ini',
        code: 'PERMISSION_DENIED',
      };
      if (callback) callback(error);
      return socket.emit('subscribe:error', error);
    }

    // Batas jumlah channel per koneksi (per-app, bisa di-override via settings)
    const maxChannels = limits.maxChannelsPerConnection(socket.appSettings);
    if (socket.subscribedChannels.size >= maxChannels) {
      const error = {
        status: 'error',
        error: `Maksimal ${maxChannels} channel per koneksi`,
        code: 'CHANNEL_LIMIT_EXCEEDED',
      };
      if (callback) callback(error);
      return socket.emit('subscribe:error', error);
    }

    // Join room yang sudah di-namespace per tenant
    const ns = namespaced(socket.appId, channel);
    socket.join(ns);
    socket.subscribedChannels.add(channel);
    logger.info('Subscribed', {
      socketId: socket.id,
      appId: socket.appId,
      userId: socket.userId,
      channel,
    });

    // ── Presence: track member & kirim events ──
    if (classifyChannel(channel) === 'presence') {
      const { isFirstJoin, members } = await presence.join(ns, socket.userId, socket.id, socket.userInfo);

      // Kirim snapshot state ke subscriber baru
      socket.emit('presence:state', { channel, members });

      // Broadcast ke member lain jika ini join pertama user (bukan multi-tab)
      if (isFirstJoin) {
        socket.to(ns).emit('presence:member_added', {
          channel,
          userId: socket.userId,
          userInfo: socket.userInfo,
          memberCount: members.length,
        });
      }
    }

    const response = { status: 'success', channel };
    if (callback) callback(response);
    socket.emit('subscribe:ok', response);
  });

  // ===== UNSUBSCRIBE =====
  socket.on('unsubscribe', async (data, callback) => {
    const { channel } = data || {};
    if (!channel || !isValidChannelName(channel)) {
      const error = { status: 'error', error: 'channel tidak valid', code: 'INVALID_CHANNEL' };
      if (callback) callback(error);
      return;
    }

    const ns = namespaced(socket.appId, channel);
    socket.leave(ns);
    socket.subscribedChannels.delete(channel);
    logger.info('Unsubscribed', { socketId: socket.id, appId: socket.appId, channel });

    // ── Presence: cleanup member ──
    if (classifyChannel(channel) === 'presence') {
      const { wasLastSocket, members } = await presence.leave(ns, socket.userId, socket.id);
      if (wasLastSocket) {
        socket.to(ns).emit('presence:member_removed', {
          channel,
          userId: socket.userId,
          memberCount: members.length,
        });
      }
    }

    const response = { status: 'success', channel };
    if (callback) callback(response);
  });

  // ===== SUBSCRIPTIONS (daftar channel yang sedang di-subscribe) =====
  socket.on('subscriptions', (callback) => {
    if (callback) {
      callback({ status: 'success', channels: [...socket.subscribedChannels] });
    }
  });

  // ===== PING =====
  socket.on('ping', (callback) => {
    if (callback) callback({ pong: Date.now() });
  });

  // ===== DISCONNECT =====
  socket.on('disconnect', async (reason) => {
    const count = socket.subscribedChannels ? socket.subscribedChannels.size : 0;

    // ── Presence: cleanup semua channel presence yang di-subscribe socket ini ──
    if (socket.subscribedChannels) {
      for (const channel of socket.subscribedChannels) {
        if (classifyChannel(channel) === 'presence') {
          const ns = namespaced(socket.appId, channel);
          const { wasLastSocket, members } = await presence.leave(ns, socket.userId, socket.id);
          if (wasLastSocket) {
            socket.to(ns).emit('presence:member_removed', {
              channel,
              userId: socket.userId,
              memberCount: members.length,
            });
          }
        }
      }
      socket.subscribedChannels.clear();
    }

    // Hapus dari DB (fire-and-forget)
    connectionsRepo
      .remove(socket.id)
      .catch((err) => logger.warn('connections.remove gagal', { error: err.message }));

    logger.info('Client disconnected', {
      socketId: socket.id,
      appId: socket.appId,
      userId: socket.userId,
      channels: count,
      reason,
    });
  });

  // ===== ERROR =====
  socket.on('error', (error) => {
    logger.error('Socket error', { socketId: socket.id, error: error.message });
  });
}

async function setupSocketIO(io) {
  // Bersihkan sisa koneksi dari run sebelumnya (semua stale setelah restart)
  await connectionsRepo
    .clearAll()
    .catch((err) => logger.warn('connections.clearAll gagal', { error: err.message }));

  io.use(authenticateSocket);
  io.on('connection', (socket) => handleConnection(socket, io));
  logger.info('Socket.io server siap (multi-tenant)');
}

module.exports = { setupSocketIO };
