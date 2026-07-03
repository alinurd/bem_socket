-- ============================================================
-- bemSocket — Realtime Infrastructure (PaaS multi-tenant)
-- Schema MySQL  |  TAHAP 1
-- ============================================================
-- Charset utf8mb4 supaya support emoji & semua unicode.
-- Engine InnoDB untuk transaksi + foreign key.
-- Jalankan: lihat migration script di TAHAP 2 (src/db/migrate.js)
-- ============================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 1;

-- ------------------------------------------------------------
-- Tabel 1: apps  — REGISTRY TENANT (paling penting)
-- ------------------------------------------------------------
-- Daftar semua aplikasi pihak ketiga yang boleh pakai bemSocket.
-- Setiap app punya kredensial sendiri → isolasi penuh.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS apps (
  app_id           VARCHAR(64)   NOT NULL,                 -- identifier unik, contoh: "app_001"
  name             VARCHAR(150)  NOT NULL,                 -- display name, contoh: "Mismass"

  -- Kredensial untuk PUBLISH (REST) & identifikasi saat connect (WS)
  api_key          VARCHAR(80)   NOT NULL,                 -- publik, contoh: "pk_live_abc123"
  api_secret_hash  VARCHAR(255)  NOT NULL,                 -- HASH dari api_secret (1-arah). Verify publisher.

  -- Kunci verifikasi capability JWT dari client app ini
  -- HS256 -> shared secret (disimpan ENCRYPTED, bukan hash, karena perlu untuk verify)
  -- RS256 -> public key app (boleh plaintext, public)
  jwt_secret_enc   TEXT          NOT NULL,
  jwt_alg          VARCHAR(10)   NOT NULL DEFAULT 'HS256', -- 'HS256' | 'RS256'

  -- Konfigurasi fleksibel per-app: rate limit, fitur, max payload, dll
  settings         JSON          NULL,

  -- Status tenant (matikan app tanpa hapus data)
  status           ENUM('active','disabled') NOT NULL DEFAULT 'active',

  created_at       TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP
                                 ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (app_id),
  UNIQUE KEY uq_apps_api_key (api_key)          -- lookup cepat saat connect/publish
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- Tabel 2: connections  — TRACKING KONEKSI AKTIF
-- ------------------------------------------------------------
-- Untuk monitoring & dashboard (siapa online).
-- Catatan: di v1 single-instance, state aktif boleh di memori;
-- tabel ini untuk audit/monitoring. Saat multi-instance (TAHAP 9),
-- presence pindah ke Redis.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connections (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  app_id        VARCHAR(64)     NOT NULL,
  socket_id     VARCHAR(64)     NOT NULL,                  -- id socket.io
  user_id       VARCHAR(128)    NULL,                      -- dari claim "sub" JWT
  connected_at  TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  KEY idx_conn_app (app_id),
  KEY idx_conn_socket (socket_id),
  KEY idx_conn_user (app_id, user_id),

  CONSTRAINT fk_conn_app FOREIGN KEY (app_id)
    REFERENCES apps (app_id) ON DELETE CASCADE   -- koneksi ephemeral, ikut terhapus
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- Tabel 3: event_log  — AUDIT TRAIL (opsional: billing/debug/analytics)
-- ------------------------------------------------------------
-- Log setiap event yang dipublish. RT TIDAK menyimpan isi payload
-- (privasi + ukuran) — hanya metadata routing.
-- TIDAK pakai FK ke apps: log audit harus tetap ada walau app dihapus.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS event_log (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  app_id        VARCHAR(64)     NOT NULL,
  channel       VARCHAR(255)    NOT NULL,                  -- channel asli (tanpa namespace internal)
  event         VARCHAR(128)    NOT NULL,                  -- nama event bebas, contoh: "order.updated"
  delivered_to  INT UNSIGNED    NOT NULL DEFAULT 0,        -- jumlah subscriber yang menerima
  created_at    TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  KEY idx_log_app_time (app_id, created_at),               -- query per-app per-rentang waktu (billing)
  KEY idx_log_channel (app_id, channel)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
