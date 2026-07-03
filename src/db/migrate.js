// src/db/migrate.js
// Script migrasi: buat database (kalau belum ada) lalu jalankan schema.sql.
// Jalankan: npm run migrate

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../config/env');
const logger = require('../services/logger');

async function migrate() {
  const { host, port, user, password, database } = config.db;

  // Validasi nama database (cegah injection di CREATE DATABASE)
  if (!/^[A-Za-z0-9_]+$/.test(database)) {
    throw new Error(`DB_NAME tidak valid: "${database}"`);
  }

  // ---- Step 1: pastikan database ada ----
  const root = await mysql.createConnection({ host, port, user, password });
  await root.query(
    `CREATE DATABASE IF NOT EXISTS \`${database}\` ` +
      `CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
  );
  await root.end();
  logger.info(`Database "${database}" siap`);

  // ---- Step 2: jalankan schema.sql ----
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');

  const conn = await mysql.createConnection({
    host,
    port,
    user,
    password,
    database,
    multipleStatements: true, // schema.sql berisi banyak statement
  });
  await conn.query(sql);
  await conn.end();

  logger.info('Migrasi selesai — tabel apps, connections, event_log siap');
}

migrate()
  .then(() => process.exit(0))
  .catch((err) => {
    logger.error('Migrasi gagal', { error: err.message });
    console.error(err);
    process.exit(1);
  });
