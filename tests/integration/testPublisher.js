// tests/integration/testPublisher.js
// Test publisher — simulasi server aplikasi publish event ke bemSocket.
// Cara pakai: node tests/integration/testPublisher.js <channel> <event> "<json-data>"
//   contoh: node tests/integration/testPublisher.js private-chat.alice_bob message '{"text":"Halo Bob!","sender":"alice"}'

require('dotenv').config();
const http = require('http');

const SERVER_URL = new URL(process.env.RT_URL || 'http://localhost:8006');
const API_KEY = process.env.APP_KEY; // api_key tenant
const API_SECRET = process.env.APP_API_SECRET; // api_secret tenant

const CHANNEL = process.argv[2] || 'private-chat.alice_bob';
const EVENT = process.argv[3] || 'message';
// data = JSON bebas. RT tidak peduli isinya.
const DATA = process.argv[4]
  ? JSON.parse(process.argv[4])
  : { text: 'Halo dari publisher!', sender: 'alice', ts: Date.now() };

const payload = JSON.stringify({ channel: CHANNEL, event: EVENT, data: DATA });

const options = {
  hostname: SERVER_URL.hostname,
  port: SERVER_URL.port || 80,
  path: '/api/v1/publish',
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-API-Key': API_KEY,
    'X-API-Secret': API_SECRET,
    'Content-Length': Buffer.byteLength(payload),
  },
};

console.log('========================================');
console.log('📤 Publishing event...');
console.log(`   Channel: ${CHANNEL}`);
console.log(`   Event  : ${EVENT}`);
console.log(`   Data   : ${JSON.stringify(DATA)}`);
console.log('========================================\n');

const req = http.request(options, (res) => {
  let data = '';
  res.on('data', (chunk) => (data += chunk));
  res.on('end', () => {
    const response = JSON.parse(data);
    console.log('✅ Response dari bemSocket:');
    console.log(JSON.stringify(response, null, 2));

    if (response.delivered_to === 0) {
      console.log('\n⚠️  delivered_to=0 — tidak ada subscriber.');
      console.log('   Pastikan testClient.js sudah jalan & subscribe ke channel sama.');
    } else {
      console.log(`\n🎉 Event diterima oleh ${response.delivered_to} client!`);
    }
  });
});

req.on('error', (err) => {
  console.error('❌ Error:', err.message);
  console.error('   Pastikan bemSocket sudah jalan (npm start)');
});

req.write(payload);
req.end();
