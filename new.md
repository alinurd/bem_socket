# bemSocket — Realtime PaaS (Pihak Ketiga)

> Revisi total dari dokumen lama. bemSocket **bukan chat app**, tapi **infrastruktur realtime generik** yang dipakai banyak aplikasi (multi-tenant), seperti Pusher / Ably.

---

## 🎯 Visi

Membangun layanan realtime **pihak ketiga** yang dipakai aplikasi lain lewat:
- **WebSocket** (client subscribe & terima event realtime)
- **REST API** (server aplikasi publish event)

bemSocket hanya mengurus **routing + broadcasting**. Dia **tidak tahu** isi/maksud data yang lewat — itu urusan aplikasi.

### Contoh use case (semua pakai mesin yang sama)
- **Chatbot** — bot publish balasan ke channel user
- **Chat B2B** — percakapan antar dua pihak (private channel)
- **Chat grup** — banyak peserta dalam satu channel
- **Broadcast** — pengumuman ke banyak subscriber sekaligus
- **Pusher-style events** — `order.updated`, `notification.new`, dll
- **Data realtime / dashboard** — metrik, harga, status live

Karena use case-nya beragam, **payload harus JSON bebas** dan **nama event bebas**. bemSocket tidak pernah memvalidasi makna isinya.

---

## 🧠 Prinsip Inti: Dumb Pipe

```
Aplikasi (punya business logic)          bemSocket (dumb pipe)
┌───────────────────────────┐            ┌──────────────────────┐
│ - Tahu siapa boleh apa     │  webhook? │ - TIDAK tahu apa-apa  │
│ - Terbitkan capability JWT │ ─ TIDAK ─ │ - Verify token        │
│ - Publish event via REST   │           │ - Routing + broadcast │
└───────────────────────────┘            └──────────────────────┘
```

Otorisasi **dititipkan di dalam JWT** (capability token). bemSocket **tidak** melakukan HTTP call ke aplikasi untuk tanya izin (beda dengan model webhook Pusher). Ini menghilangkan latency tambahan & ketergantungan uptime aplikasi.

> ⚠️ Catatan: file `flow_subscribe_private_channel.svg` (model webhook) sudah **TIDAK BERLAKU**. Diganti model capability JWT di bawah.

---

## 🏛️ Keputusan Arsitektur (Terkunci)

| Aspek | Keputusan |
|---|---|
| **Tenancy** | Multi-tenant. Channel di-namespace internal: `app_id:channel` |
| **Auth client** | Capability JWT. HS256 default, kolom `jwt_alg` untuk opsi RS256 nanti |
| **Otorisasi channel** | Daftar channel **eksplisit** di claim `channels`. Tanpa HTTP call. Matcher dibuat pluggable (siap wildcard nanti) |
| **Freshness** | TTL pendek (5–15 mnt) + `jti`. Revocation via Redis menyusul |
| **Tipe channel** | `public` (tanpa prefix), `private-`, `presence-` |
| **Presence** | Masuk scope |
| **Payload** | JSON generik — RT tidak peduli isi. Event name bebas |
| **Publish auth** | `api_key` + `api_secret` (di-hash) |
| **Storage** | `apps` di MySQL; `connections` in-memory dulu (Redis nanti); `event_log` opsional (audit/billing) |
| **DB driver** | `mysql2` + connection pool + pola Repository |

---

## 🔐 Model Autentikasi & Otorisasi

### Dua lapis berbeda
1. **Autentikasi (siapa kamu)** → JWT diverifikasi RT pakai kunci app.
2. **Otorisasi (boleh akses channel apa)** → daftar `channels` di dalam JWT.

### Alur penerbitan token (tanggung jawab aplikasi)
1. Aplikasi daftar ke RT → dapat `api_key`, `api_secret`, `jwt_secret`.
2. Saat user-nya mau konek realtime, **backend aplikasi** menerbitkan capability JWT:

```json
{
  "sub": "user_alice",
  "channels": [
    "private-chat.alice_bob",
    "presence-room.42",
    "notifications.alice"
  ],
  "user_info": { "name": "Alice", "avatar": "..." },
  "jti": "tok_abc123",
  "iat": 1735689000,
  "exp": 1735689900
}
```

- `sub` → user id
- `channels` → daftar channel yang user ini boleh subscribe (eksplisit)
- `user_info` → metadata untuk presence (dibagikan ke member lain di presence channel)
- `jti` → id token (untuk revocation nanti)
- `exp` → TTL pendek

3. Client konek ke RT membawa `app_key` + `token`.

### Yang dilakukan RT saat connect
1. Lookup app via `app_key` → ambil kunci verifikasi + `jwt_alg`.
2. Verify JWT → dapat `sub`, `channels`, `user_info`.
3. Simpan di socket: `appId`, `userId`, `channels`, `userInfo`.

### Yang dilakukan RT saat `subscribe`
```
channel diminta = "private-chat.alice_bob"
→ public?     (tanpa prefix private-/presence-)  → izinkan
→ private-/presence-?  → cek: ada di socket.channels?  → ya/tidak
→ namespace internal: "app_001:private-chat.alice_bob"
→ socket.join(namespacedChannel)
```
**Nol HTTP call.** Pengecekan murni baca memori.

### Catatan keamanan HS256
RT menyimpan `jwt_secret` (encrypted-at-rest, **bukan** di-hash, karena perlu untuk verify). Risiko: bila DB + kunci enkripsi bocor, token app bisa dipalsukan. Mitigasi: kolom `jwt_alg` memungkinkan app opt-in **RS256** (RT cuma simpan public key) tanpa ubah skema.

---

## 🗂️ Model Channel

| Tipe | Prefix | Auth subscribe | Contoh |
|---|---|---|---|
| Public | (tidak ada) | Tidak perlu (cukup terautentikasi) | `notifications.global`, `prices.btc` |
| Private | `private-` | Harus ada di claim `channels` | `private-chat.alice_bob` |
| Presence | `presence-` | Harus ada di claim `channels` + tracking member | `presence-room.42` |

- **Namespacing**: semua channel disimpan internal sebagai `app_id:channel` → isolasi antar tenant total.
- **Publish** hanya boleh ke channel milik app sendiri (di-namespace otomatis dari `api_key` publisher).

---

## 🗄️ Skema Database (MySQL)

### Tabel `apps` — registry tenant
```
app_id              VARCHAR  PK     -- "app_001"
name                VARCHAR         -- display name
api_key             VARCHAR  UNIQUE -- publik, untuk connect & publish
api_secret_hash     VARCHAR         -- hash dari api_secret (verify publisher)
jwt_secret_enc      TEXT            -- jwt secret, ENCRYPTED (HS256). Public key bila RS256
jwt_alg             VARCHAR  DEFAULT 'HS256'
settings            JSON            -- rate limit, fitur, dll
created_at          TIMESTAMP
updated_at          TIMESTAMP
```

### Tabel `connections` — tracking online (untuk presence & monitoring)
```
id            BIGINT  PK AUTO
app_id        VARCHAR FK
socket_id     VARCHAR
user_id       VARCHAR
connected_at  TIMESTAMP
```
> Catatan: di v1 single-instance, state aktif boleh di memori; tabel ini untuk audit/monitoring. Saat multi-instance, presence pindah ke Redis.

### Tabel `event_log` — audit trail (opsional, untuk billing/debug/analytics)
```
id            BIGINT  PK AUTO
app_id        VARCHAR FK
channel       VARCHAR
event         VARCHAR
delivered_to  INT
created_at    TIMESTAMP
```

---

## 🧱 Arsitektur Kode (pola Repository)

```
Route handler / WS handler
        │ panggil method
        ▼
Repository (AppsRepository, EventLogRepository)  ← semua SQL di sini
        │ uses
        ▼
MySQL Connection Pool (mysql2)
```
Manfaat: handler tidak tahu SQL; ganti DB cukup ubah repository; mudah di-mock saat test.

---

## 🗺️ Roadmap Pembangunan

```
✅ TAHAP 0: Refactor MVP → generik          ← buang asumsi chat
✅ TAHAP 1: Database schema & MySQL setup
✅ TAHAP 2: DB pool + config + repository + crypto helpers
✅ TAHAP 3: Apps registry (admin CRUD + seed app pertama)
✅ TAHAP 4: Multi-tenant auth (app_key lookup + capability JWT + namespacing)
✅ TAHAP 5: Channel logic (public/private/presence) + subscribe authorization
✅ TAHAP 6: Publish endpoint generik (multi-tenant)
✅ TAHAP 7: Presence channels (member list + join/leave events)
✅ TAHAP 8: Connections tracking + event_log + endpoint monitoring
✅ TAHAP 9: Redis pub/sub: scaling multi-instance + revocation + presence lintas-instance
✅ TAHAP 10: End-to-end testing + contoh SDK client
```

### Rincian per tahap

**TAHAP 0 — Refactor MVP jadi generik**
- `publish.js`: buang validasi chat-specific (`data.text`, `data.sender_id`). Validasi cukup: `channel` valid, `event` ada (string), ukuran payload wajar. Payload diteruskan apa adanya.
- `socketHandler.js`: buang `canSubscribeToChannel()` lama (yang tahu `direct.`/`support.`). Ganti basis prefix + claim.
- `env.js`: `JWT_SECRET`/`MISMASS_API_KEY` global akan digantikan kredensial per-app dari DB.

**TAHAP 1 — Schema**
- File `schema.sql` berisi tabel `apps`, `connections`, `event_log`.

**TAHAP 2 — Infra DB**
- Config loader (tambah kredensial MySQL).
- Connection pool `mysql2`.
- Migration script (jalankan `schema.sql`).
- Crypto helpers: hash/verify `api_secret`, encrypt/decrypt `jwt_secret`, generate `api_key`.

**TAHAP 3 — Apps registry**
- `AppsRepository`: `findByApiKey`, `findById`, `create`, `update`, `delete`.
- Endpoint admin (di-proteksi admin key) untuk CRUD apps.
- Seed script: bikin app pertama via CLI.

**TAHAP 4 — Multi-tenant auth**
- Saat connect: client kirim `app_key` + `token`. RT lookup app → verify JWT (sesuai `jwt_alg`) → ekstrak `userId`, `channels`, `userInfo`.
- Middleware publish: verify `api_key` + `api_secret` → tentukan `app_id`.
- Helper namespacing channel: `app_id:channel`.

**TAHAP 5 — Channel logic**
- Klasifikasi channel by prefix (public/private/presence).
- Otorisasi subscribe: public → izinkan; private/presence → cek di `socket.channels`.
- Matcher dibuat sebagai fungsi terpisah (siap wildcard di masa depan).

**TAHAP 6 — Publish generik**
- `POST /apps/:app/events` (atau `/publish`) — multi-tenant, payload JSON bebas, event name bebas.
- Broadcast ke `app_id:channel`, hitung `delivered_to`, (opsional) tulis `event_log`.

**TAHAP 7 — Presence**
- Saat join `presence-` channel: tambahkan member, broadcast `presence:member_added` ke channel.
- Saat leave/disconnect: broadcast `presence:member_removed`.
- Saat subscribe sukses: kirim snapshot daftar member sekarang (`presence:state`).
- Member info diambil dari `user_info` di JWT.

**TAHAP 8 — Tracking & monitoring**
- Catat connect/disconnect ke `connections`.
- Tulis `event_log` saat publish.
- Endpoint admin: jumlah koneksi per app, channel aktif, statistik.

**TAHAP 9 — Scaling (future)**
- Redis pub/sub adapter Socket.io (broadcast lintas instance).
- Presence lintas instance via Redis.
- Revocation list (`jti`) di Redis, dicek saat subscribe.

**TAHAP 10 — Testing & SDK**
- Test end-to-end: connect → subscribe public/private/presence → publish → terima.
- Contoh client SDK kecil untuk dokumentasi integrasi.

---

## 🔌 Cara Aplikasi Mengintegrasikan (ringkas)

```
1. Daftar app ke RT          → dapat api_key, api_secret, jwt_secret
2. Backend app terbitkan JWT  → isi: sub, channels[], user_info, exp pendek
3. Client app konek ke RT     → io(RT_URL, { auth: { app_key, token } })
4. Client subscribe           → socket.emit('subscribe', { channel })
5. Backend app publish event  → POST /publish (header: api_key + signature)
                                 body: { channel, event, data(JSON bebas) }
6. Semua subscriber channel    → terima event realtime
```

---

## 📌 Hal yang Sengaja Ditunda

- Multi-instance scaling (Redis) — TAHAP 9
- Revocation seketika — TAHAP 9
- Wildcard capability — matcher sudah disiapkan, implementasi nanti
- RS256 — skema sudah siap (`jwt_alg`), aktifkan saat dibutuhkan
- Rate limiting, metrics (Prometheus), Docker compose — pasca-MVP
