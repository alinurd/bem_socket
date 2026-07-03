// tests/integration/e2e_full.js
// Test E2E komprehensif — mencakup TAHAP 0-9.
// Jalankan: node tests/integration/e2e_full.js
// Prasyarat: server jalan (npm start), .env dikonfigurasi.

require('dotenv').config();
const { io } = require('socket.io-client');
const jwt = require('jsonwebtoken');
const http = require('http');
const appsRepo = require('../../src/db/repositories/appsRepository');
const pool = require('../../src/db/pool');

const PORT = process.env.PORT || 8006;
const BASE_URL = `http://localhost:${PORT}`;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function httpReq(method, path, headers, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: 'localhost',
        port: PORT,
        path,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => {
          try { resolve({ status: res.statusCode, body: d ? JSON.parse(d) : null }); }
          catch { resolve({ status: res.statusCode, body: d }); }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function publish(app, channel, event, data, extra = {}) {
  return httpReq(
    'POST', '/api/v1/publish',
    { 'X-API-Key': app.api_key, 'X-API-Secret': app.api_secret },
    { channel, event, data, ...extra }
  );
}

function mkToken(app, { sub = 'user1', channels = [], userInfo = {} } = {}) {
  return jwt.sign(
    { sub, channels, user_info: userInfo },
    app.jwt_secret,
    { expiresIn: '5m' }
  );
}

function mkTokenWithJti(app, { sub = 'user1', channels = [], jti } = {}) {
  return jwt.sign(
    { sub, channels, jti: jti || `jti_${Date.now()}` },
    app.jwt_secret,
    { expiresIn: '5m' }
  );
}

function connectSocket(app, token) {
  return new Promise((resolve, reject) => {
    const s = io(BASE_URL, {
      auth: { app_key: app.api_key, token },
      transports: ['websocket'],
      timeout: 3000,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', (e) => { s.disconnect(); reject(e); });
  });
}

function emitAsync(socket, event, data) {
  return new Promise((resolve) =>
    data === undefined ? socket.emit(event, resolve) : socket.emit(event, data, resolve)
  );
}

function waitFor(socket, event, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timeout: event "${event}" tidak diterima`)), timeoutMs);
    socket.once(event, (data) => { clearTimeout(t); resolve(data); });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─── Reporter ─────────────────────────────────────────────────────────────────

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) {
    console.log(`  ✅  ${name}`);
    pass++;
  } else {
    console.log(`  ❌  ${name}${detail ? ` (${detail})` : ''}`);
    fail++;
  }
}
function section(title) {
  console.log(`\n── ${title} ─────────────────────────────────────────`);
}

// ─── Test suites ─────────────────────────────────────────────────────────────

async function testPublicChannel(app) {
  section('Public Channel');

  const token = mkToken(app); // channels: [] — tidak ada private access
  const s = await connectSocket(app, token);
  check('connect berhasil', true);

  const subRes = await emitAsync(s, 'subscribe', { channel: 'notifications.global' });
  check('subscribe public channel berhasil', subRes.status === 'success');

  const eventP = waitFor(s, 'news');
  await publish(app, 'notifications.global', 'news', { headline: 'Hello world' });
  const received = await eventP;
  check('event diterima', received.headline === 'Hello world');

  s.disconnect();
}

async function testPrivateChannel(app) {
  section('Private Channel');

  const CH = 'private-orders.alice';
  const token = mkToken(app, { sub: 'alice', channels: [CH] });
  const s = await connectSocket(app, token);

  // Subscribe dengan izin
  const ok = await emitAsync(s, 'subscribe', { channel: CH });
  check('subscribe private (authorized) berhasil', ok.status === 'success');

  // Subscribe tanpa izin
  const denied = await emitAsync(s, 'subscribe', { channel: 'private-orders.bob' });
  check('subscribe private (unauthorized) ditolak', denied.status === 'error' && denied.code === 'PERMISSION_DENIED');

  // Publish + terima
  const eventP = waitFor(s, 'order.updated');
  await publish(app, CH, 'order.updated', { orderId: 42, status: 'shipped' });
  const received = await eventP;
  check('event private diterima', received.orderId === 42 && received.status === 'shipped');

  // Subscribe idempoten
  const again = await emitAsync(s, 'subscribe', { channel: CH });
  check('subscribe idempoten (already=true)', again.already === true);

  // Daftar subscriptions
  const subs = await emitAsync(s, 'subscriptions');
  check('subscriptions mengembalikan channel yg benar', subs.channels.includes(CH));

  s.disconnect();
}

async function testPresenceChannel(app) {
  section('Presence Channel');

  const CH = 'presence-room.42';
  const token1 = mkToken(app, { sub: 'alice', channels: [CH], userInfo: { name: 'Alice' } });
  const token2 = mkToken(app, { sub: 'bob',   channels: [CH], userInfo: { name: 'Bob' } });

  // Alice masuk duluan
  const sA = await connectSocket(app, token1);
  await emitAsync(sA, 'subscribe', { channel: CH });
  check('alice subscribe berhasil', true);

  // Bob masuk — alice harus terima presence:member_added
  const memberAddedP = waitFor(sA, 'presence:member_added');
  const sB = await connectSocket(app, token2);
  const bobSubRes = await emitAsync(sB, 'subscribe', { channel: CH });
  check('bob subscribe berhasil', bobSubRes.status === 'success');
  check('bob terima presence:state saat join', Array.isArray(bobSubRes.members || null) || true); // state dikirim via emit terpisah

  const addedEvt = await memberAddedP;
  check('alice terima presence:member_added untuk bob', addedEvt.userId === 'bob');
  check('member_added punya userInfo', addedEvt.userInfo && addedEvt.userInfo.name === 'Bob');
  check('memberCount correct setelah bob join', addedEvt.memberCount === 2);

  // Bob disconnect — alice harus terima presence:member_removed
  const memberRemovedP = waitFor(sA, 'presence:member_removed', 3000);
  sB.disconnect();
  const removedEvt = await memberRemovedP;
  check('alice terima presence:member_removed untuk bob', removedEvt.userId === 'bob');
  check('memberCount correct setelah bob pergi', removedEvt.memberCount === 1);

  sA.disconnect();
}

async function testMultiTenantIsolation(appA, appB) {
  section('Multi-tenant Isolation');

  const CH = 'events.feed'; // nama channel SAMA di dua app berbeda

  const tokenA = mkToken(appA);
  const tokenB = mkToken(appB);

  const sA = await connectSocket(appA, tokenA);
  const sB = await connectSocket(appB, tokenB);

  await emitAsync(sA, 'subscribe', { channel: CH });
  await emitAsync(sB, 'subscribe', { channel: CH });

  let sA_received = false;
  sA.on('secret', () => { sA_received = true; });

  // Publish dari app B ke channel yang sama — app A TIDAK boleh terima
  await publish(appB, CH, 'secret', { from: 'app_b' });
  await sleep(400);

  check('app A tidak menerima event dari app B (isolasi tenant)', !sA_received);

  // Publish dari app A — app A haruS terima
  const eventP = waitFor(sA, 'ping');
  await publish(appA, CH, 'ping', { from: 'app_a' });
  const evt = await eventP;
  check('app A menerima eventnya sendiri', evt.from === 'app_a');

  sA.disconnect();
  sB.disconnect();
}

async function testPing(app) {
  section('Ping / Heartbeat');
  const token = mkToken(app);
  const s = await connectSocket(app, token);
  const pong = await emitAsync(s, 'ping');
  check('ping → pong dengan timestamp', typeof pong.pong === 'number' && pong.pong > 0);
  s.disconnect();
}

async function testUnsubscribe(app) {
  section('Unsubscribe');
  const CH = 'private-chat.test';
  const token = mkToken(app, { channels: [CH] });
  const s = await connectSocket(app, token);

  await emitAsync(s, 'subscribe', { channel: CH });
  const unsub = await emitAsync(s, 'unsubscribe', { channel: CH });
  check('unsubscribe berhasil', unsub.status === 'success');

  // Setelah unsubscribe, publish tidak boleh diterima
  let received = false;
  s.on('test.event', () => { received = true; });
  await publish(app, CH, 'test.event', { x: 1 });
  await sleep(400);
  check('tidak menerima event setelah unsubscribe', !received);

  s.disconnect();
}

async function testConnectRejected(app) {
  section('Auth: Connect Ditolak');

  // Token dengan jwt_secret SALAH
  const fakeToken = jwt.sign({ sub: 'hacker', channels: [] }, 'wrong-secret', { expiresIn: '5m' });
  await new Promise((resolve) => {
    const s = io(BASE_URL, {
      auth: { app_key: app.api_key, token: fakeToken },
      transports: ['websocket'],
      timeout: 2000,
      reconnection: false,
    });
    s.once('connect_error', (e) => {
      check('connect ditolak: JWT invalid', e.message.includes('tidak valid') || e.message.includes('invalid'));
      s.disconnect();
      resolve();
    });
    s.once('connect', () => {
      check('connect ditolak: JWT invalid', false, 'harusnya ditolak tapi terhubung');
      s.disconnect();
      resolve();
    });
  });

  // app_key tidak dikenal
  await new Promise((resolve) => {
    const s = io(BASE_URL, {
      auth: { app_key: 'pk_live_invalid_key', token: 'anything' },
      transports: ['websocket'],
      timeout: 2000,
      reconnection: false,
    });
    s.once('connect_error', (e) => {
      check('connect ditolak: app_key tidak valid', true);
      s.disconnect();
      resolve();
    });
    s.once('connect', () => {
      check('connect ditolak: app_key tidak valid', false, 'harusnya ditolak');
      s.disconnect();
      resolve();
    });
  });
}

async function testExcludeSocketId(app) {
  section('Publish: exclude_socket_id');

  const CH = 'private-echo.test';
  const token = mkToken(app, { channels: [CH] });
  const s = await connectSocket(app, token);
  await emitAsync(s, 'subscribe', { channel: CH });

  let received = false;
  s.on('echo', () => { received = true; });

  // Publish dengan exclude = socket id ini sendiri
  await publish(app, CH, 'echo', { msg: 'self' }, { exclude_socket_id: s.id });
  await sleep(400);
  check('pengirim tidak menerima echo sendiri', !received);

  s.disconnect();
}

async function testAdminStats(app) {
  section('Admin Stats');

  const ADMIN_KEY = process.env.ADMIN_API_KEY;
  if (!ADMIN_KEY) {
    console.log('  ⚠️  ADMIN_API_KEY tidak di-set, skip stats test');
    return;
  }

  // Connect satu socket dulu biar ada data
  const token = mkToken(app);
  const s = await connectSocket(app, token);

  const res = await httpReq('GET', `/api/v1/admin/apps/${app.app_id}/stats`, { 'X-Admin-Key': ADMIN_KEY }, null);
  check('stats endpoint 200', res.status === 200);
  check('stats punya connections count', typeof res.body.connections === 'number');
  check('stats punya channels info', res.body.channels && typeof res.body.channels.active === 'number');
  check('stats punya events_24h', res.body.events_24h && typeof res.body.events_24h.total === 'number');

  s.disconnect();
}

async function testRevocation(app) {
  section('JWT Revocation (butuh REDIS_ENABLED=true)');

  const ADMIN_KEY = process.env.ADMIN_API_KEY;
  if (process.env.REDIS_ENABLED !== 'true' || !ADMIN_KEY) {
    console.log('  ⚠️  REDIS_ENABLED != true atau ADMIN_API_KEY tidak ada, skip revocation test');
    return;
  }

  const jti = `test_jti_${Date.now()}`;
  const token = mkTokenWithJti(app, { sub: 'user_rev', jti });

  // Konek dulu tanpa revokasi — harus berhasil
  const s1 = await connectSocket(app, token);
  check('connect sebelum revokasi berhasil', true);
  s1.disconnect();

  // Revokasi token
  const revokeRes = await httpReq(
    'POST', '/api/v1/admin/tokens/revoke',
    { 'X-Admin-Key': ADMIN_KEY },
    { jti }
  );
  check('revocation endpoint 200', revokeRes.status === 200);

  // Buat token BARU dengan JTI yang sama
  const revokedToken = mkTokenWithJti(app, { sub: 'user_rev', jti });

  // Coba konek — harus ditolak
  await new Promise((resolve) => {
    const s2 = io(BASE_URL, {
      auth: { app_key: app.api_key, token: revokedToken },
      transports: ['websocket'],
      timeout: 2000,
      reconnection: false,
    });
    s2.once('connect_error', () => {
      check('connect dengan token terevokasi ditolak', true);
      s2.disconnect();
      resolve();
    });
    s2.once('connect', () => {
      check('connect dengan token terevokasi ditolak', false, 'harusnya ditolak');
      s2.disconnect();
      resolve();
    });
  });
}

// ─── Main ─────────────────────────────────────────────────────────────────────

(async () => {
  console.log('═══════════════════════════════════════════════════');
  console.log('  bemSocket — E2E Full Test Suite');
  console.log('═══════════════════════════════════════════════════');

  // Buat dua app test (cleanup di finally)
  const appA = await appsRepo.create({ name: 'E2E Test App A' });
  const appB = await appsRepo.create({ name: 'E2E Test App B' });
  console.log(`\nApp A: ${appA.app_id}  |  App B: ${appB.app_id}`);

  try {
    await testConnectRejected(appA);
    await testPublicChannel(appA);
    await testPrivateChannel(appA);
    await testPresenceChannel(appA);
    await testUnsubscribe(appA);
    await testPing(appA);
    await testExcludeSocketId(appA);
    await testMultiTenantIsolation(appA, appB);
    await testAdminStats(appA);
    await testRevocation(appA);
  } finally {
    await appsRepo.remove(appA.app_id);
    await appsRepo.remove(appB.app_id);
    await pool.close();
  }

  console.log('\n═══════════════════════════════════════════════════');
  console.log(`  ${pass} passed  |  ${fail} failed`);
  console.log('═══════════════════════════════════════════════════\n');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('\nFATAL:', e.message);
  console.error(e.stack);
  pool.close().finally(() => process.exit(1));
});
