// src/config/env.js
// Load environment variables dari .env dan validasi

require('dotenv').config();

const config = {
  // Server
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 8006,
  host: process.env.HOST || '0.0.0.0',

  // MySQL (TAHAP 2)
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'rt_service',
    connectionLimit: parseInt(process.env.DB_POOL_LIMIT, 10) || 10,
  },

  // Kunci enkripsi AES-256 untuk jwt_secret_enc di tabel apps (32-byte hex = 64 char)
  encryptionKey: process.env.ENCRYPTION_KEY,

  // API key untuk endpoint admin (CRUD apps) — TAHAP 3
  adminApiKey: process.env.ADMIN_API_KEY,

  // Redis — set REDIS_ENABLED=true untuk aktifkan multi-instance mode + revocation
  redisEnabled: process.env.REDIS_ENABLED === 'true',

  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT, 10) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    db: parseInt(process.env.REDIS_DB, 10) || 0,
  },

  // CORS
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:3000').split(','),

  // Logging
  logLevel: process.env.LOG_LEVEL || 'info',
  logFile: process.env.LOG_FILE || './logs/rt-service.log',
};

// Validasi: pastikan config kritikal ada.
// encryptionKey wajib — dipakai decrypt jwt_secret app saat verify JWT.
const requiredVars = ['encryptionKey'];
const missing = requiredVars.filter((key) => !config[key]);

if (missing.length > 0) {
  console.error('❌ Missing required environment variables:', missing);
  console.error('   ENCRYPTION_KEY wajib. Generate dengan: npm run gen:key');
  process.exit(1);
}

module.exports = config;
