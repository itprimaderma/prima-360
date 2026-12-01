# Arsitektur & susunan folder

Prima 360 = React (Vite) di browser + Supabase (Postgres, Auth, Storage) + Netlify Functions untuk sync Jubelio.
Jubelio tetap sumber utama data pelanggan dan transaksi; aplikasi membaca, menambah analisis, dan mengelola follow up.

```
src/
  main.tsx            titik masuk: provider, router (dibangun dari src/app/routes.ts)
  app/                kerangka aplikasi
    routes.ts         SATU tabel rute: path, judul, ikon, peran, loader (code splitting), menu & tab
    Layout.tsx        sidebar, tab bagian, pencarian atas, skip link, fokus & scroll saat pindah halaman
    Guide.tsx         Ctrl+K, bantuan per halaman, panduan awal
    help.ts           teks bantuan per path
    StatusPages.tsx   memuat / tidak punya akses / 404
  components/         komponen UI tanpa logika bisnis (ui.tsx: tombol, kartu, tabel, Sheet + useDialog, …)
  domain/             aturan bisnis, dipakai browser DAN server (netlify/, scripts/)
    permissions.ts    peta hak akses per peran — cermin dari database (RLS & fungsi)
    username.ts       peran, username → email, aturan password
    focus.ts          channel yang ditampilkan (Jubelio POS)
    jubelio-map.ts    pemetaan data Jubelio → baris database
    recommend.ts, labels.ts, skin-labels.ts
  lib/                infrastruktur & utilitas umum (supabase client + tipe database, format, csv/xlsx, error reporter, …)
  features/<fitur>/   satu folder per fitur: halaman + komponen + query + tes miliknya
    auth, customers, dashboard, tasks, followups, forms (QR), linevu, sales, products, rules,
    sync, users, audit, storage, data-quality
  pdf/                parser PDF LineVu (pdf.js + OCR), diuji dengan set data emas
netlify/
  functions/          endpoint (admin-users, sync-run) dan jadwal (sync-scheduled, sync-hourly, sync-jubelio-background)
  lib/                mesin sync & klien Jubelio (server saja)
supabase/
  migrations/         skema, RLS, fungsi — satu-satunya cara mengubah database
  tests/              tes database (RLS, peran, sync, keamanan) terhadap Supabase lokal
scripts/
  ops/                operasional: backup/restore/drill, cek kesehatan, deploy, CLI cloud & staging, sync lokal, akun pertama
  dev/                pengembangan: runner E2E, aset OCR, ikon PWA
  research/           alat riset parser LineVu (M0): spike, evaluasi set data emas, referensi digit, probe Jubelio
e2e/                  Playwright: alur utama, peran, rute & keyboard, aksesibilitas (axe), tampilan HP, screenshot
docs/                 panduan (backup, staging, keamanan, arsitektur, alur data POS)
public/               ikon PWA, manifest, service worker, halaman offline
```

## Aturan main

- **Halaman baru**: buat `src/features/<fitur>/<Nama>Page.tsx`, lalu tambahkan satu baris di `src/app/routes.ts`
  (path, judul, ikon, peran, loader). Router, menu, Ctrl+K, judul tab, dan preload mengikuti otomatis.
- **Hak akses**: tambah/ubah di `src/domain/permissions.ts` **dan** di database (RLS/fungsi, migrasi baru).
  Menyembunyikan tombol tidak pernah menjadi satu-satunya penjaga.
- **Database**: hanya lewat migrasi baru di `supabase/migrations/`; setelah itu `npm run db:types`.
  Tes `supabase/tests/security.test.ts` gagal bila objek baru terbuka untuk pengguna tanpa login.
- **Tes**: unit di samping file (`*.test.ts`), database di `supabase/tests/`, browser di `e2e/`.
- **Modul `domain/`** tidak boleh mengimpor React atau Supabase (dipakai juga oleh server dan skrip).
