// Test TAHAP 4: isolasi tenant + penolakan auth.
require('dotenv').config();
const { io } = require('socket.io-client');
const jwt = require('jsonwebtoken');
const http = require('http');
const repo = require('../../src/db/repositories/appsRepository');
const pool = require('../../src/db/pool');

const PORT = process.env.PORT || 8099;
const CHANNEL = 'private-iso.room';

const A_KEY = process.env.APP_KEY;
const A_SECRET = process.env.APP_API_SECRET;
const A_JWT = process.env.APP_JWT_SECRET;

function publish({ apiKey, apiSecret, channel, data }) {
  return new Promise((resolve) => {
    const payload = JSON.stringify({ channel, event: 'message', data });
    const req = http.request(
      {
        hostname: 'localhost',
        port: PORT,
        path: '/api/v1/publish',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': apiKey,
          'X-API-Secret': apiSecret,
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => resolve({ status: res.statusCode, body: d ? JSON.parse(d) : null }));
      }
    );
    req.write(payload);
    req.end();
  });
}

function connect(appKey, jwtSecret, channels) {
  return new Promise((resolve, reject) => {
    const token = jwt.sign({ sub: 'u', channels, user_info: {} }, jwtSecret, {
      expiresIn: '5m',
    });
    const s = io(`http://localhost:${PORT}`, {
      auth: { app_key: appKey, token },
      transports: ['websocket'],
    });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(e));
  });
}

let pass = 0;
let fail = 0;
const check = (name, ok) => {
  console.log(`${ok ? '✅' : '❌'} ${name}`);
  ok ? pass++ : fail++;
};

(async () => {
  // Buat app B
  const B = await repo.create({ name: 'Tenant B (test)' });

  // Subscriber app A ke CHANNEL
  const sA = await connect(A_KEY, A_JWT, [CHANNEL]);
  let received = 0;
  sA.on('message', () => received++);
  await new Promise((r) => sA.emit('subscribe', { channel: CHANNEL }, r));

  // 1. Publish dari app B ke channel NAMA SAMA -> A tidak boleh terima
  const pubB = await publish({
    apiKey: B.api_key,
    apiSecret: B.api_secret,
    channel: CHANNEL,
    data: { from: 'B' },
  });
  await new Promise((r) => setTimeout(r, 300));
  check('Isolasi tenant: publish app B tidak sampai ke app A', received === 0 && pubB.body.delivered_to === 0);

  // 2. Publish dari app A ke channel sama -> A terima
  const pubA = await publish({
    apiKey: A_KEY,
    apiSecret: A_SECRET,
    channel: CHANNEL,
    data: { from: 'A' },
  });
  await new Promise((r) => setTimeout(r, 300));
  check('Delivery dalam tenant sama: app A terima event app A', received === 1 && pubA.body.delivered_to === 1);

  // 3. Publish dengan api_secret salah -> 401
  const badSecret = await publish({
    apiKey: A_KEY,
    apiSecret: 'sk_live_salah',
    channel: CHANNEL,
    data: {},
  });
  check('Publish dgn api_secret salah ditolak (401)', badSecret.status === 401);

  // 4. Connect dengan app_key tidak dikenal -> ditolak
  let connectRejected = false;
  try {
    await connect('pk_live_tidakada', A_JWT, []);
  } catch (e) {
    connectRejected = true;
  }
  check('Connect dgn app_key tidak dikenal ditolak', connectRejected);

  // 5. Connect app A tapi JWT di-sign secret app lain (B) -> ditolak
  let wrongJwtRejected = false;
  try {
    await connect(A_KEY, B.jwt_secret, [CHANNEL]);
  } catch (e) {
    wrongJwtRejected = true;
  }
  check('Connect app A dgn JWT di-sign secret app B ditolak', wrongJwtRejected);

  // cleanup
  sA.disconnect();
  await repo.remove(B.app_id);
  await pool.close();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
