// Test TAHAP 5 & 6: subscriptions, idempoten, multi-channel, exclude, limit, health.
require('dotenv').config();
const { io } = require('socket.io-client');
const jwt = require('jsonwebtoken');
const http = require('http');
const repo = require('../../src/db/repositories/appsRepository');
const pool = require('../../src/db/pool');

const PORT = process.env.PORT || 8099;
const A_KEY = process.env.APP_KEY;
const A_SECRET = process.env.APP_API_SECRET;
const A_JWT = process.env.APP_JWT_SECRET;

function httpReq(method, path, headers, body) {
  return new Promise((resolve) => {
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
        res.on('end', () => resolve({ status: res.statusCode, body: d ? JSON.parse(d) : null }));
      }
    );
    if (payload) req.write(payload);
    req.end();
  });
}

function publish(body) {
  return httpReq('POST', '/api/v1/publish', { 'X-API-Key': A_KEY, 'X-API-Secret': A_SECRET }, body);
}

function connect(appKey, jwtSecret, channels) {
  return new Promise((resolve, reject) => {
    const token = jwt.sign({ sub: 'u', channels, user_info: {} }, jwtSecret, { expiresIn: '5m' });
    const s = io(`http://localhost:${PORT}`, { auth: { app_key: appKey, token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(e));
  });
}
const emitAsync = (s, ev, data) =>
  new Promise((r) => (data === undefined ? s.emit(ev, r) : s.emit(ev, data, r)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const check = (name, ok) => { console.log(`${ok ? '✅' : '❌'} ${name}`); ok ? pass++ : fail++; };

(async () => {
  const C1 = 'private-room.1';
  const C2 = 'private-room.2';

  // ---- TAHAP 5 ----
  const s = await connect(A_KEY, A_JWT, [C1, C2]);
  let got = [];
  s.on('message', (d) => got.push(d));

  await emitAsync(s, 'subscribe', { channel: C1 });
  await emitAsync(s, 'subscribe', { channel: C2 });

  const subs = await emitAsync(s, 'subscriptions');
  check('subscriptions event mengembalikan 2 channel', subs.channels.length === 2 && subs.channels.includes(C1));

  const again = await emitAsync(s, 'subscribe', { channel: C1 });
  check('subscribe idempoten (already=true)', again.already === true);

  // ---- TAHAP 6: multi-channel publish ----
  got = [];
  const multi = await publish({ channels: [C1, C2], event: 'message', data: { x: 1 } });
  await sleep(300);
  check('multi-channel publish: 2 results', multi.body.results.length === 2);
  check('multi-channel publish: total_delivered=2', multi.body.total_delivered === 2);
  check('multi-channel publish: client terima 2 event', got.length === 2);

  // ---- TAHAP 6: exclude_socket_id ----
  got = [];
  const excl = await publish({ channel: C1, event: 'message', data: { y: 2 }, exclude_socket_id: s.id });
  await sleep(300);
  check('exclude_socket_id: delivered_to=0', excl.body.total_delivered === 0);
  check('exclude_socket_id: pengirim tidak terima echo', got.length === 0);

  s.disconnect();

  // ---- TAHAP 5: channel limit per koneksi (per-app settings) ----
  const B = await repo.create({ name: 'Limit App', settings: { max_channels_per_connection: 2 } });
  const sb = await connect(B.api_key, B.jwt_secret, ['private-a', 'private-b', 'private-c']);
  const r1 = await emitAsync(sb, 'subscribe', { channel: 'private-a' });
  const r2 = await emitAsync(sb, 'subscribe', { channel: 'private-b' });
  const r3 = await emitAsync(sb, 'subscribe', { channel: 'private-c' });
  check('channel limit: 2 pertama sukses', r1.status === 'success' && r2.status === 'success');
  check('channel limit: ke-3 ditolak (CHANNEL_LIMIT_EXCEEDED)', r3.code === 'CHANNEL_LIMIT_EXCEEDED');
  sb.disconnect();
  await repo.remove(B.app_id);

  // ---- Health ----
  const health = await httpReq('GET', '/api/v1/health', {}, null);
  check('health: status healthy & db up', health.body.status === 'healthy' && health.body.db === 'up');
  check('health: connections numeric', typeof health.body.connections === 'number');

  await pool.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
