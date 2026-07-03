# bemSocket — Panduan Integrasi

bemSocket berperan sebagai **"dumb pipe"** antara backend dan client:

```
Backend (PHP/Laravel)                    bemSocket              Client (React/JS)
      │                                      │                         │
      │── POST /publish (api_key+secret) ───►│── broadcast ──────────►│
      │── terbitkan JWT ────────────────────►│◄── konek (app_key+JWT)─│
      │                                      │◄── subscribe ──────────│
```

**Dua peran berbeda:**
- **Backend** (PHP/Laravel): menerbitkan capability JWT + publish event
- **Frontend** (React/JS): konek WebSocket + subscribe + terima event

---

## Kredensial

Setelah membuat app (`npm run seed -- "Nama App"`), Anda mendapat:

| Kredensial | Dipakai di | Fungsi |
|---|---|---|
| `api_key` | Backend + Frontend | Identifikasi app (publik) |
| `api_secret` | **Backend only** | Autentikasi saat publish (RAHASIA) |
| `jwt_secret` | **Backend only** | Sign capability JWT (RAHASIA) |

> ⚠️ `api_secret` dan `jwt_secret` **tidak boleh** ada di kode frontend.

---

## 1. JavaScript (Browser / Node.js)

### Install
```bash
npm install socket.io-client
```

### Koneksi dan Subscribe
```javascript
import { io } from 'socket.io-client';

// Token didapat dari backend app Anda (via API)
const token = await fetch('/api/rt-token').then(r => r.json()).then(d => d.token);

const socket = io('http://localhost:8006', {
  auth: {
    app_key: 'pk_live_xxxxxxxxxxxx',  // api_key app
    token,
  },
  transports: ['websocket'],
});

// Event lifecycle
socket.on('connect', () => {
  console.log('Terhubung, socket id:', socket.id);
});

socket.on('connect_error', (err) => {
  console.error('Gagal konek:', err.message);
});

socket.on('disconnect', (reason) => {
  console.log('Terputus:', reason);
});

// Subscribe ke channel
socket.emit('subscribe', { channel: 'private-orders.user_123' }, (res) => {
  if (res.status === 'success') console.log('Subscribed!');
  else console.error('Ditolak:', res.error);
});

// Terima event (nama event bebas sesuai yang di-publish)
socket.on('order.updated', (data) => {
  console.log('Order diupdate:', data);
});

// Presence channel
socket.emit('subscribe', { channel: 'presence-room.42' }, (res) => {
  console.log('Join presence channel', res);
});

socket.on('presence:state', ({ channel, members }) => {
  console.log('Member sekarang:', members);
});

socket.on('presence:member_added', ({ userId, userInfo, memberCount }) => {
  console.log(`${userInfo.name} bergabung (total: ${memberCount})`);
});

socket.on('presence:member_removed', ({ userId, memberCount }) => {
  console.log(`${userId} pergi (total: ${memberCount})`);
});
```

### Publish dari JavaScript (backend/Node.js)
```javascript
// Hanya dari server-side Node.js — jangan expose api_secret ke browser
await fetch('http://localhost:8006/api/v1/publish', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-API-Key': process.env.RT_API_KEY,
    'X-API-Secret': process.env.RT_API_SECRET,
  },
  body: JSON.stringify({
    channel: 'private-orders.user_123',
    event: 'order.updated',
    data: { orderId: 42, status: 'shipped' },
  }),
});

// Publish ke banyak channel sekaligus (maks 100)
await fetch('http://localhost:8006/api/v1/publish', {
  method: 'POST',
  headers: { /* ... */ },
  body: JSON.stringify({
    channels: ['private-notif.user_1', 'private-notif.user_2'],
    event: 'notification.new',
    data: { message: 'Pesanan siap' },
  }),
});
```

---

## 2. React

### Hook `useRTChannel`
Buat file `hooks/useRTChannel.js`:

```javascript
// hooks/useRTChannel.js
import { useEffect, useRef, useCallback } from 'react';
import { io } from 'socket.io-client';

const RT_URL = process.env.REACT_APP_RT_URL || 'http://localhost:8006';
const RT_APP_KEY = process.env.REACT_APP_RT_APP_KEY;

// Singleton socket per token (efisiensi: satu koneksi untuk semua channel)
const sockets = new Map();

function getSocket(token) {
  if (sockets.has(token)) return sockets.get(token);
  const socket = io(RT_URL, {
    auth: { app_key: RT_APP_KEY, token },
    transports: ['websocket'],
    autoConnect: true,
  });
  sockets.set(token, socket);
  return socket;
}

/**
 * Subscribe ke channel dan dengarkan event.
 *
 * @param {string|null} channel  nama channel (null = tidak subscribe)
 * @param {string|null} token    capability JWT dari backend
 * @param {Object} handlers      map event → handler, contoh: { 'order.updated': fn }
 */
export function useRTChannel(channel, token, handlers) {
  const socketRef = useRef(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!channel || !token) return;

    const socket = getSocket(token);
    socketRef.current = socket;

    // Subscribe
    socket.emit('subscribe', { channel });

    // Pasang semua handlers
    const entries = Object.entries(handlersRef.current || {});
    entries.forEach(([event, fn]) => socket.on(event, fn));

    return () => {
      // Cleanup: unsubscribe + lepas handler
      socket.emit('unsubscribe', { channel });
      entries.forEach(([event, fn]) => socket.off(event, fn));
    };
  }, [channel, token]);
}

/**
 * Versi untuk presence channel — memberikan daftar member.
 */
export function usePresenceChannel(channel, token, onEvent = {}) {
  const { onMemberAdded, onMemberRemoved, onStateChange } = onEvent;

  useRTChannel(channel, token, {
    'presence:state': ({ members }) => onStateChange?.(members),
    'presence:member_added': (evt) => onMemberAdded?.(evt),
    'presence:member_removed': (evt) => onMemberRemoved?.(evt),
  });
}
```

### Contoh komponen: Order Realtime
```jsx
// components/OrderStatus.jsx
import { useState, useEffect } from 'react';
import { useRTChannel } from '../hooks/useRTChannel';

export default function OrderStatus({ orderId, userId, rtToken }) {
  const [status, setStatus] = useState('loading...');
  const [lastEvent, setLastEvent] = useState(null);

  // Subscribe ke private channel order ini
  useRTChannel(
    `private-orders.${userId}`,
    rtToken,
    {
      'order.updated': (data) => {
        if (data.orderId === orderId) {
          setStatus(data.status);
          setLastEvent(new Date().toLocaleTimeString());
        }
      },
      'order.cancelled': (data) => {
        if (data.orderId === orderId) setStatus('cancelled');
      },
    }
  );

  return (
    <div>
      <h3>Order #{orderId}</h3>
      <p>Status: <strong>{status}</strong></p>
      {lastEvent && <small>Update terakhir: {lastEvent}</small>}
    </div>
  );
}
```

### Contoh komponen: Chat Presence
```jsx
// components/RoomPresence.jsx
import { useState } from 'react';
import { usePresenceChannel } from '../hooks/useRTChannel';

export default function RoomPresence({ roomId, rtToken }) {
  const [members, setMembers] = useState([]);

  usePresenceChannel(`presence-room.${roomId}`, rtToken, {
    onStateChange: setMembers,
    onMemberAdded: ({ userId, userInfo, memberCount }) => {
      setMembers((prev) => [...prev, { userId, userInfo }]);
    },
    onMemberRemoved: ({ userId }) => {
      setMembers((prev) => prev.filter((m) => m.userId !== userId));
    },
  });

  return (
    <div>
      <h4>Online ({members.length})</h4>
      <ul>
        {members.map((m) => (
          <li key={m.userId}>{m.userInfo?.name || m.userId}</li>
        ))}
      </ul>
    </div>
  );
}
```

### Ambil token dari backend di React
```jsx
// Biasanya di top-level (App.jsx atau setelah login)
import { useState, useEffect } from 'react';

function App() {
  const [rtToken, setRtToken] = useState(null);

  useEffect(() => {
    // Backend Anda generate token dan kirim ke sini
    fetch('/api/rt-token', { credentials: 'include' })
      .then((r) => r.json())
      .then(({ token }) => setRtToken(token))
      .catch(console.error);
  }, []);

  if (!rtToken) return <div>Menghubungkan...</div>;

  return (
    <div>
      <OrderStatus orderId={99} userId="user_123" rtToken={rtToken} />
      <RoomPresence roomId="lobby" rtToken={rtToken} />
    </div>
  );
}
```

### `.env` untuk React
```env
REACT_APP_RT_URL=http://localhost:8006
REACT_APP_RT_APP_KEY=pk_live_xxxxxxxxxxxx
```

---

## 3. PHP (Pure)

Install dependensi:
```bash
composer require firebase/php-jwt guzzlehttp/guzzle
```

### Terbitkan Capability JWT
```php
<?php
// src/RtService.php

use Firebase\JWT\JWT;

class RtService
{
    private string $apiKey;
    private string $apiSecret;
    private string $jwtSecret;
    private string $baseUrl;

    public function __construct()
    {
        $this->apiKey    = $_ENV['RT_API_KEY'];
        $this->apiSecret = $_ENV['RT_API_SECRET'];
        $this->jwtSecret = $_ENV['RT_JWT_SECRET'];
        $this->baseUrl   = $_ENV['RT_URL'] ?? 'http://localhost:8006';
    }

    /**
     * Terbitkan capability token untuk user.
     * Dipanggil setelah user login, hasilnya dikirim ke frontend.
     *
     * @param string   $userId   ID user (masuk ke claim "sub")
     * @param string[] $channels Channel yang boleh diakses user ini
     * @param array    $userInfo Metadata untuk presence (name, avatar, dll)
     * @param int      $ttlMin   TTL dalam menit (default 15)
     */
    public function issueToken(
        string $userId,
        array $channels,
        array $userInfo = [],
        int $ttlMin = 15
    ): string {
        $now = time();
        $payload = [
            'sub'        => $userId,
            'channels'   => $channels,
            'user_info'  => $userInfo,
            'iat'        => $now,
            'exp'        => $now + ($ttlMin * 60),
            'jti'        => uniqid('jti_', true), // untuk revocation nanti
        ];

        return JWT::encode($payload, $this->jwtSecret, 'HS256');
    }

    /**
     * Publish event ke satu channel.
     */
    public function publish(string $channel, string $event, array $data): array
    {
        return $this->request('POST', '/api/v1/publish', [
            'channel' => $channel,
            'event'   => $event,
            'data'    => $data,
        ]);
    }

    /**
     * Publish event ke banyak channel sekaligus (maks 100).
     */
    public function publishToMany(array $channels, string $event, array $data): array
    {
        return $this->request('POST', '/api/v1/publish', [
            'channels' => $channels,
            'event'    => $event,
            'data'     => $data,
        ]);
    }

    private function request(string $method, string $path, array $body = []): array
    {
        $url = $this->baseUrl . $path;
        $json = json_encode($body);

        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST  => $method,
            CURLOPT_POSTFIELDS     => $json,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER     => [
                'Content-Type: application/json',
                'X-API-Key: ' . $this->apiKey,
                'X-API-Secret: ' . $this->apiSecret,
            ],
        ]);

        $response = curl_exec($ch);
        $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);

        if ($httpCode >= 400) {
            throw new \RuntimeException("RT publish gagal (HTTP $httpCode): $response");
        }

        return json_decode($response, true);
    }
}
```

### Endpoint API: Kirim Token ke Frontend
```php
<?php
// api/rt-token.php (atau router endpoint Anda)

session_start();
require 'vendor/autoload.php';
require 'src/RtService.php';

// Pastikan user sudah login
if (empty($_SESSION['user_id'])) {
    http_response_code(401);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

$rt = new RtService();

$userId  = $_SESSION['user_id'];
$channels = [
    "private-orders.{$userId}",
    "presence-room.lobby",
    "private-notif.{$userId}",
];

$token = $rt->issueToken($userId, $channels, [
    'name'   => $_SESSION['user_name'],
    'avatar' => $_SESSION['user_avatar'] ?? null,
]);

header('Content-Type: application/json');
echo json_encode(['token' => $token]);
```

### Publish dari Controller PHP
```php
<?php
// Saat ada event bisnis (order diupdate, notifikasi baru, dll)

$rt = new RtService();

// Publish ke satu user
$rt->publish(
    "private-orders.{$order->user_id}",
    'order.updated',
    [
        'orderId' => $order->id,
        'status'  => $order->status,
        'message' => 'Pesanan Anda sedang dikirim',
    ]
);

// Broadcast ke banyak user
$rt->publishToMany(
    array_map(fn($uid) => "private-notif.$uid", $userIds),
    'notification.new',
    ['message' => 'Flash sale dimulai!', 'url' => '/sale']
);
```

### `.env` PHP
```env
RT_URL=http://localhost:8006
RT_API_KEY=pk_live_xxxxxxxxxxxx
RT_API_SECRET=sk_live_xxxxxxxxxxxx
RT_JWT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

---

## 4. Laravel

### Install dependensi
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
    private string $baseUrl;
    private string $apiKey;
    private string $apiSecret;
    private string $jwtSecret;

    public function __construct()
    {
        $this->baseUrl   = config('rt.url');
        $this->apiKey    = config('rt.api_key');
        $this->apiSecret = config('rt.api_secret');
        $this->jwtSecret = config('rt.jwt_secret');
    }

    /**
     * Terbitkan capability token untuk user.
     */
    public function issueToken(
        string $userId,
        array $channels,
        array $userInfo = [],
        int $ttlMinutes = 15
    ): string {
        $now = time();
        return JWT::encode([
            'sub'       => $userId,
            'channels'  => $channels,
            'user_info' => $userInfo,
            'iat'       => $now,
            'exp'       => $now + ($ttlMinutes * 60),
            'jti'       => uniqid('jti_', true),
        ], $this->jwtSecret, 'HS256');
    }

    /**
     * Publish event ke satu channel.
     */
    public function publish(string $channel, string $event, array $data): array
    {
        return $this->send(['channel' => $channel, 'event' => $event, 'data' => $data]);
    }

    /**
     * Publish ke banyak channel sekaligus.
     */
    public function publishToMany(array $channels, string $event, array $data): array
    {
        return $this->send(['channels' => $channels, 'event' => $event, 'data' => $data]);
    }

    /**
     * Publish tapi tidak dikirim ke socket tertentu (hindari echo ke pengirim).
     */
    public function publishExcluding(string $channel, string $event, array $data, string $excludeSocketId): array
    {
        return $this->send([
            'channel'           => $channel,
            'event'             => $event,
            'data'              => $data,
            'exclude_socket_id' => $excludeSocketId,
        ]);
    }

    private function send(array $body): array
    {
        $response = Http::withHeaders([
            'X-API-Key'    => $this->apiKey,
            'X-API-Secret' => $this->apiSecret,
        ])->post("{$this->baseUrl}/api/v1/publish", $body);

        if ($response->failed()) {
            throw new \RuntimeException("RT publish gagal: " . $response->body());
        }

        return $response->json();
    }
}
```

### Config File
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

### Service Provider (bind singleton)
```php
<?php
// app/Providers/AppServiceProvider.php

use App\Services\RtService;

public function register(): void
{
    $this->app->singleton(RtService::class);
}
```

### Controller: Kirim Token ke Frontend
```php
<?php
// app/Http/Controllers/RtTokenController.php

namespace App\Http\Controllers;

use App\Services\RtService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class RtTokenController extends Controller
{
    public function __construct(private RtService $rt) {}

    public function issue(Request $request): JsonResponse
    {
        $user = $request->user();

        $channels = [
            "private-orders.{$user->id}",
            "private-notif.{$user->id}",
            'presence-room.lobby',
        ];

        $token = $this->rt->issueToken(
            userId: (string) $user->id,
            channels: $channels,
            userInfo: ['name' => $user->name, 'avatar' => $user->avatar_url],
        );

        return response()->json(['token' => $token]);
    }
}
```

```php
// routes/api.php
Route::middleware('auth:sanctum')->get('/rt-token', [RtTokenController::class, 'issue']);
```

### Event Observer / Job: Publish Otomatis
```php
<?php
// app/Observers/OrderObserver.php

namespace App\Observers;

use App\Models\Order;
use App\Services\RtService;

class OrderObserver
{
    public function __construct(private RtService $rt) {}

    public function updated(Order $order): void
    {
        // Kirim realtime update ke user pemilik order
        $this->rt->publish(
            channel: "private-orders.{$order->user_id}",
            event:   'order.updated',
            data: [
                'orderId' => $order->id,
                'status'  => $order->status,
                'message' => $order->status_message,
            ]
        );
    }
}
```

```php
// app/Providers/AppServiceProvider.php — daftarkan observer
use App\Models\Order;
use App\Observers\OrderObserver;

public function boot(): void
{
    Order::observe(OrderObserver::class);
}
```

### Dispatch Job (untuk publish async)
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

// Cara dispatch dari controller/service:
// PublishRtEvent::dispatch("private-orders.{$userId}", 'order.shipped', $payload);
```

### `.env` Laravel
```env
RT_URL=http://localhost:8006
RT_API_KEY=pk_live_xxxxxxxxxxxx
RT_API_SECRET=sk_live_xxxxxxxxxxxx
RT_JWT_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

---

## Tips Umum

### Token Refresh
JWT punya TTL pendek (15 menit). Minta token baru sebelum habis:

```javascript
// React: auto-refresh sebelum expired
useEffect(() => {
  const refreshToken = async () => {
    const { token } = await fetch('/api/rt-token').then(r => r.json());
    setRtToken(token);
    // Reconnect dengan token baru
    socket.auth.token = token;
    socket.disconnect().connect();
  };

  // Refresh 1 menit sebelum expired (token TTL 15 menit = refresh tiap 14 menit)
  const interval = setInterval(refreshToken, 14 * 60 * 1000);
  return () => clearInterval(interval);
}, []);
```

### Reconnect Otomatis
Socket.io menangani reconnect otomatis. Setelah reconnect, perlu re-subscribe:

```javascript
socket.on('connect', () => {
  // Re-subscribe setelah reconnect (socket id berubah)
  channelsToResubscribe.forEach(channel => {
    socket.emit('subscribe', { channel });
  });
});
```

### Publish dengan Optimistic UI (exclude_socket_id)
Jika frontend langsung update UI (optimistic update), hindari duplikat dengan exclude:

```javascript
// Frontend simpan socket.id
const mySocketId = socket.id;

// Kirim ke backend bersama request
await fetch('/api/messages', {
  method: 'POST',
  body: JSON.stringify({ text: 'Halo', rt_socket_id: mySocketId }),
});

// Backend (Laravel) publish dengan exclude:
$this->rt->publishExcluding(
    "private-chat.{$roomId}",
    'message.new',
    $messageData,
    $request->input('rt_socket_id')
);
```

### Channel Naming Convention (rekomendasi)
```
public  → {resource}.{scope}           contoh: prices.btc, scores.live
private → private-{resource}.{id}      contoh: private-orders.user_123
presence→ presence-{resource}.{id}     contoh: presence-room.lobby
```
