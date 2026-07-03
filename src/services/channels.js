// src/services/channels.js
// Utility channel generik (bukan chat-specific).
// bemSocket hanya mengenal 3 TIPE channel berdasarkan PREFIX:
//   - public   : tanpa prefix khusus  -> cukup terautentikasi
//   - private- : butuh izin eksplisit di capability token
//   - presence-: butuh izin eksplisit + tracking member

// Nama channel: huruf/angka/titik/underscore/strip, maks 255 (samakan dgn kolom DB).
const CHANNEL_REGEX = /^[A-Za-z0-9._-]{1,255}$/;

const PRIVATE_PREFIX = 'private-';
const PRESENCE_PREFIX = 'presence-';

/**
 * Validasi format nama channel.
 * @param {string} channel
 * @returns {boolean}
 */
function isValidChannelName(channel) {
  return typeof channel === 'string' && CHANNEL_REGEX.test(channel);
}

/**
 * Klasifikasi channel berdasarkan prefix.
 * @param {string} channel
 * @returns {'public'|'private'|'presence'}
 */
function classifyChannel(channel) {
  if (channel.startsWith(PRESENCE_PREFIX)) return 'presence';
  if (channel.startsWith(PRIVATE_PREFIX)) return 'private';
  return 'public';
}

/**
 * Apakah channel butuh otorisasi eksplisit (private/presence)?
 * @param {string} channel
 * @returns {boolean}
 */
function requiresAuth(channel) {
  return classifyChannel(channel) !== 'public';
}

/**
 * Inti otorisasi subscribe (PLUGGABLE).
 * - public           -> izinkan (cukup terautentikasi)
 * - private/presence -> harus tercantum di daftar capability token
 *
 * NOTE: di masa depan, dukungan wildcard ditambahkan DI SINI saja,
 * tanpa mengubah pemanggil.
 *
 * @param {string} channel             channel yang diminta
 * @param {string[]} allowedChannels   claim "channels" dari JWT
 * @returns {boolean}
 */
function canSubscribe(channel, allowedChannels) {
  if (!requiresAuth(channel)) return true;
  return Array.isArray(allowedChannels) && allowedChannels.includes(channel);
}

/**
 * Namespace channel per-tenant: "app_id:channel".
 * Client TIDAK pernah lihat ini — hanya dipakai internal (socket.io room)
 * supaya channel antar app terisolasi total.
 * @param {string} appId
 * @param {string} channel
 * @returns {string}
 */
function namespaced(appId, channel) {
  return `${appId}:${channel}`;
}

/**
 * Kebalikan namespaced(): pecah "app_id:channel" jadi { appId, channel }.
 * Channel sendiri tidak boleh mengandung ':' (sudah dijamin CHANNEL_REGEX),
 * jadi split pada ':' pertama aman.
 * @param {string} room
 * @returns {{appId: string, channel: string}|null}
 */
function parseNamespaced(room) {
  const idx = room.indexOf(':');
  if (idx === -1) return null;
  return { appId: room.slice(0, idx), channel: room.slice(idx + 1) };
}

module.exports = {
  CHANNEL_REGEX,
  PRIVATE_PREFIX,
  PRESENCE_PREFIX,
  isValidChannelName,
  classifyChannel,
  requiresAuth,
  canSubscribe,
  namespaced,
  parseNamespaced,
};
