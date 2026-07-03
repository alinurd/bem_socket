// src/services/crypto.js
// Helper kriptografi: hashing api_secret, encrypt/decrypt jwt_secret, generate kredensial.
// Semua pakai modul `crypto` bawaan Node.js — tanpa dependency native.

const crypto = require('crypto');
const config = require('../config/env');

// ============================================================
// 1. HASHING api_secret (1-arah, untuk verify publisher REST)
// ------------------------------------------------------------
// Pakai scrypt (memory-hard). Format simpan: "scrypt$<salt>$<hash>"
// ============================================================

function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(secret, salt, 64);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function verifySecret(secret, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;

  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const derived = crypto.scryptSync(secret, salt, expected.length);

  // timingSafeEqual butuh panjang sama
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// ============================================================
// 2. ENCRYPT / DECRYPT jwt_secret (2-arah, AES-256-GCM)
// ------------------------------------------------------------
// jwt_secret HARUS bisa di-decrypt (untuk verify JWT), jadi
// di-encrypt, BUKAN di-hash. Format: "gcm$<iv>$<tag>$<ciphertext>"
// ============================================================

function getEncryptionKey() {
  const keyHex = config.encryptionKey;
  if (!keyHex) {
    throw new Error(
      'ENCRYPTION_KEY belum di-set di .env. Generate dengan: npm run gen:key'
    );
  }
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== 32) {
    throw new Error(
      `ENCRYPTION_KEY harus 32-byte (64 karakter hex), sekarang ${key.length} byte.`
    );
  }
  return key;
}

function encrypt(plaintext) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12); // 96-bit IV, standar untuk GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(plaintext), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `gcm$${iv.toString('hex')}$${tag.toString('hex')}$${ciphertext.toString('hex')}`;
}

function decrypt(payload) {
  const key = getEncryptionKey();
  const [scheme, ivHex, tagHex, dataHex] = String(payload).split('$');
  if (scheme !== 'gcm' || !ivHex || !tagHex || !dataHex) {
    throw new Error('Format ciphertext tidak valid');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}

// ============================================================
// 3. GENERATE kredensial
// ============================================================

function generateApiKey() {
  return `pk_live_${crypto.randomBytes(24).toString('hex')}`;
}

function generateApiSecret() {
  return `sk_live_${crypto.randomBytes(32).toString('hex')}`;
}

// 32-byte hex untuk ENCRYPTION_KEY (dipakai script gen:key)
function generateEncryptionKey() {
  return crypto.randomBytes(32).toString('hex');
}

module.exports = {
  hashSecret,
  verifySecret,
  encrypt,
  decrypt,
  generateApiKey,
  generateApiSecret,
  generateEncryptionKey,
};
