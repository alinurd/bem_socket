// src/db/repositories/appsRepository.js
// Repository tabel `apps` — SATU-SATUNYA tempat SQL untuk apps.
// Otomatis mengurus crypto-at-rest:
//   - api_secret  -> di-HASH (scrypt) saat create
//   - jwt_secret  -> di-ENCRYPT (AES-256-GCM) saat create, di-DECRYPT saat dipakai verify

const crypto = require('crypto');
const pool = require('../pool');
const cryptoSvc = require('../../services/crypto');

/** Generate app_id acak, contoh: "app_3f9a1c..." */
function generateAppId() {
  return `app_${crypto.randomBytes(6).toString('hex')}`;
}

/**
 * Buat app baru.
 * @param {Object} input
 * @param {string}  input.name        display name (wajib)
 * @param {string} [input.app_id]     kalau kosong → di-generate
 * @param {string} [input.jwt_secret] HS256: secret penandatangan. Kosong → di-generate.
 *                                     RS256: PUBLIC KEY app (PEM).
 * @param {string} [input.jwt_alg]    'HS256' (default) | 'RS256'
 * @param {Object} [input.settings]   konfigurasi bebas
 * @returns {Promise<Object>} app + KREDENSIAL PLAINTEXT (api_secret, jwt_secret)
 *                            yang HANYA muncul sekali ini.
 */
async function create(input) {
  if (!input || !input.name) {
    throw new Error('name wajib diisi');
  }

  const appId = input.app_id || generateAppId();
  const jwtAlg = input.jwt_alg || 'HS256';

  // Kredensial publish
  const apiKey = cryptoSvc.generateApiKey();
  const apiSecret = cryptoSvc.generateApiSecret();
  const apiSecretHash = cryptoSvc.hashSecret(apiSecret);

  // Secret penandatangan JWT
  // HS256: generate kalau tidak diberikan. RS256: wajib diberikan (public key).
  let jwtSecret = input.jwt_secret;
  if (!jwtSecret) {
    if (jwtAlg === 'RS256') {
      throw new Error('RS256 membutuhkan public key di field jwt_secret');
    }
    jwtSecret = crypto.randomBytes(32).toString('hex');
  }
  const jwtSecretEnc = cryptoSvc.encrypt(jwtSecret);

  const settings = input.settings ? JSON.stringify(input.settings) : null;

  await pool.query(
    `INSERT INTO apps
       (app_id, name, api_key, api_secret_hash, jwt_secret_enc, jwt_alg, settings)
     VALUES
       (:app_id, :name, :api_key, :api_secret_hash, :jwt_secret_enc, :jwt_alg, :settings)`,
    {
      app_id: appId,
      name: input.name,
      api_key: apiKey,
      api_secret_hash: apiSecretHash,
      jwt_secret_enc: jwtSecretEnc,
      jwt_alg: jwtAlg,
      settings,
    }
  );

  // Kembalikan kredensial plaintext SEKALI INI saja.
  return {
    app_id: appId,
    name: input.name,
    api_key: apiKey,
    api_secret: apiSecret, // plaintext — tidak bisa diambil lagi nanti
    jwt_secret: jwtSecret, // plaintext — simpan baik-baik (untuk sign JWT)
    jwt_alg: jwtAlg,
    settings: input.settings || null,
    status: 'active',
  };
}

/** Cari app by api_key (dipakai saat connect & publish). Return row mentah atau null. */
async function findByApiKey(apiKey) {
  const rows = await pool.query('SELECT * FROM apps WHERE api_key = :api_key LIMIT 1', {
    api_key: apiKey,
  });
  return rows[0] || null;
}

/** Cari app by app_id. Return row mentah atau null. */
async function findById(appId) {
  const rows = await pool.query('SELECT * FROM apps WHERE app_id = :app_id LIMIT 1', {
    app_id: appId,
  });
  return rows[0] || null;
}

/** Daftar apps (TANPA secret) untuk admin. */
async function list({ limit = 50, offset = 0 } = {}) {
  return pool.query(
    `SELECT app_id, name, api_key, jwt_alg, status, created_at, updated_at
       FROM apps
      ORDER BY created_at DESC
      LIMIT :limit OFFSET :offset`,
    { limit: Number(limit), offset: Number(offset) }
  );
}

/** Update field yang diizinkan: name, status, settings. */
async function update(appId, fields) {
  const sets = [];
  const params = { app_id: appId };

  if (fields.name !== undefined) {
    sets.push('name = :name');
    params.name = fields.name;
  }
  if (fields.status !== undefined) {
    if (!['active', 'disabled'].includes(fields.status)) {
      throw new Error("status harus 'active' atau 'disabled'");
    }
    sets.push('status = :status');
    params.status = fields.status;
  }
  if (fields.settings !== undefined) {
    sets.push('settings = :settings');
    params.settings = fields.settings ? JSON.stringify(fields.settings) : null;
  }

  if (sets.length === 0) return findById(appId);

  await pool.query(`UPDATE apps SET ${sets.join(', ')} WHERE app_id = :app_id`, params);
  return findById(appId);
}

/** Hapus app. */
async function remove(appId) {
  const res = await pool.query('DELETE FROM apps WHERE app_id = :app_id', {
    app_id: appId,
  });
  return res.affectedRows > 0;
}

// ---- Helper crypto yang bergantung pada data app ----

/** Verifikasi api_secret plaintext terhadap hash tersimpan. */
function verifyApiSecret(app, plaintextSecret) {
  if (!app) return false;
  return cryptoSvc.verifySecret(plaintextSecret, app.api_secret_hash);
}

/** Ambil secret/kunci verifikasi JWT (decrypt) dari row app. */
function getJwtVerificationKey(app) {
  return cryptoSvc.decrypt(app.jwt_secret_enc);
}

/** Bentuk publik (tanpa secret) untuk dikembalikan ke admin. */
function toPublic(app) {
  if (!app) return null;
  return {
    app_id: app.app_id,
    name: app.name,
    api_key: app.api_key,
    jwt_alg: app.jwt_alg,
    settings: app.settings,
    status: app.status,
    created_at: app.created_at,
    updated_at: app.updated_at,
  };
}

module.exports = {
  create,
  findByApiKey,
  findById,
  list,
  update,
  remove,
  verifyApiSecret,
  getJwtVerificationKey,
  toPublic,
  generateAppId,
};
