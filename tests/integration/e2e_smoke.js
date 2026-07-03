// Smoke test E2E (TAHAP 0): connect -> subscribe private -> publish -> terima.
require('dotenv').config();
const { io } = require('socket.io-client');
const jwt = require('jsonwebtoken');
const http = require('http');

const PORT = process.env.PORT || 8006;
const CHANNEL = 'private-smoke.room';
const token = jwt.sign(
  { sub: 'tester', channels: [CHANNEL], user_info: { name: 'tester' } },
  process.env.APP_JWT_SECRET,
  { expiresIn: '5m' }
);

function publish() {
  const payload = JSON.stringify({
    channel: CHANNEL,
    event: 'message',
    data: { hello: 'world', n: 42 },
  });
  const req = http.request(
    {
      hostname: 'localhost',
      port: PORT,
      path: '/api/v1/publish',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': process.env.APP_KEY,
        'X-API-Secret': process.env.APP_API_SECRET,
        'Content-Length': Buffer.byteLength(payload),
      },
    },
    (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => console.log('publish resp:', d));
    }
  );
  req.write(payload);
  req.end();
}

const socket = io(`http://localhost:${PORT}`, {
  auth: { app_key: process.env.APP_KEY, token },
  transports: ['websocket'],
});

socket.on('connect', () => {
  socket.emit('subscribe', { channel: CHANNEL }, (resp) => {
    console.log('subscribe resp:', JSON.stringify(resp));
    if (resp.status !== 'success') {
      console.error('FAIL: subscribe ditolak');
      process.exit(1);
    }
    setTimeout(publish, 200);
  });
});

socket.on('message', (data) => {
  console.log('message diterima:', JSON.stringify(data));
  if (data.hello === 'world' && data.n === 42) {
    console.log('✅ E2E PASS');
    process.exit(0);
  } else {
    console.error('FAIL: payload tidak cocok');
    process.exit(1);
  }
});

socket.on('connect_error', (e) => {
  console.error('FAIL connect_error:', e.message);
  process.exit(1);
});

setTimeout(() => {
  console.error('FAIL: timeout, tidak menerima message');
  process.exit(1);
}, 5000);
