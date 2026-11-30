# Staging (F23)

Staging = **proyek Supabase kedua** (akun kantor) untuk mencoba migrasi dan fitur baru dengan data mirip asli
sebelum menyentuh production. Aplikasinya dijalankan dari komputer ini (`npm run dev:staging`), jadi tidak memakai
kredit Netlify dan tidak bisa tidak sengaja memakai data production.

## Menyiapkan (sekali)

1. Di https://supabase.com/dashboard (login akun kantor) → **New project**, nama `prima-360-staging`, region Singapore,
   simpan password database di pengelola sandi.
2. Salin `.env.staging.example` menjadi `.env.staging` (dikecualikan dari Git) dan isi dari
   *Project Settings → API* dan *Database* proyek staging:
   `STAGING_PROJECT_REF`, `STAGING_DB_PASSWORD`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`,
   `SUPABASE_SERVICE_ROLE_KEY`. Token CLI (`SUPABASE_ACCESS_TOKEN`) dan akun Jubelio diambil dari `.env`.
3. Terapkan semua migrasi ke staging:
   ```bash
   npm run sb:staging -- db push --remote
   ```
4. Buat admin staging dan isi data dari Jubelio (baca-saja):
   ```bash
   npm run admin:create -- <username> "Nama" --env .env.staging
   npm run sync:local -- --staging
   ```
5. Di *Authentication → URL Configuration* proyek staging, isi Site URL `http://localhost:5175`.

Semua perintah staging memeriksa `.env.staging` lebih dulu dan **menolak berjalan** bila ada kunci yang kosong atau
masih menunjuk ke production (kunci yang hilang tidak boleh diam-diam diambil dari `.env`).

## Alur rilis dengan staging

1. Kembangkan dan uji di lokal (`npm test`, `npm run test:e2e`).
2. `npm run sb:staging -- db push --remote` → migrasi baru ke staging.
3. `npm run dev:staging` → http://localhost:5175, coba fitur dengan data staging.
4. Bila baik: rilis ke production (`npm run sb:cloud -- db push --remote`, lalu `npm run deploy:prod`) sesuai keputusan pemilik produk.

Catatan: proyek Supabase Free dijeda setelah 7 hari tanpa aktivitas; buka dashboard dan tekan *Restore* bila perlu.
