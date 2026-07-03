// src/services/presenceStore.js
// Presence store dengan dua backend:
//   - Redis  : aktif jika REDIS_ENABLED=true — mendukung multi-instance
//   - Memory : fallback single-instance (default)
//
// Interface sama (async) agar pemanggil tidak peduli backend mana yang aktif.
//
// Redis hash structure:
//   Key  : rt:presence:{namespacedChannel}
//   Field: {socketId}
//   Value: JSON { userId, userInfo }
//
// Multi-tab: satu userId bisa punya banyak socketId.
// isFirstJoin = true  → user ini belum ada sebelumnya → perlu broadcast member_added
// wasLastSocket = true → semua socket user sudah pergi → perlu broadcast member_removed

const redis = require('./redis');

// ─── In-memory backend ────────────────────────────────────────────────────────

const _mem = new Map(); // ns → Map<socketId, { userId, userInfo }>

function _memJoin(ns, userId, socketId, userInfo) {
  if (!_mem.has(ns)) _mem.set(ns, new Map());
  const sockets = _mem.get(ns);
  const isFirstJoin = ![...sockets.values()].some((v) => v.userId === userId);
  sockets.set(socketId, { userId, userInfo });
  return { isFirstJoin, members: _memSnapshot(ns) };
}

function _memLeave(ns, userId, socketId) {
  const sockets = _mem.get(ns);
  if (!sockets) return { wasLastSocket: false, members: [] };
  sockets.delete(socketId);
  if (sockets.size === 0) _mem.delete(ns);
  const wasLastSocket = !sockets || ![...sockets.values()].some((v) => v.userId === userId);
  return { wasLastSocket, members: _memSnapshot(ns) };
}

function _memSnapshot(ns) {
  const sockets = _mem.get(ns);
  if (!sockets) return [];
  const byUser = new Map();
  for (const { userId, userInfo } of sockets.values()) {
    if (!byUser.has(userId)) byUser.set(userId, { userId, userInfo });
  }
  return [...byUser.values()];
}

// ─── Redis backend ────────────────────────────────────────────────────────────

function _parseEntries(hgetallResult) {
  const byUser = new Map();
  for (const val of Object.values(hgetallResult || {})) {
    try {
      const { userId, userInfo } = JSON.parse(val);
      if (!byUser.has(userId)) byUser.set(userId, { userId, userInfo });
    } catch { /* skip entri corrupt */ }
  }
  return [...byUser.values()];
}

async function _redisJoin(client, ns, userId, socketId, userInfo) {
  const key = `rt:presence:${ns}`;
  const before = await client.hGetAll(key);
  const isFirstJoin = !Object.values(before).some((v) => {
    try { return JSON.parse(v).userId === userId; } catch { return false; }
  });
  await client.hSet(key, socketId, JSON.stringify({ userId, userInfo }));
  const after = await client.hGetAll(key);
  return { isFirstJoin, members: _parseEntries(after) };
}

async function _redisLeave(client, ns, userId, socketId) {
  const key = `rt:presence:${ns}`;
  await client.hDel(key, socketId);
  const remaining = await client.hGetAll(key);
  const wasLastSocket = !Object.values(remaining).some((v) => {
    try { return JSON.parse(v).userId === userId; } catch { return false; }
  });
  return { wasLastSocket, members: _parseEntries(remaining) };
}

async function _redisSnapshot(client, ns) {
  const entries = await client.hGetAll(`rt:presence:${ns}`);
  return _parseEntries(entries);
}

// ─── Public API ───────────────────────────────────────────────────────────────

async function join(ns, userId, socketId, userInfo) {
  const client = redis.getClient();
  return client
    ? _redisJoin(client, ns, userId, socketId, userInfo)
    : _memJoin(ns, userId, socketId, userInfo);
}

async function leave(ns, userId, socketId) {
  const client = redis.getClient();
  return client
    ? _redisLeave(client, ns, userId, socketId)
    : _memLeave(ns, userId, socketId);
}

async function snapshot(ns) {
  const client = redis.getClient();
  return client ? _redisSnapshot(client, ns) : _memSnapshot(ns);
}

module.exports = { join, leave, snapshot };
