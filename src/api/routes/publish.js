// src/api/routes/publish.js
// Endpoint POST /publish — terima event dari server aplikasi, broadcast ke subscriber.
// GENERIK & MULTI-TENANT. RT tidak peduli isi payload (dumb pipe).
//
// Body:
//   channel        : string         (publish ke 1 channel), ATAU
//   channels       : string[]       (publish ke banyak channel sekaligus)
//   event          : string         (nama event bebas)
//   data           : object|array   (payload JSON bebas)
//   exclude_socket_id? : string     (jangan kirim ke socket ini — hindari echo ke pengirim)

const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { authenticatePublisher } = require('../middleware/auth');
const { isValidChannelName, namespaced } = require('../../services/channels');
const limits = require('../../services/limits');
const logger = require('../../services/logger');
const eventLogRepo = require('../../db/repositories/eventLogRepository');

const router = express.Router();

/**
 * Normalisasi & validasi request publish (generik).
 * @returns {{valid:boolean, error?:string, channels?:string[], event?:string, data?:any, excludeSocketId?:string}}
 */
function parsePublish(body, maxPayloadBytes) {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'body harus JSON object' };
  }

  // channel(s): terima single `channel` atau array `channels`
  let channels;
  if (Array.isArray(body.channels)) {
    channels = body.channels;
  } else if (typeof body.channel === 'string') {
    channels = [body.channel];
  } else {
    return { valid: false, error: 'channel (string) atau channels (array) diperlukan' };
  }

  if (channels.length === 0) {
    return { valid: false, error: 'minimal 1 channel' };
  }
  if (channels.length > limits.MAX_CHANNELS_PER_PUBLISH) {
    return { valid: false, error: `maksimal ${limits.MAX_CHANNELS_PER_PUBLISH} channel per publish` };
  }
  for (const ch of channels) {
    if (!isValidChannelName(ch)) {
      return { valid: false, error: `channel tidak valid: ${ch}` };
    }
  }
  // buang duplikat
  channels = [...new Set(channels)];

  // event
  if (!body.event || typeof body.event !== 'string') {
    return { valid: false, error: 'event diperlukan dan harus string' };
  }
  if (body.event.length > limits.MAX_EVENT_LEN) {
    return { valid: false, error: `event maksimal ${limits.MAX_EVENT_LEN} karakter` };
  }

  // data: JSON bebas
  if (body.data === undefined || body.data === null || typeof body.data !== 'object') {
    return { valid: false, error: 'data diperlukan dan harus object/array' };
  }
  const dataBytes = Buffer.byteLength(JSON.stringify(body.data), 'utf8');
  if (dataBytes > maxPayloadBytes) {
    return { valid: false, error: `data maksimal ${maxPayloadBytes} byte` };
  }

  // exclude_socket_id (opsional)
  const excludeSocketId =
    typeof body.exclude_socket_id === 'string' ? body.exclude_socket_id : null;

  return { valid: true, channels, event: body.event, data: body.data, excludeSocketId };
}

/** Hitung berapa subscriber yang benar-benar menerima (exclude diperhitungkan). */
function countDelivered(io, room, excludeSocketId) {
  const members = io.sockets.adapter.rooms.get(room);
  if (!members) return 0;
  if (excludeSocketId && members.has(excludeSocketId)) return members.size - 1;
  return members.size;
}

function createPublishRouter(io) {
  router.post('/publish', authenticatePublisher, (req, res) => {
    const startTime = Date.now();

    const maxPayload = limits.maxPayloadBytes(req.tenant && req.tenant.settings);
    const parsed = parsePublish(req.body, maxPayload);
    if (!parsed.valid) {
      logger.warn('Invalid publish format', { error: parsed.error, appId: req.appId });
      return res.status(400).json({
        status: 'error',
        error: parsed.error,
        code: 'VALIDATION_ERROR',
      });
    }

    const { channels, event, data, excludeSocketId } = parsed;
    const eventId = `evt_${uuidv4()}`;

    // Broadcast ke tiap channel (di-namespace per tenant). Data diteruskan apa adanya.
    const results = [];
    let totalDelivered = 0;
    for (const channel of channels) {
      const room = namespaced(req.appId, channel);
      let emitter = io.to(room);
      if (excludeSocketId) emitter = emitter.except(excludeSocketId);
      emitter.emit(event, data);

      const delivered = countDelivered(io, room, excludeSocketId);
      totalDelivered += delivered;
      results.push({ channel, delivered_to: delivered });

      // Audit log (fire-and-forget)
      eventLogRepo
        .insert(req.appId, channel, event, delivered)
        .catch((err) => logger.warn('event_log.insert gagal', { error: err.message }));
    }

    const latencyMs = Date.now() - startTime;
    logger.info('Event published', {
      event_id: eventId,
      appId: req.appId,
      event,
      channels: channels.length,
      delivered_to: totalDelivered,
      latency_ms: latencyMs,
    });

    res.json({
      status: 'success',
      event_id: eventId,
      event,
      results,
      total_delivered: totalDelivered,
      latency_ms: latencyMs,
    });
  });

  return router;
}

module.exports = createPublishRouter;
