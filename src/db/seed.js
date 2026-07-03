// src/db/seed.js
// Buat app pertama lewat command line.
// Cara pakai: npm run seed -- "Nama App"
//   contoh:   npm run seed -- "Mismass"

const pool = require('./pool');
const appsRepo = require('./repositories/appsRepository');

async function seed() {
  const name = process.argv[2] || 'Demo App';

  const app = await appsRepo.create({ name });

  console.log('\n========================================');
  console.log('✅ App berhasil dibuat!');
  console.log('========================================');
  console.log('app_id     :', app.app_id);
  console.log('name       :', app.name);
  console.log('api_key    :', app.api_key);
  console.log('api_secret :', app.api_secret);
  console.log('jwt_secret :', app.jwt_secret);
  console.log('jwt_alg    :', app.jwt_alg);
  console.log('========================================');
  console.log('⚠️  SIMPAN api_secret & jwt_secret SEKARANG.');
  console.log('   Keduanya TIDAK bisa dilihat lagi setelah ini.');
  console.log('   - api_key + api_secret  -> untuk publish (REST)');
  console.log('   - jwt_secret            -> untuk sign capability JWT user');
  console.log('========================================\n');
}

seed()
  .then(() => pool.close())
  .then(() => process.exit(0))
  .catch(async (err) => {
    console.error('❌ Seed gagal:', err.message);
    await pool.close().catch(() => {});
    process.exit(1);
  });
