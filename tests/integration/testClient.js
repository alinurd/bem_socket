// tests/integration/testClient.js
// Test client — simulasi browser yang connect & subscribe ke bemSocket.
// Cara pakai: node tests/integration/testClient.js <user> <channel>
//   contoh public  : node tests/integration/testClient.js alice prices.btc
//   contoh private : node tests/integration/testClient.js alice private-chat.alice_bob

require('dotenv').config();
const { io } = require('socket.io-client');
const jwt = require('jsonwebtoken');

const SERVER_URL = process.env.RT_URL || 'http://localhost:8006';
const APP_KEY = process.env.APP_KEY; // identitas tenant
const APP_JWT_SECRET = process.env.APP_JWT_SECRET; // secret sign JWT app ini

const USER_ID = process.argv[2] || 'alice';
const CHANNEL = process.argv[3] || 'private-chat.alice_bob';

// Capability JWT — di production ini diterbitkan backend aplikasi (sign pakai jwt_secret app).
// channels = daftar channel private/presence yang user ini boleh subscribe.
const token = jwt.sign(
  {
    sub: USER_ID,
    channels: [CHANNEL],
    user_info: { name: USER_ID },
  },
  APP_JWT_SECRET,
  { expiresIn: '15m' }
);

console.log('========================================');
console.log(`🔌 Connecting sebagai user: ${USER_ID}`);
console.log(`📡 Subscribe ke channel  : ${CHANNEL}`);
console.log('========================================\n');

const socket = io(SERVER_URL, {
  auth: { app_key: APP_KEY, token },
  transports: ['websocket'],
});

socket.on('connect', () => {
  console.log(`✅ Connected! Socket ID: ${socket.id}\n`);
  socket.emit('subscribe', { channel: CHANNEL }, (response) => {
    console.log('📬 Subscribe response:', response);
    console.log(`\n⏳ Menunggu event di channel ${CHANNEL}...\n`);
  });
});

socket.on('connect_error', (err) => {
  console.error('❌ Connection error:', err.message);
  process.exit(1);
});

socket.on('disconnect', (reason) => {
  console.log(`\n🔌 Disconnected: ${reason}`);
});

// Terima event 'message' — payload diteruskan apa adanya (JSON bebas).
socket.on('message', (data) => {
  console.log('🎉 EVENT DITERIMA (message):');
  console.log(JSON.stringify(data, null, 2));
  console.log('');
});

socket.on('subscribe:error', (err) => {
  console.error('❌ Subscribe error:', err);
});

process.on('SIGINT', () => {
  console.log('\n👋 Disconnecting...');
  socket.disconnect();
  process.exit(0);
});
