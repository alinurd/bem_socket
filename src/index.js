// src/index.js
// Main entry point untuk bemSocket

const path = require('path');
const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const { Server: SocketIOServer } = require('socket.io');

const config = require('./config/env');
const logger = require('./services/logger');
const redisService = require('./services/redis');

// Routes
const createHealthRouter = require('./api/routes/health');
const createPublishRouter = require('./api/routes/publish');
const createAdminRouter = require('./api/routes/admin');

// Database pool (untuk graceful shutdown)
const dbPool = require('./db/pool');

// WebSocket handler
const { setupSocketIO } = require('./ws/socketHandler');

// Error handler
const errorHandler = require('./api/middleware/errorHandler');

// ===== INIT EXPRESS APP =====
const app = express();

// Origin server itu sendiri selalu diizinkan (untuk admin.html & demo.html yang di-serve dari sini)
const allowedOrigins = new Set([
  ...config.corsOrigins,
  `http://localhost:${config.port}`,
  `http://127.0.0.1:${config.port}`,
]);

function isAllowedOrigin(origin) {
  // !origin  = tidak ada header (server-to-server)
  // 'null'   = file:// protocol (browser kirim string "null")
  return !origin || origin === 'null' || allowedOrigins.has(origin);
}

app.use(helmet({
  crossOriginResourcePolicy: false,
  contentSecurityPolicy: false, // dihandle manual di bawah jika perlu
}));

app.use(cors({
  origin: (origin, cb) => isAllowedOrigin(origin) ? cb(null, true) : cb(new Error(`CORS: origin tidak diizinkan — ${origin}`)),
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  logger.debug('HTTP request', { method: req.method, path: req.path, ip: req.ip });
  next();
});

// ===== INIT HTTP SERVER + SOCKET.IO =====
const server = http.createServer(app);

const io = new SocketIOServer(server, {
  cors: { origin: true, credentials: true }, // reflect origin — CORS untuk WS dihandle di layer auth
  transports: ['websocket', 'polling'],
});

// ===== STATIC FILES (docs: admin panel, demo client) =====
// admin.html  → http://localhost:8006/admin.html
// demo.html   → http://localhost:8006/demo.html
app.use(express.static(path.join(__dirname, '../docs')));

// ===== REGISTER ROUTES =====
app.use('/api/v1', createHealthRouter(io));
app.use('/api/v1', createPublishRouter(io));
app.use('/api/v1', createAdminRouter(io));

app.get('/', (req, res) => {
  res.json({
    name: 'bemSocket',
    description: 'Realtime infrastructure (multi-tenant PaaS)',
    version: '1.0.0',
    status: 'running',
    mode: config.redisEnabled ? 'multi-instance (Redis)' : 'single-instance',
    endpoints: {
      health: 'GET /api/v1/health',
      publish: 'POST /api/v1/publish (X-API-Key + X-API-Secret)',
      admin: '/api/v1/admin/apps (X-Admin-Key)',
      websocket: 'WS /socket.io (auth: { app_key, token })',
    },
  });
});

app.use((req, res) => {
  res.status(404).json({ status: 'error', error: 'Endpoint tidak ditemukan', code: 'NOT_FOUND' });
});

app.use(errorHandler);

// ===== GRACEFUL SHUTDOWN =====
function gracefulShutdown(signal) {
  logger.info(`${signal} received, shutting down gracefully...`);

  io.close(() => logger.info('Socket.io closed'));

  server.close(async () => {
    logger.info('HTTP server closed');
    await dbPool.close().catch(() => {});
    await redisService.close().catch(() => {});
    process.exit(0);
  });

  setTimeout(() => {
    logger.error('Forcing exit after 10s');
    process.exit(1);
  }, 10000);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message, stack: err.stack });
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { reason });
});

// ===== ASYNC STARTUP =====
async function start() {
  // 1. Konek Redis (opsional — skip jika REDIS_ENABLED != true)
  await redisService.connect();

  // 2. Setup Socket.io handlers + bersihkan koneksi stale dari DB
  await setupSocketIO(io);

  // 3. Pasang Redis adapter jika Redis aktif (multi-instance mode)
  const adapterClients = redisService.getAdapterClients();
  if (adapterClients) {
    const { createAdapter } = require('@socket.io/redis-adapter');
    io.adapter(createAdapter(adapterClients.pub, adapterClients.sub));
    logger.info('Socket.io Redis adapter aktif (multi-instance mode)');
  }

  // 4. Mulai terima koneksi
  server.listen(config.port, config.host, () => {
    logger.info('========================================');
    logger.info('bemSocket started successfully!');
    logger.info('========================================');
    logger.info(`Environment : ${config.env}`);
    logger.info(`Mode        : ${config.redisEnabled ? 'multi-instance (Redis)' : 'single-instance'}`);
    logger.info(`HTTP API    : http://${config.host}:${config.port}`);
    logger.info(`WebSocket   : ws://${config.host}:${config.port}`);
    logger.info(`Health      : http://${config.host}:${config.port}/api/v1/health`);
    logger.info('========================================');
  });
}

start().catch((err) => {
  logger.error('Startup gagal', { error: err.message, stack: err.stack });
  process.exit(1);
});

module.exports = { app, server, io };
