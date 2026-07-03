// sdk/example.js
// Contoh integrasi lengkap bemSocket dari sisi aplikasi klien.
// Jalankan: node sdk/example.js  (server harus jalan, .env dikonfigurasi)

require('dotenv').config();
const jwt = require('jsonwebtoken');
const RTClient = require('./rt-client');

// ─── 1. Backend app terbitkan capability token ────────────────────────────────
// Dalam aplikasi nyata, ini dilakukan di server-side (bukan di browser/client).
// Token diberikan ke client setelah autentikasi user di aplikasi Anda.

const userId = 'user_alice';
const allowedChannels = [
  'private-orders.alice',
  'presence-room.42',
];

const token = jwt.sign(
  {
    sub: userId,
    channels: allowedChannels,
    user_info: { name: 'Alice', avatar: 'https://example.com/alice.png' },
  },
  process.env.APP_JWT_SECRET, // jwt_secret milik app Anda (dari seed/create app)
  { expiresIn: '15m' }        // TTL pendek untuk keamanan
);

// ─── 2. Buat dan konfigurasi client ──────────────────────────────────────────

const client = new RTClient('http://localhost:8006', {
  appKey: process.env.APP_KEY,  // api_key app (publik)
  token,
});

// Daftarkan event handlers sebelum connect (opsional — bisa setelah connect juga)
client
  .on('order.updated', (data) => {
    console.log('[order.updated]', JSON.stringify(data));
  })
  .on('order.cancelled', (data) => {
    console.log('[order.cancelled]', JSON.stringify(data));
  })
  .on('presence:member_added', ({ channel, userId: uid, userInfo, memberCount }) => {
    console.log(`[presence] ${uid} (${userInfo.name}) bergabung ke ${channel} — total: ${memberCount}`);
  })
  .on('presence:member_removed', ({ channel, userId: uid, memberCount }) => {
    console.log(`[presence] ${uid} pergi dari ${channel} — total: ${memberCount}`);
  })
  .on('presence:state', ({ channel, members }) => {
    console.log(`[presence:state] ${channel} — ${members.length} member sekarang:`,
      members.map((m) => m.userInfo.name || m.userId).join(', ') || '(kosong)'
    );
  });

// ─── 3. Connect + subscribe ───────────────────────────────────────────────────

(async () => {
  try {
    await client.connect();
    console.log(`Terhubung ke bemSocket. Socket ID: ${client.socketId}`);

    // Subscribe ke private channel
    await client.subscribe('private-orders.alice');
    console.log('Subscribed: private-orders.alice');

    // Subscribe ke presence channel
    await client.subscribe('presence-room.42');
    console.log('Subscribed: presence-room.42');

    // Cek daftar subscriptions
    const subs = await client.subscriptions();
    console.log('Subscriptions aktif:', subs);

    console.log('\nMenunggu event realtime... (Ctrl+C untuk keluar)\n');

    // ─── Simulasi unsubscribe setelah 30 detik ────────────────────────────
    setTimeout(async () => {
      console.log('\nUnsubscribe dari presence-room.42...');
      await client.unsubscribe('presence-room.42');
      console.log('Unsubscribed.');
    }, 30_000);

  } catch (err) {
    console.error('Gagal terhubung:', err.message);
    process.exit(1);
  }
})();

// Tangani Ctrl+C
process.on('SIGINT', () => {
  console.log('\nMemutus koneksi...');
  client.disconnect();
  process.exit(0);
});
