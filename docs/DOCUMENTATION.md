# bemSocket — Dokumentasi Lengkap

> Versi 1.0 · Node.js + Socket.io · Multi-tenant Realtime PaaS

---

## Daftar Isi

1. [Apa itu bemSocket?](#1-apa-itu-rt-service)
2. [Cara Kerja](#2-cara-kerja)
3. [Konsep Inti](#3-konsep-inti)
4. [Setup & Instalasi](#4-setup--instalasi)
5. [Tipe Channel](#5-tipe-channel)
6. [Autentikasi & JWT](#6-autentikasi--jwt)
7. [WebSocket API](#7-websocket-api)
8. [REST API](#8-rest-api)
9. [Admin API](#9-admin-api)
10. [Integrasi JavaScript / Browser](#10-integrasi-javascript--browser)
11. [Integrasi React](#11-integrasi-react)
12. [Integrasi PHP](#12-integrasi-php)
13. [Integrasi Laravel](#13-integrasi-laravel)
14. [Use Case: Personal Chat](#14-use-case-personal-chat)
15. [Use Case: Grup Chat](#15-use-case-grup-chat)
16. [Use Case: Notifikasi Realtime](#16-use-case-notifikasi-realtime)
17. [Use Case: Dashboard Live](#17-use-case-dashboard-live)
18. [Presence Channel](#18-presence-channel)
19. [Admin Panel](#19-admin-panel)
20. [Scaling & Redis](#20-scaling--redis)
21. [Keamanan](#21-keamanan)
22. [Troubleshooting](#22-troubleshooting)

---

## 1. Apa itu bemSocket?

bemSocket adalah **layanan infrastruktur realtime** yang bisa dipakai oleh banyak aplikasi sekaligus (multi-tenant). Fungsinya mirip seperti **Pusher** atau **Ably** — tapi dijalankan sendiri (self-hosted).

**bemSocket tidak peduli isi data.** Dia hanya bertugas:
- Menerima event dari backend aplikasi Anda
- Meneruskan event tersebut ke semua client yang subscribe ke channel yang tepat

```
Aplikasi Anda (Backend)         bemSocket              Client (Browser/App)
┌─────────────────────┐        ┌──────────────┐        ┌──────────────────┐
│ POST /publish        │───────▶│              │───────▶│ Terima event     │
│ { channel, event,   │        │  routing &   │        │ secara realtime  │
│   data }            │        │  broadcast   │        │                  │
└─────────────────────┘        └──────────────┘        └──────────────────┘
                                      ▲
                               Client konek WebSocket
                               membawa capability JWT
```

### Cocok untuk apa?
| Use Case | Channel yang dipakai |
|---|---|
| Chat personal (1-on-1) | `private-chat.{id1}_{id2}` |
| Chat grup | `presence-group.{group_id}` |
| Notifikasi per user | `private-notif.{user_id}` |
| Broadcast pengumuman | `announcements` (public) |
| Dashboard live / metrik | `dashboard.metrics` (public) |
| Update status order | `private-orders.{user_id}` |
| Kolaborasi dokumen | `presence-doc.{doc_id}` |

---

## 2. Cara Kerja

### Alur Umum

```
┌─────────────────────────────────────────────────────────────────────────┐
│                           ALUR LENGKAP                                  │
│                                                                         │
│  1. REGISTRASI APP                                                      │
│     Admin daftarkan aplikasi → dapat api_key, api_secret, jwt_secret   │
│                                                                         │
│  2. USER LOGIN KE APLIKASI ANDA                                         │
│     Backend Anda autentikasi user → generate capability JWT             │
│     JWT berisi: siapa user ini + channel apa yang boleh diakses         │
│                                                                         │
│  3. CLIENT KONEK KE bemSocket                                          │
│     Browser kirim: api_key + JWT token                                  │
│     bemSocket verifikasi JWT → terima koneksi                          │
│                                                                         │
│  4. CLIENT SUBSCRIBE KE CHANNEL                                         │
│     Browser: socket.emit('subscribe', { channel: 'private-chat.1_2' }) │
│     bemSocket cek apakah channel ada di JWT → izinkan/tolak           │
│                                                                         │
│  5. BACKEND PUBLISH EVENT                                               │
│     POST /api/v1/publish (pakai api_key + api_secret)                  │
│     bemSocket broadcast ke semua subscriber channel tersebut           │
│                                                                         │
│  6. CLIENT TERIMA EVENT                                                 │
│     socket.on('nama_event', (data) => { ... })                          │
└─────────────────────────────────────────────────────────────────────────┘
```

### Diagram Sekuens: Kirim Pesan Chat

```
User A (Browser)     Apps1 Backend     bemSocket     User B (Browser)
      │                    │                │                │
      │─── kirim pesan ───▶│                │                │
      │   POST /messages   │                │                │
      │                    │─ simpan ke DB ─│                │
      │                    │                │                │
      │                    │─ POST /publish ▶│               │
      │                    │  {channel,      │               │
      │                    │   event, data}  │               │
      │                    │                 │── broadcast ──▶│
      │                    │                 │  chat.message  │
      │◀── response OK ───│                 │               │
      │                    │                 │               │
```

### Mengapa Tidak Langsung dari Browser ke RT?

Browser tidak bisa publish langsung (tanpa api_secret) karena:
1. `api_secret` harus tetap rahasia di backend
2. Pesan perlu disimpan ke DB dulu sebelum di-broadcast
3. Backend bisa validasi konten pesan (filter spam, cek izin, dll)

---

## 3. Konsep Inti

### Multi-tenant

Satu instance bemSocket bisa melayani banyak aplikasi sekaligus. Setiap aplikasi punya kredensial sendiri dan channel-nya **terisolasi total** — event dari App A tidak bisa sampai ke subscriber App B meskipun nama channelnya sama.

```
App A: channel "chat.1"  →  internal: "app_abc123:chat.1"
App B: channel "chat.1"  →  internal: "app_xyz789:chat.1"  (berbeda!)
```

### Dumb Pipe

bemSocket **tidak memahami** isi data yang lewat. Nama event dan isi `data` bebas — terserah aplikasi Anda. bemSocket hanya meneruskan apa adanya.

```json
// Ini valid:
{ "event": "chat.message", "data": { "text": "Halo!" } }

// Ini juga valid:
{ "event": "order.shipped", "data": { "orderId": 42, "eta": "2h" } }

// Ini juga valid:
{ "event": "sensor.reading", "data": { "temp": 27.3, "humid": 65 } }
```

### Capability JWT

Alih-alih bemSocket menghubungi backend Anda untuk cek izin (webhook model), bemSocket membaca **daftar channel** yang sudah "dikemas" di dalam JWT oleh backend Anda. Ini menghilangkan latency dan ketergantungan uptime.

```json
{
  "sub": "user_123",
  "channels": [
    "private-chat.12_47",
    "presence-group.88",
    "private-notif.12"
  ],
  "user_info": { "name": "Budi", "avatar": "..." },
  "exp": 1735689900
}
```

---

## 4. Setup & Instalasi

### Prasyarat
- Node.js 18+ (rekomendasi 20 LTS)
- MySQL 8+ atau MariaDB 10.4+
- Redis (opsional, untuk multi-instance)

### Langkah Instalasi

```bash
# 1. Clone / download project
cd rt-service

# 2. Install dependencies
npm install

# 3. Buat file .env
cp .env.example .env

# 4. Generate ENCRYPTION_KEY (wajib)
npm run gen:key
# Output: ENCRYPTION_KEY=abc123...
# Tempel hasil ke .env

# 5. Isi kredensial DB di .env
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=yourpassword
DB_NAME=rt_service

# 6. Buat tabel database
npm run migrate

# 7. Daftarkan aplikasi pertama
npm run seed -- "Nama Aplikasi Anda"
# ⚠️ CATAT output yang muncul — api_secret & jwt_secret hanya tampil SEKALI

# 8. Jalankan server
npm start          # production
npm run dev        # development (auto-reload)
```

### File .env Lengkap

```env
# Server
PORT=8006
HOST=0.0.0.0
NODE_ENV=development

# Database MySQL
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=rt_service
DB_POOL_LIMIT=10

# Enkripsi (wajib — generate dengan: npm run gen:key)
ENCRYPTION_KEY=isi_hasil_gen_key_disini

# Admin panel protection
ADMIN_API_KEY=kunci_admin_rahasia

# CORS — domain frontend Anda (pisah koma jika lebih dari satu)
CORS_ORIGIN=http://localhost:3000,https://app.example.com

# Redis (opsional — untuk multi-instance)
REDIS_ENABLED=false
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=

# Logging
LOG_LEVEL=info
```

### Verifikasi

```bash
curl http://localhost:8006/api/v1/health
# Output: { "status": "healthy", "db": "up", "connections": 0, ... }
```

---

## 5. Tipe Channel

| Tipe | Format | Siapa bisa subscribe | Contoh |
|---|---|---|---|
| **Public** | nama bebas (tanpa prefix) | Semua client yang terautentikasi | `announcements`, `prices.btc` |
| **Private** | `private-{nama}` | Harus ada di claim `channels` JWT | `private-chat.1_2`, `private-orders.user_123` |
| **Presence** | `presence-{nama}` | Harus ada di claim `channels` JWT + tracking member | `presence-group.88`, `presence-room.lobby` |

### Aturan Penamaan

- Karakter valid: huruf, angka, titik (`.`), underscore (`_`), strip (`-`)
- Maksimal 255 karakter
- Contoh valid: `chat.room_1`, `orders.user-123`, `presence-meeting.abc`

---

## 6. Autentikasi & JWT

### Dua Lapis Keamanan

```
1. Autentikasi   → Siapa Anda? (JWT verify pakai jwt_secret)
2. Otorisasi     → Boleh akses channel apa? (claim "channels" di JWT)
```

### Cara Generate JWT (Backend Anda)

JWT harus di-generate di **backend**, bukan di browser. Sign menggunakan `jwt_secret` yang Anda dapat saat registrasi app.

**PHP:**
```php
use Firebase\JWT\JWT;

$payload = [
    'sub'       => (string) $user->id,       // user identifier
    'channels'  => [                          // channel yang boleh diakses
        "private-chat.{$user->id}_47",
        "presence-group.88",
        "private-notif.{$user->id}",
    ],
    'user_info' => [                          // untuk presence (opsional)
        'name'   => $user->name,
        'avatar' => $user->avatar_url,
    ],
    'iat' => time(),
    'exp' => time() + (60 * 60),             // berlaku 1 jam
    'jti' => uniqid('tok_', true),           // untuk revocation
];

$token = JWT::encode($payload, $jwtSecret, 'HS256');
```

**Node.js:**
```javascript
const jwt = require('jsonwebtoken');

const token = jwt.sign({
    sub:       String(user.id),
    channels:  ['private-chat.1_2', 'presence-group.88'],
    user_info: { name: user.name },
}, process.env.RT_JWT_SECRET, { expiresIn: '1h' });
```

### Claim JWT

| Claim | Tipe | Keterangan |
|---|---|---|
| `sub` | string | **Wajib.** User identifier unik |
| `channels` | string[] | **Wajib.** Daftar channel private/presence yang boleh diakses |
| `user_info` | object | Opsional. Metadata user untuk presence |
| `exp` | number | **Wajib.** Unix timestamp expired |
| `jti` | string | Opsional. Token ID untuk revocation |

### Kapan Generate Token Baru?

- Saat user login
- Saat user masuk grup baru (perlu channel baru di JWT)
- Saat token akan habis (refresh sebelum expired)
- Setelah reconnect WebSocket

---

## 7. WebSocket API

### Connect

```javascript
import { io } from 'socket.io-client';

const socket = io('http://localhost:8006', {
    auth: {
        app_key: 'pk_live_...',  // api_key dari registrasi app
        token:   '<JWT>',        // dari backend Anda
    },
    transports: ['polling', 'websocket'],
});
```

### Events yang Dikirim Client

| Event | Payload | Response | Keterangan |
|---|---|---|---|
| `subscribe` | `{ channel: string }` | `{ status, channel }` | Subscribe ke channel |
| `unsubscribe` | `{ channel: string }` | `{ status, channel }` | Unsubscribe |
| `subscriptions` | _(none)_ | `{ channels: string[] }` | Daftar channel aktif |
| `ping` | _(none)_ | `{ pong: timestamp }` | Heartbeat |

### Events yang Diterima Client

| Event | Payload | Kapan |
|---|---|---|
| `subscribe:ok` | `{ channel }` | Subscribe berhasil |
| `subscribe:error` | `{ error, code }` | Subscribe ditolak |
| `presence:state` | `{ channel, members[] }` | Snapshot member saat join |
| `presence:member_added` | `{ channel, userId, userInfo, memberCount }` | Ada member baru join |
| `presence:member_removed` | `{ channel, userId, memberCount }` | Member disconnect |
| _(nama event bebas)_ | _(data bebas)_ | Event dari publisher |

### Contoh Penggunaan Lengkap

```javascript
const socket = io('http://localhost:8006', {
    auth: { app_key: API_KEY, token: JWT_TOKEN },
    transports: ['polling', 'websocket'],
    reconnection: true,
    reconnectionAttempts: 5,
});

// ── Lifecycle ──────────────────────────────────────────
socket.on('connect', () => {
    console.log('Terhubung, socket ID:', socket.id);
});

socket.on('disconnect', (reason) => {
    console.log('Terputus:', reason);
});

socket.on('connect_error', (err) => {
    console.error('Gagal konek:', err.message);
    // Kemungkinan: JWT expired, app_key salah, server down
});

// ── Subscribe ──────────────────────────────────────────
socket.emit('subscribe', { channel: 'private-chat.1_2' }, (res) => {
    if (res.status === 'success') {
        console.log('Berhasil subscribe');
    } else {
        console.error('Ditolak:', res.error, res.code);
        // PERMISSION_DENIED: channel tidak ada di JWT
        // INVALID_CHANNEL: nama channel tidak valid
        // CHANNEL_LIMIT_EXCEEDED: terlalu banyak channel
    }
});

// ── Terima Event ───────────────────────────────────────
socket.on('chat.message', (data) => {
    console.log('Pesan baru:', data);
});

socket.on('order.updated', (data) => {
    console.log('Order diupdate:', data);
});

// ── Presence ───────────────────────────────────────────
socket.on('presence:state', ({ channel, members }) => {
    console.log(`${members.length} member online di ${channel}`);
});

socket.on('presence:member_added', ({ channel, userId, userInfo, memberCount }) => {
    console.log(`${userInfo.name} bergabung — total ${memberCount} online`);
});

socket.on('presence:member_removed', ({ channel, userId, memberCount }) => {
    console.log(`${userId} pergi — total ${memberCount} online`);
});

// ── Unsubscribe ────────────────────────────────────────
socket.emit('unsubscribe', { channel: 'private-chat.1_2' }, (res) => {
    console.log('Unsubscribed:', res.status);
});
```

---

## 8. REST API

### POST `/api/v1/publish`

Publish event ke satu atau banyak channel.

**Header:**
```
X-API-Key: pk_live_...
X-API-Secret: sk_live_...
Content-Type: application/json
```

**Body — 1 channel:**
```json
{
    "channel": "private-chat.1_2",
    "event":   "chat.message",
    "data": {
        "id":      99,
        "text":    "Halo!",
        "sender":  "Budi"
    }
}
```

**Body — banyak channel (maks 100):**
```json
{
    "channels": ["private-notif.1", "private-notif.2", "private-notif.3"],
    "event":    "notification.new",
    "data":     { "message": "Flash sale dimulai!" }
}
```

**Body — exclude socket (hindari echo ke pengirim):**
```json
{
    "channel":          "presence-group.88",
    "event":            "chat.message",
    "data":             { "text": "Halo grup!" },
    "exclude_socket_id": "abc123xyz"
}
```

**Response sukses:**
```json
{
    "status":          "success",
    "event_id":        "evt_550e8400-e29b-...",
    "event":           "chat.message",
    "results": [
        { "channel": "private-chat.1_2", "delivered_to": 2 }
    ],
    "total_delivered": 2,
    "latency_ms":      3
}
```

### GET `/api/v1/health`

Cek status server.

```json
{
    "status":      "healthy",
    "version":     "1.0.0",
    "timestamp":   "2026-01-01T00:00:00.000Z",
    "uptime":      3600.5,
    "connections": 42,
    "db":          "up"
}
```

---

## 9. Admin API

Semua endpoint admin memerlukan header `X-Admin-Key`.

### Apps (Tenant)

| Method | Endpoint | Fungsi |
|---|---|---|
| `POST` | `/api/v1/admin/apps` | Buat app baru |
| `GET` | `/api/v1/admin/apps` | Daftar semua app |
| `GET` | `/api/v1/admin/apps/:id` | Detail satu app |
| `PATCH` | `/api/v1/admin/apps/:id` | Update name/status/settings |
| `DELETE` | `/api/v1/admin/apps/:id` | Hapus app |

### Monitoring

| Method | Endpoint | Fungsi |
|---|---|---|
| `GET` | `/api/v1/admin/stats` | Global stats semua app |
| `GET` | `/api/v1/admin/apps/:id/stats` | Stats per app (koneksi, channel, event) |
| `GET` | `/api/v1/admin/apps/:id/connections` | Siapa saja yang online |
| `GET` | `/api/v1/admin/apps/:id/channels` | Channel aktif + presence members |
| `GET` | `/api/v1/admin/apps/:id/events` | Riwayat event publish |

### Credentials & Token

| Method | Endpoint | Fungsi |
|---|---|---|
| `POST` | `/api/v1/admin/apps/:id/tokens` | Generate test JWT |
| `POST` | `/api/v1/admin/apps/:id/rotate-jwt-secret` | Rotate JWT secret (invalidate token lama) |
| `POST` | `/api/v1/admin/apps/:id/rotate-api-secret` | Rotate API secret |
| `POST` | `/api/v1/admin/tokens/revoke` | Revoke token by JTI |

---

## 10. Integrasi JavaScript / Browser

### Install

```bash
npm install socket.io-client
```

### Minimal Setup

```javascript
import { io } from 'socket.io-client';

// Token didapat dari backend Anda
const { token } = await fetch('/api/rt-token').then(r => r.json());

const socket = io('http://localhost:8006', {
    auth: {
        app_key: 'pk_live_xxxx',
        token,
    },
    transports: ['polling', 'websocket'],
});

socket.on('connect', () => {
    socket.emit('subscribe', { channel: 'private-orders.user_123' });
});

socket.on('order.updated', (data) => {
    updateUI(data);
});
```

### Publish dari Node.js Backend

```javascript
await fetch('http://localhost:8006/api/v1/publish', {
    method: 'POST',
    headers: {
        'Content-Type':  'application/json',
        'X-API-Key':     process.env.RT_API_KEY,
        'X-API-Secret':  process.env.RT_API_SECRET,
    },
    body: JSON.stringify({
        channel: 'private-orders.user_123',
        event:   'order.updated',
        data:    { orderId: 42, status: 'shipped' },
    }),
});
```

---

## 11. Integrasi React

### Custom Hook: `useRTSocket`

```javascript
// hooks/useRTSocket.js
import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';

const RT_URL     = process.env.REACT_APP_RT_URL     || 'http://localhost:8006';
const RT_APP_KEY = process.env.REACT_APP_RT_APP_KEY || '';

let _socket = null;
let _token  = null;

export function getSocket(token) {
    if (_socket?.connected && _token === token) return _socket;
    _socket?.disconnect();
    _token = token;
    _socket = io(RT_URL, {
        auth: { app_key: RT_APP_KEY, token },
        transports: ['polling', 'websocket'],
        reconnection: true,
    });
    return _socket;
}

/**
 * Subscribe ke channel dan daftarkan event handlers.
 *
 * @param {string|null}  channel  - nama channel (null = tidak subscribe)
 * @param {string|null}  token    - JWT dari backend
 * @param {Object}       handlers - { 'event.name': handlerFn }
 */
export function useRTChannel(channel, token, handlers = {}) {
    const handlersRef = useRef(handlers);
    handlersRef.current = handlers;

    useEffect(() => {
        if (!channel || !token) return;

        const socket  = getSocket(token);
        const entries = Object.entries(handlersRef.current);

        const subscribe = () => {
            socket.emit('subscribe', { channel });
            entries.forEach(([ev, fn]) => socket.on(ev, fn));
        };

        if (socket.connected) subscribe();
        socket.on('connect', subscribe);

        return () => {
            socket.emit('unsubscribe', { channel });
            socket.off('connect', subscribe);
            entries.forEach(([ev, fn]) => socket.off(ev, fn));
        };
    }, [channel, token]);
}

export function usePresence(channel, token, { onState, onJoin, onLeave } = {}) {
    useRTChannel(channel, token, {
        'presence:state':          ({ members }) => onState?.(members),
        'presence:member_added':   (evt)         => onJoin?.(evt),
        'presence:member_removed': (evt)         => onLeave?.(evt),
    });
}
```

### Ambil Token

```javascript
// hooks/useRTToken.js
import { useState, useEffect } from 'react';

export function useRTToken() {
    const [token, setToken] = useState(null);

    useEffect(() => {
        const fetchToken = () =>
            fetch('/api/rt-token', { credentials: 'include' })
                .then(r => r.json())
                .then(d => setToken(d.token));

        fetchToken();

        // Refresh 5 menit sebelum expired (token TTL 60 menit)
        const interval = setInterval(fetchToken, 55 * 60 * 1000);
        return () => clearInterval(interval);
    }, []);

    return token;
}
```

### Contoh Komponen

```jsx
// components/OrderTracker.jsx
import { useState } from 'react';
import { useRTChannel } from '../hooks/useRTSocket';
import { useRTToken }   from '../hooks/useRTToken';

export default function OrderTracker({ userId, orderId }) {
    const token = useRTToken();
    const [status, setStatus] = useState('Memuat...');

    useRTChannel(
        token ? `private-orders.${userId}` : null,
        token,
        {
            'order.updated': (data) => {
                if (data.orderId === orderId) setStatus(data.status);
            },
        }
    );

    return <div>Status: <strong>{status}</strong></div>;
}
```

---

## 12. Integrasi PHP

### Install

```bash
composer require firebase/php-jwt
```

### RtService.php

```php
<?php
// app/Services/RtService.php

use Firebase\JWT\JWT;

class RtService
{
    private string $baseUrl;
    private string $apiKey;
    private string $apiSecret;
    private string $jwtSecret;

    public function __construct()
    {
        $this->baseUrl   = $_ENV['RT_URL']        ?? 'http://localhost:8006';
        $this->apiKey    = $_ENV['RT_API_KEY']    ?? '';
        $this->apiSecret = $_ENV['RT_API_SECRET'] ?? '';
        $this->jwtSecret = $_ENV['RT_JWT_SECRET'] ?? '';
    }

    /**
     * Terbitkan capability token untuk user.
     */
    public function issueToken(
        string $userId,
        array  $channels,
        array  $userInfo   = [],
        int    $ttlMinutes = 60
    ): string {
        $now = time();
        return JWT::encode([
            'sub'       => $userId,
            'channels'  => $channels,
            'user_info' => $userInfo,
            'iat'       => $now,
            'exp'       => $now + ($ttlMinutes * 60),
            'jti'       => uniqid('tok_', true),
        ], $this->jwtSecret, 'HS256');
    }

    /**
     * Publish event ke satu channel.
     */
    public function publish(string $channel, string $event, array $data): array
    {
        return $this->send([
            'channel' => $channel,
            'event'   => $event,
            'data'    => $data,
        ]);
    }

    /**
     * Publish ke banyak channel sekaligus (maks 100).
     */
    public function publishToMany(array $channels, string $event, array $data): array
    {
        return $this->send([
            'channels' => $channels,
            'event'    => $event,
            'data'     => $data,
        ]);
    }

    /**
     * Publish tanpa kirim ke socket tertentu (hindari echo ke pengirim).
     */
    public function publishExcept(string $channel, string $event, array $data, string $socketId): array
    {
        return $this->send([
            'channel'           => $channel,
            'event'             => $event,
            'data'              => $data,
            'exclude_socket_id' => $socketId,
        ]);
    }

    private function send(array $body): array
    {
        $json = json_encode($body);
        $ch   = curl_init($this->baseUrl . '/api/v1/publish');

        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST  => 'POST',
            CURLOPT_POSTFIELDS     => $json,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT        => 5,
            CURLOPT_HTTPHEADER     => [
                'Content-Type: application/json',
                'X-API-Key: '    . $this->apiKey,
                'X-API-Secret: ' . $this->apiSecret,
            ],
        ]);

        $response = curl_exec($ch);
        $code     = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($code >= 400) {
            throw new \RuntimeException("RT publish gagal (HTTP {$code}): {$response}");
        }

        return json_decode($response, true);
    }
}
```

### Endpoint Token

```php
<?php
// api/rt-token.php

session_start();
require 'vendor/autoload.php';

if (empty($_SESSION['user_id'])) {
    http_response_code(401);
    exit(json_encode(['error' => 'Unauthorized']));
}

$rt    = new RtService();
$user  = $_SESSION['user'];

$token = $rt->issueToken(
    userId:   (string) $user['id'],
    channels: getUserChannels($user['id']),  // ambil dari DB
    userInfo: ['name' => $user['name']],
);

header('Content-Type: application/json');
echo json_encode(['token' => $token]);

function getUserChannels(int $userId): array
{
    // Ambil dari DB: personal chat, grup, notif
    $channels = ["private-notif.{$userId}"];
    // ... query DB untuk chat rooms & groups
    return $channels;
}
```

---

## 13. Integrasi Laravel

### Install

```bash
composer require firebase/php-jwt
```

### Service Class

```php
<?php
// app/Services/RtService.php

namespace App\Services;

use Firebase\JWT\JWT;
use Illuminate\Support\Facades\Http;

class RtService
{
    public function __construct(
        private string $baseUrl   = '',
        private string $apiKey    = '',
        private string $apiSecret = '',
        private string $jwtSecret = '',
    ) {
        $this->baseUrl   = config('rt.url');
        $this->apiKey    = config('rt.api_key');
        $this->apiSecret = config('rt.api_secret');
        $this->jwtSecret = config('rt.jwt_secret');
    }

    public function issueTokenForUser(\App\Models\User $user, int $ttlMinutes = 60): string
    {
        $channels = $this->buildChannelsForUser($user);
        $now      = time();

        return JWT::encode([
            'sub'       => (string) $user->id,
            'channels'  => $channels,
            'user_info' => ['name' => $user->name, 'avatar' => $user->avatar_url],
            'iat'       => $now,
            'exp'       => $now + ($ttlMinutes * 60),
            'jti'       => uniqid('tok_', true),
        ], $this->jwtSecret, 'HS256');
    }

    private function buildChannelsForUser(\App\Models\User $user): array
    {
        // Personal chats
        $chats = \App\Models\Chat::where('user1_id', $user->id)
            ->orWhere('user2_id', $user->id)
            ->pluck('rt_channel')
            ->toArray();

        // Groups
        $groups = $user->groups()
            ->pluck('id')
            ->map(fn($id) => "presence-group.{$id}")
            ->toArray();

        return array_merge(
            $chats,
            $groups,
            ["private-notif.{$user->id}"],
        );
    }

    public function publish(string $channel, string $event, array $data): array
    {
        return $this->send(compact('channel', 'event', 'data'));
    }

    public function publishToMany(array $channels, string $event, array $data): array
    {
        return $this->send(compact('channels', 'event', 'data'));
    }

    public function publishExcept(string $channel, string $event, array $data, string $socketId): array
    {
        return $this->send([
            'channel'           => $channel,
            'event'             => $event,
            'data'              => $data,
            'exclude_socket_id' => $socketId,
        ]);
    }

    private function send(array $body): array
    {
        $response = Http::timeout(5)
            ->withHeaders([
                'X-API-Key'    => $this->apiKey,
                'X-API-Secret' => $this->apiSecret,
            ])
            ->post("{$this->baseUrl}/api/v1/publish", $body);

        if ($response->failed()) {
            throw new \RuntimeException("RT publish gagal: " . $response->body());
        }

        return $response->json();
    }
}
```

### Config

```php
<?php
// config/rt.php
return [
    'url'        => env('RT_URL', 'http://localhost:8006'),
    'api_key'    => env('RT_API_KEY'),
    'api_secret' => env('RT_API_SECRET'),
    'jwt_secret' => env('RT_JWT_SECRET'),
];
```

### Provider

```php
// app/Providers/AppServiceProvider.php
$this->app->singleton(\App\Services\RtService::class);
```

### Controller Token

```php
<?php
// app/Http/Controllers/RtTokenController.php

namespace App\Http\Controllers;

use App\Services\RtService;
use Illuminate\Http\Request;

class RtTokenController extends Controller
{
    public function __construct(private RtService $rt) {}

    public function issue(Request $request)
    {
        $token = $this->rt->issueTokenForUser($request->user());
        return response()->json(['token' => $token]);
    }
}

// routes/api.php
Route::middleware('auth:sanctum')
     ->get('/rt-token', [RtTokenController::class, 'issue']);
```

### Observer untuk Auto-publish

```php
<?php
// app/Observers/MessageObserver.php

namespace App\Observers;

use App\Models\Message;
use App\Services\RtService;

class MessageObserver
{
    public function __construct(private RtService $rt) {}

    public function created(Message $msg): void
    {
        if ($msg->type === 'personal') {
            $ids = [$msg->sender_id, $msg->receiver_id];
            sort($ids);
            $channel = 'private-chat.' . implode('_', $ids);
        } else {
            $channel = "presence-group.{$msg->group_id}";
        }

        $this->rt->publish($channel, 'chat.message', [
            'id'          => $msg->id,
            'text'        => $msg->text,
            'sender_id'   => $msg->sender_id,
            'sender_name' => $msg->sender->name,
            'created_at'  => $msg->created_at->toISOString(),
        ]);
    }
}
```

### Job untuk Publish Async

```php
<?php
// app/Jobs/PublishRtEvent.php

namespace App\Jobs;

use App\Services\RtService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;

class PublishRtEvent implements ShouldQueue
{
    use Dispatchable, Queueable;

    public function __construct(
        private string $channel,
        private string $event,
        private array  $data,
    ) {}

    public function handle(RtService $rt): void
    {
        $rt->publish($this->channel, $this->event, $this->data);
    }
}

// Cara pakai:
// PublishRtEvent::dispatch("private-notif.{$userId}", 'notif.new', $payload);
```

---

## 14. Use Case: Personal Chat

### Desain Channel

```
Channel: private-chat.{id_kecil}_{id_besar}

User 12 chat dengan User 47:
→ Channel: "private-chat.12_47"  (ID selalu diurutkan)
→ Kedua user harus punya channel ini di JWT mereka
```

### Implementasi Laravel

```php
// Saat user A kirim pesan ke user B:
class MessageController extends Controller
{
    public function send(Request $request)
    {
        $request->validate(['receiver_id' => 'required', 'text' => 'required|max:5000']);

        $sender   = $request->user();
        $receiver = User::findOrFail($request->receiver_id);

        // Simpan ke DB
        $msg = Message::create([
            'sender_id'   => $sender->id,
            'receiver_id' => $receiver->id,
            'text'        => $request->text,
        ]);

        // Channel deterministik
        $ids = [$sender->id, $receiver->id];
        sort($ids);
        $channel = 'private-chat.' . implode('_', $ids);

        // Broadcast pesan
        $this->rt->publish($channel, 'chat.message', [
            'id'          => $msg->id,
            'text'        => $msg->text,
            'sender_id'   => $sender->id,
            'sender_name' => $sender->name,
            'created_at'  => $msg->created_at->toISOString(),
        ]);

        // Notif ke receiver
        $this->rt->publish("private-notif.{$receiver->id}", 'notif.message', [
            'from'       => $sender->name,
            'preview'    => mb_substr($msg->text, 0, 60),
            'sender_id'  => $sender->id,
        ]);

        return response()->json(['message' => $msg]);
    }
}
```

### React Hook: Personal Chat

```jsx
function usePersonalChat(myId, partnerId, token) {
    const [messages, setMessages] = useState([]);

    const ids     = [myId, partnerId].sort((a, b) => a - b);
    const channel = `private-chat.${ids[0]}_${ids[1]}`;

    useRTChannel(token ? channel : null, token, {
        'chat.message': (msg) => setMessages(prev => [...prev, msg]),
    });

    const send = async (text) => {
        await fetch('/api/messages/personal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ receiver_id: partnerId, text }),
        });
    };

    return { messages, send };
}
```

---

## 15. Use Case: Grup Chat

### Desain Channel

```
Channel: presence-group.{group_id}

Grup dengan ID 88:
→ Channel: "presence-group.88"
→ Semua member grup harus punya channel ini di JWT
→ Bisa lihat siapa yang sedang online (presence)
```

### Implementasi Laravel

```php
class GroupMessageController extends Controller
{
    public function send(Request $request, Group $group)
    {
        // Pastikan user adalah member
        abort_unless($group->members()->where('user_id', $request->user()->id)->exists(), 403);

        $request->validate(['text' => 'required|max:5000']);
        $sender = $request->user();

        $msg = Message::create([
            'group_id'  => $group->id,
            'sender_id' => $sender->id,
            'text'      => $request->text,
        ]);

        $this->rt->publish("presence-group.{$group->id}", 'chat.message', [
            'id'          => $msg->id,
            'text'        => $msg->text,
            'sender_id'   => $sender->id,
            'sender_name' => $sender->name,
            'group_id'    => $group->id,
            'created_at'  => $msg->created_at->toISOString(),
        ]);

        return response()->json(['message' => $msg]);
    }

    public function addMember(Group $group, User $newMember)
    {
        $group->members()->attach($newMember->id);

        // Broadcast bahwa ada member baru
        $this->rt->publish("presence-group.{$group->id}", 'group.member_added', [
            'user_id' => $newMember->id,
            'name'    => $newMember->name,
        ]);

        // ⚠️ Token lama newMember belum punya channel ini
        // Perlu force refresh token di sisi client
        $this->rt->publish("private-notif.{$newMember->id}", 'notif.refresh_token', [
            'reason' => 'added_to_group',
            'group'  => $group->name,
        ]);
    }
}
```

### React Hook: Grup Chat dengan Presence

```jsx
function useGroupChat(groupId, token) {
    const [messages, setMessages]       = useState([]);
    const [onlineMembers, setOnline]    = useState([]);
    const channel = `presence-group.${groupId}`;

    useRTChannel(token ? channel : null, token, {
        'chat.message': (msg) => setMessages(prev => [...prev, msg]),
        'group.member_added': (data) => console.log(`${data.name} bergabung`),
    });

    usePresence(token ? channel : null, token, {
        onState: setOnline,
        onJoin:  ({ userId, userInfo }) =>
            setOnline(prev => [...prev.filter(m => m.userId !== userId), { userId, userInfo }]),
        onLeave: ({ userId }) =>
            setOnline(prev => prev.filter(m => m.userId !== userId)),
    });

    const send = async (text) => {
        await fetch(`/api/groups/${groupId}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text }),
        });
    };

    return { messages, onlineMembers, send };
}
```

---

## 16. Use Case: Notifikasi Realtime

### Desain

```
Channel: private-notif.{user_id}

Setiap user punya channel notifikasi sendiri.
Backend publish ke channel ini kapanpun ada notif baru.
```

### Laravel

```php
// Dispatch dari mana saja
class NotificationService
{
    public function __construct(private RtService $rt) {}

    public function send(int $userId, string $type, array $payload): void
    {
        $this->rt->publish("private-notif.{$userId}", 'notif.new', [
            'type'       => $type,     // 'message', 'order', 'mention', dll
            'title'      => $payload['title'],
            'body'       => $payload['body'],
            'url'        => $payload['url'] ?? null,
            'created_at' => now()->toISOString(),
        ]);
    }
}

// Contoh penggunaan:
$notifSvc->send($order->user_id, 'order', [
    'title' => 'Pesanan Dikirim',
    'body'  => "Order #{$order->id} dalam perjalanan",
    'url'   => "/orders/{$order->id}",
]);
```

### React: Notification Bell

```jsx
function NotificationBell({ userId, token }) {
    const [notifs, setNotifs] = useState([]);
    const [unread, setUnread] = useState(0);

    useRTChannel(
        token ? `private-notif.${userId}` : null,
        token,
        {
            'notif.new': (data) => {
                setNotifs(prev => [data, ...prev].slice(0, 50)); // simpan 50 terakhir
                setUnread(n => n + 1);
            },
            'notif.refresh_token': async () => {
                // Token perlu di-refresh (misal: ditambah ke grup baru)
                const { token: newToken } = await fetch('/api/rt-token').then(r => r.json());
                // reconnect dengan token baru
                getSocket(newToken);
            },
        }
    );

    return (
        <div className="bell">
            🔔
            {unread > 0 && (
                <span className="badge" onClick={() => setUnread(0)}>
                    {unread}
                </span>
            )}
        </div>
    );
}
```

---

## 17. Use Case: Dashboard Live

### Desain

```
Channel: dashboard.metrics  (public — semua bisa subscribe)

Backend publish metrik setiap 5 detik / saat ada perubahan.
```

### Backend (publish periodik)

```php
// Laravel Command: php artisan rt:broadcast-metrics
class BroadcastMetrics extends Command
{
    protected $signature = 'rt:broadcast-metrics';

    public function handle(RtService $rt): void
    {
        while (true) {
            $rt->publish('dashboard.metrics', 'metrics.update', [
                'active_users' => User::where('last_seen', '>', now()->subMinutes(5))->count(),
                'orders_today' => Order::today()->count(),
                'revenue'      => Order::today()->sum('total'),
                'timestamp'    => now()->toISOString(),
            ]);
            sleep(5);
        }
    }
}
```

### React: Live Dashboard

```jsx
function LiveDashboard({ token }) {
    const [metrics, setMetrics] = useState(null);

    useRTChannel('dashboard.metrics', token, {
        'metrics.update': setMetrics,
    });

    if (!metrics) return <div>Memuat...</div>;

    return (
        <div className="dashboard">
            <div className="metric">
                <label>User Aktif</label>
                <strong>{metrics.active_users}</strong>
            </div>
            <div className="metric">
                <label>Order Hari Ini</label>
                <strong>{metrics.orders_today}</strong>
            </div>
            <div className="metric">
                <label>Revenue</label>
                <strong>Rp {metrics.revenue.toLocaleString()}</strong>
            </div>
            <small>Update: {new Date(metrics.timestamp).toLocaleTimeString()}</small>
        </div>
    );
}
```

---

## 18. Presence Channel

Presence channel (`presence-*`) adalah channel private yang juga melacak siapa saja yang sedang online.

### Event yang Diterima

```javascript
// Snapshot saat pertama kali subscribe
socket.on('presence:state', ({ channel, members }) => {
    // members: [{ userId, userInfo: { name, avatar, ... } }]
    setOnlineList(members);
});

// Ada member baru yang join
socket.on('presence:member_added', ({ channel, userId, userInfo, memberCount }) => {
    addToList({ userId, userInfo });
});

// Ada member yang disconnect/unsubscribe
socket.on('presence:member_removed', ({ channel, userId, memberCount }) => {
    removeFromList(userId);
});
```

### Multi-tab Handling

bemSocket secara otomatis menangani skenario multi-tab:
- User buka 2 tab → `member_added` hanya dikirim SEKALI (saat tab pertama join)
- User tutup 1 tab → tidak ada event (masih ada tab lain)
- User tutup tab terakhir → `member_removed` dikirim

### userInfo

Data `userInfo` diambil dari claim JWT saat connect. Isi bebas sesuai kebutuhan:

```json
{
    "name":   "Budi Santoso",
    "avatar": "https://cdn.example.com/avatars/budi.jpg",
    "role":   "admin",
    "dept":   "engineering"
}
```

---

## 19. Admin Panel

Akses di: `http://localhost:8006/admin.html`

| Fitur | Keterangan |
|---|---|
| **Overview** | Total connections, channels aktif, events 24h |
| **Connections** | Siapa saja yang online sekarang (user ID, socket ID, durasi) |
| **Channels** | Channel aktif + presence members per app |
| **Event Log** | Riwayat semua event yang dipublish |
| **Apps** | Daftar tenant, buat app baru, update status |
| **Credentials** | API key, generate test JWT, rotate JWT/API secret |

### Generate Test Token

Di panel **Credentials**, pilih app → isi form → klik Generate Token. Token yang dihasilkan bisa langsung dicopy ke `demo.html` untuk testing.

---

## 20. Scaling & Redis

Untuk menjalankan lebih dari 1 instance bemSocket (horizontal scaling):

```env
REDIS_ENABLED=true
REDIS_HOST=localhost
REDIS_PORT=6379
```

Dengan Redis aktif:
- **Socket.io adapter**: broadcast lintas instance menggunakan Redis pub/sub
- **Presence**: data member disimpan di Redis (bukan in-memory)
- **Revocation**: JWT blacklist via Redis key dengan TTL

```
Instance 1 ──┐
              ├── Redis ── broadcast ke semua instance
Instance 2 ──┘
```

---

## 21. Keamanan

### Prinsip

| Credential | Simpan di | Jangan di |
|---|---|---|
| `api_key` | Env backend + frontend (publik) | – |
| `api_secret` | Env backend saja | Frontend, git, log |
| `jwt_secret` | Env backend saja | Frontend, git, log |
| `ADMIN_API_KEY` | Env server saja | Frontend, git |
| `ENCRYPTION_KEY` | Env server saja | Mana pun selain server |

### JWT TTL Pendek

Gunakan TTL 15–60 menit. Refresh sebelum habis:

```javascript
// Refresh 5 menit sebelum expired
setInterval(() => {
    fetch('/api/rt-token')
        .then(r => r.json())
        .then(({ token }) => {
            socket.auth.token = token;
            socket.disconnect().connect();
        });
}, 55 * 60 * 1000);
```

### Revocation (butuh Redis)

Untuk invalidate token sebelum expired (misal: user logout, ganti password):

```php
// Laravel: saat user logout
Http::withHeaders(['X-Admin-Key' => config('rt.admin_key')])
    ->post(config('rt.url') . '/api/v1/admin/tokens/revoke', [
        'jti' => $currentTokenJti,
        'exp' => $tokenExpTimestamp,
    ]);
```

### Rotate Secret

Jika `jwt_secret` atau `api_secret` bocor, rotate segera via admin panel:
- **Rotate JWT Secret** → semua token lama tidak valid, user perlu login ulang
- **Rotate API Secret** → publish dari backend yang pakai secret lama akan gagal

---

## 22. Troubleshooting

### WebSocket gagal konek

```
Firefox can't establish a connection to the server at ws://...
```

**Solusi:** Buka dari server, bukan file:
```
✅ http://localhost:8006/demo.html
❌ file:///C:/path/to/demo.html
```

### CORS error

Tambahkan domain frontend ke `.env`:
```env
CORS_ORIGIN=http://localhost:3000,https://app.example.com
```

### JWT expired

```
Error: Token tidak valid atau kadaluarsa
```

Backend generate token baru dan reconnect:
```javascript
socket.on('connect_error', async (err) => {
    if (err.message.includes('kadaluarsa')) {
        const { token } = await fetch('/api/rt-token').then(r => r.json());
        socket.auth.token = token;
        socket.connect();
    }
});
```

### Channel ditolak (PERMISSION_DENIED)

Channel tidak ada di claim `channels` JWT. Pastikan backend menyertakan channel yang dibutuhkan saat generate token.

### User baru masuk grup — tidak terima event

JWT lama tidak punya channel grup baru. Kirim notif ke user untuk refresh token:

```php
// Setelah tambah member ke grup:
$rt->publish("private-notif.{$userId}", 'notif.refresh_token', ['reason' => 'new_group']);
```

```javascript
// Di client:
socket.on('notif.refresh_token', async () => {
    const { token } = await fetch('/api/rt-token').then(r => r.json());
    socket.auth.token = token;
    socket.disconnect().connect();
});
```

---

*bemSocket v1.0 · MIT License*
