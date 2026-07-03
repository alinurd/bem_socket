# bemSocket — Realtime Infrastructure (Multi-tenant PaaS)

Layanan **realtime generik** berbasis Node.js + Socket.io, gaya Pusher/Ably.
bemSocket adalah **dumb pipe**: terima event → routing ke channel → broadcast ke subscriber.
Dia **tidak peduli isi data** — cocok untuk chat, chatbot, notifikasi, broadcast, dashboard realtime, dll.

> Roadmap lengkap & keputusan arsitektur ada di [`new.md`](./new.md).

## 🎯 Konsep Inti

- **Multi-tenant** — banyak aplikasi (apps) pakai satu bemSocket. Tiap app punya kredensial sendiri & channel-nya **terisolasi** (`app_id:channel` internal).
- **Capability JWT** — otorisasi channel dititipkan di dalam JWT (`channels` claim). RT verify token pakai `jwt_secret` per-app, **tanpa HTTP call** ke aplikasi.
- **3 tipe channel** (berdasarkan prefix):
  | Tipe | Prefix | Syarat subscribe |
  |---|---|---|
  | Public | (tanpa prefix) | cukup terautentikasi |
  | Private | `private-` | channel harus ada di claim `channels` |
  | Presence | `presence-` | sama + tracking member (TAHAP 7, belum) |

## 📋 Requirements

- Node.js 18+ (rekomendasi 20 LTS)
- MySQL 8+ (atau MariaDB 10.4+)

## 🚀 Setup

```bash
# 1. Install
npm install

# 2. Konfigurasi
cp .env.example .env
npm run gen:key          # generate ENCRYPTION_KEY, tempel ke .env
#   isi juga DB_USER/DB_PASSWORD dan ADMIN_API_KEY di .env

# 3. Migrasi database (auto-create DB + tabel)
npm run migrate

# 4. Buat app pertama (CATAT kredensial yang muncul — sekali saja!)
npm run seed -- "Nama App"

# 5. Jalankan server
npm start          # atau: npm run dev (auto-reload)
```

Server jalan di `http://localhost:8006`.

## 🔌 WebSocket API

**Connect** (client kirim `app_key` + capability JWT):
```javascript
const socket = io('http://localhost:8006', {
  auth: {
    app_key: 'pk_live_...',          // api_key app
    token: '<capability-jwt>',       // diterbitkan backend app, sign pakai jwt_secret app
  },
});
```

Contoh isi capability JWT (diterbitkan backend aplikasi):
```json
{
  "sub": "user_alice",
  "channels": ["private-chat.alice_bob", "presence-room.42"],
  "user_info": { "name": "Alice" },
  "exp": 1735689900
}
```

**Events:**
```javascript
// Subscribe
socket.emit('subscribe', { channel: 'private-chat.alice_bob' }, (res) => {});
// Unsubscribe
socket.emit('unsubscribe', { channel: 'private-chat.alice_bob' }, (res) => {});
// Lihat channel yang sedang di-subscribe
socket.emit('subscriptions', (res) => console.log(res.channels));
// Terima event (nama event bebas, payload apa adanya)
socket.on('message', (data) => console.log(data));
// Heartbeat
socket.emit('ping', (res) => console.log(res.pong));
```

## 📡 REST API

### `POST /api/v1/publish`
Header: `X-API-Key` + `X-API-Secret` (kredensial app).

```jsonc
// Publish ke 1 channel
{ "channel": "private-chat.alice_bob", "event": "message", "data": { "text": "Halo" } }

// Publish ke banyak channel sekaligus (maks 100)
{ "channels": ["c1", "c2"], "event": "order.updated", "data": { "id": 9 } }

// Hindari echo ke pengirim (mis. optimistic UI)
{ "channel": "c1", "event": "message", "data": {}, "exclude_socket_id": "<socket_id>" }
```
Response: `{ status, event_id, results: [{channel, delivered_to}], total_delivered }`.

### Admin — `/api/v1/admin/apps` (header `X-Admin-Key`)
| Method | Path | Fungsi |
|---|---|---|
| POST | `/admin/apps` | Buat app (return kredensial **sekali**) |
| GET | `/admin/apps` | Daftar apps (tanpa secret) |
| GET | `/admin/apps/:id` | Detail app |
| PATCH | `/admin/apps/:id` | Update `name`/`status`/`settings` |
| DELETE | `/admin/apps/:id` | Hapus app |

### `GET /api/v1/health`
Return status server + `db` (up/down) + jumlah `connections`.

## ⚙️ Per-app Settings (kolom `apps.settings`, JSON)
| Key | Default | Fungsi |
|---|---|---|
| `max_channels_per_connection` | 100 | Batas channel per koneksi WS |
| `max_payload_bytes` | 10240 | Batas ukuran `data` saat publish |

## 🔧 Environment Variables
| Variable | Wajib | Default | Keterangan |
|---|---|---|---|
| `PORT` | - | 8006 | Port server |
| `DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME` | - | localhost/3306/root//rt_service | Koneksi MySQL |
| `ENCRYPTION_KEY` | **Ya** | - | 32-byte hex; enkripsi `jwt_secret` app (`npm run gen:key`) |
| `ADMIN_API_KEY` | untuk admin | - | Proteksi endpoint admin |
| `CORS_ORIGIN` | - | localhost:3000 | Allowed origins |
| `LOG_LEVEL` | - | info | debug/info/warn/error |
| `REDIS_ENABLED` | - | false | `true` untuk aktifkan multi-instance mode + revocation |
| `REDIS_HOST/REDIS_PORT` | - | localhost/6379 | Koneksi Redis |
| `REDIS_PASSWORD` | - | - | Password Redis (opsional) |

## 🗂️ Struktur Project
```
src/
├── index.js                       # entry point
├── config/env.js                  # config loader
├── db/
│   ├── pool.js                    # MySQL connection pool
│   ├── schema.sql                 # skema tabel
│   ├── migrate.js / seed.js       # migrasi & seed
│   └── repositories/appsRepository.js
├── api/
│   ├── middleware/{auth,adminAuth,errorHandler}.js
│   └── routes/{health,publish,admin}.js
├── ws/socketHandler.js            # WebSocket multi-tenant
└── services/{logger,crypto,channels,limits}.js
tests/integration/                 # test client/publisher + smoke tests
```

## 🧪 Test

### E2E Full (otomatis)
```bash
npm start          # Terminal 1: jalankan server
npm run test:e2e   # Terminal 2: jalankan semua test
```
Mencakup: public/private/presence channel, multi-tenant isolation, auth rejection, exclude_socket_id, stats, revocation (jika Redis aktif).

### Manual (interaktif)
```bash
npm start
# Terminal 2 (subscribe):
node tests/integration/testClient.js alice private-chat.alice_bob
# Terminal 3 (publish):
node tests/integration/testPublisher.js private-chat.alice_bob message '{"text":"Halo!"}'
```
> Test membaca `APP_KEY`, `APP_API_SECRET`, `APP_JWT_SECRET` dari `.env`.

### SDK Client
```bash
node sdk/example.js   # contoh integrasi lengkap
```

## 🚦 Status Roadmap
- [x] TAHAP 0–6 — generik, schema, repo, multi-tenant auth, channel logic, publish
- [x] TAHAP 7 — Presence channels
- [x] TAHAP 8 — Connection tracking + event_log + monitoring
- [x] TAHAP 9 — Redis (scaling multi-instance + revocation)
- [x] TAHAP 10 — End-to-end testing + SDK client

## 📚 Dokumentasi

| Dokumen | Keterangan |
|---|---|
| [`docs/DOCUMENTATION.md`](./docs/DOCUMENTATION.md) | **Dokumentasi lengkap** — cara kerja, semua use case, semua platform |
| [`docs/integration.md`](./docs/integration.md) | Panduan integrasi singkat per platform |

Panduan lengkap integrasi per platform: [`docs/integration.md`](./docs/integration.md)

| Platform | Peran | Panduan |
|---|---|---|
| **PHP** | Backend — publish event + terbitkan JWT | [Lihat →](./docs/integration.md#3-php-pure) |
| **Laravel** | Backend — Service class + Observer + Job | [Lihat →](./docs/integration.md#4-laravel) |
| **React** | Frontend — hooks + komponen | [Lihat →](./docs/integration.md#2-react) |
| **JavaScript** | Frontend/Backend — socket.io-client + fetch | [Lihat →](./docs/integration.md#1-javascript-browser--nodejs) |

## 📝 License
MIT
