// src/services/limits.js
// Batas/limit yang bisa di-override per-app lewat kolom apps.settings (JSON).
// Contoh settings: { "max_channels_per_connection": 50, "max_payload_bytes": 20480 }

const DEFAULTS = {
  maxChannelsPerConnection: 100,
  maxPayloadBytes: 10 * 1024, // 10 KB
};

// Batas global (tidak per-app) — jaga-jaga abuse.
const MAX_CHANNELS_PER_PUBLISH = 100;
const MAX_EVENT_LEN = 128;

/** Ambil angka dari settings, fallback ke default kalau tidak valid/absen. */
function numSetting(settings, key, fallback) {
  const v = settings && settings[key];
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function maxChannelsPerConnection(settings) {
  return numSetting(settings, 'max_channels_per_connection', DEFAULTS.maxChannelsPerConnection);
}

function maxPayloadBytes(settings) {
  return numSetting(settings, 'max_payload_bytes', DEFAULTS.maxPayloadBytes);
}

module.exports = {
  DEFAULTS,
  MAX_CHANNELS_PER_PUBLISH,
  MAX_EVENT_LEN,
  maxChannelsPerConnection,
  maxPayloadBytes,
};
