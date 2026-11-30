# Prima 360 — Customer 360° (Jubelio + LineVu)

Spesifikasi: [PRD.md](PRD.md) · Laporan spike: [docs/m0-laporan.md](docs/m0-laporan.md)

## Menjalankan secara lokal

Butuh: Node 22+, Docker Desktop.

```bash
npm install
npm run db:start          # Supabase lokal di port 5434x (API http://127.0.0.1:54341, Studio http://127.0.0.1:54343)
npm run admin:create -- <username> "Nama Lengkap" --env .env.development.local   # admin pertama, password dicetak sekali
npm run dev               # http://localhost:5173 (Netlify Functions ikut dilayani di /.netlify/functions/*)
```

`.env.development.local` (dikecualikan dari Git) berisi URL dan kunci Supabase lokal dari `npx supabase status -o env`:

```
VITE_SUPABASE_URL=http://127.0.0.1:54341
VITE_SUPABASE_ANON_KEY=<ANON_KEY>
SUPABASE_URL=http://127.0.0.1:54341
SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY>
```

Perintah lain:

| Perintah | Fungsi |
|---|---|
| `npm test` | Unit test + uji RLS dan mesin sync (jika Supabase lokal berjalan) |
| `npm run test:e2e` | Uji browser (Playwright + Chrome terpasang) terhadap build production dengan CSP `netlify.toml` dan Supabase lokal: unggah 2 PDF contoh (= set data emas) dan profil 360° (grafik, pembanding, foto). Screenshot di `test-results/` |
| `npm run test:golden` | Uji parser PDF pada set data emas (jika `fixtures-private/` ada); dipisah karena OCR berat membuat uji Supabase lokal tidak stabil |
| `npm run typecheck` | Pemeriksaan TypeScript |
| `npm run db:reset` | Buat ulang DB lokal dari `supabase/migrations` (data lokal hilang) |
| `npm run eval:golden` | Akurasi parser PDF terhadap `fixtures/golden.json` |
| `npm run probe:jubelio` | Cek baca-saja API Jubelio (butuh `JUBELIO_*` di `.env`) |
| `npm run backup:drill` | Latihan restore di Supabase lokal: backup → hapus database → restore → bandingkan semua tabel, login, foto |
| `npm run sync:local` | Sync Jubelio asli (baca-saja) ke Supabase **lokal**, tanpa Netlify; `-- --cloud` ke proyek cloud (dipakai untuk backfill pertama, hemat kredit Netlify) |

## Struktur

```
src/features/   auth, admin (pengguna, penyimpanan), sync, dashboard, linevu, customers (daftar, profil 360°), followups (WA, template)
src/lib/        supabase, username, phone (§7.2), photo (kompresi otomatis), jubelio-map, format, labels, skin-labels
src/pdf/        parser LineVu: template.ts (koordinat), extract, digits, validate
netlify/functions/  admin-users (FR-A2), sync-run (tombol Sync), sync-scheduled (02.00 WIB), sync-hourly (09–18 WIB), sync-jubelio-background
netlify/lib/        jubelio (klien API), sync (mesin sync), server (helper bersama)
supabase/migrations/ skema + RLS + grant (wajib eksplisit, lihat PRD §13)
supabase/tests/      uji RLS, sync (API Jubelio tiruan), LineVu, pelanggan, follow up/dashboard/hapus permanen
e2e/                 uji browser Playwright (npm run test:e2e)
```

## Menyiapkan cloud (sekali)

1. **Supabase:** buat proyek, lalu `npx supabase link --project-ref <ref>` dan `npx supabase db push`.
   Di dashboard → Authentication: **matikan "Allow new users to sign up"**, panjang password minimal **10**, konfirmasi email **mati**.
   (Pengaturan di `supabase/config.jsonc` hanya berlaku untuk stack lokal.)
2. **Admin pertama:** isi `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` proyek cloud di `.env`, lalu `npm run admin:create -- <username> "Nama"`.
3. **Netlify:** hubungkan repo dengan **production branch = `production`** (bukan `main`) dan branch deploys = None.
   Env var: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (scope Builds), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
   `JUBELIO_EMAIL`, `JUBELIO_PASSWORD` (scope Functions; yang rahasia ditandai secret), opsional `BACKFILL_FROM`
   (tanggal awal riwayat order; kosong = semua riwayat). Situs harus **publik**: function sync saling memanggil lewat URL situs.

## Sync Jubelio (M2)

- Terjadwal 02.00 WIB (`sync-scheduled`), atau tombol **Sync Sekarang** di halaman Sinkronisasi (admin, BA).
- Urutan per run: produk → semua kontak → order. Sync pertama mengambil seluruh riwayat order (±21 ribu, beberapa
  menit; background function menyambung dirinya sendiri tiap 12 menit). Setelah itu hanya order yang berubah.
- Satu pelanggan per nomor HP valid; pembeli marketplace (nomor tersamar) menjadi pelanggan sendiri per kontak.
- Order yang detailnya gagal diambil dicoba lagi di sync berikutnya. Run yang macet > 20 menit ditandai gagal.

## Unggah LineVu (M3)

- PDF dibaca **di browser** (pdf.js + Tesseract dengan aset sendiri di `/ocr`, disalin otomatis oleh
  `scripts/copy-ocr-assets.ts`); PDF tidak pernah dikirim ke server. Halaman dirender satu per satu agar ringan di tablet.
- BA memeriksa nilai (kuning = perlu dicek, merah = tidak valid), mencentang persetujuan, lalu menautkan ke pelanggan
  (kandidat Kuat / Perlu dicek / Lemah), membuat pelanggan baru, atau "Tautkan nanti" (masuk Review Penggabungan).
- Simpan = 11 foto WebP ke bucket privat + satu transaksi `save_skin_analysis`. Gagal di tengah → foto dibersihkan.
- Butuh browser yang bisa membuat WebP (Chrome / Edge / Firefox; Safari lama tidak).

## Profil pelanggan (M4)

- **Pelanggan**: daftar dengan paginasi di server (`customer_search`), cari nama/HP, filter sumber, channel, cek kulit,
  tipe kulit, total belanja, tanggal transaksi. Belanja = order berstatus **Selesai** saja. Filter tersimpan di URL.
- **Profil 360°** (`customer_detail`): Ringkasan (belanja, channel favorit, hasil kulit terakhir, follow up, catatan
  internal + "jangan dihubungi"), Transaksi (dengan item), Analisis Kulit (grafik perkembangan, per metrik vs kelompok
  usia, pembanding dua tanggal dengan foto; dikelompokkan per orang bila satu nomor dipakai keluarga), Follow Up.
- Role developer melihat nomor HP tersamar dan tanpa alamat/email (FR-C2).

## Follow up, dashboard, backup (M5)

- **Follow up** (tab Follow Up di profil, menu Follow Up): pilih produk dari SKU Jubelio atau teks bebas, template, tanggal;
  **Buka WhatsApp** membuka `wa.me` dengan pesan terisi, BA menekan kirim sendiri lalu menandai status
  (direncanakan → terkirim → dibalas → membeli / batal; waktu & pelaku tercatat). Pelanggan "jangan dihubungi" tidak bisa dikirimi.
- **Template WA** (admin mengubah): variabel `{nama}`, `{produk}`, `{tanggal_cek}`, `{ringkasan_kulit}`; 4 draf awal.
- **Ringkasan** = dashboard: pelanggan, omzet per bulan per channel, tipe & masalah kulit, peluang penjualan, follow up
  hari ini/terlambat, review, sync, pembelian ulang. **Penyimpanan** (admin/developer): pemakaian foto vs 1 GB.
- **Hapus permanen** (admin, di Ringkasan profil): pelanggan + analisis + foto + follow up; order Jubelio tetap sebagai
  penjualan tanpa nama dan kontaknya tidak diimpor lagi oleh sync.
- **Backup mingguan terenkripsi** lewat GitHub Actions + prosedur restore: [docs/backup-restore.md](docs/backup-restore.md).

## Sprint 1 — fokus Primaderma Center

- **Data POS lengkap**: penjual (= BA), kasir, metode bayar, promo & hadiah, poin; detail kontak pelanggan toko
  (tanggal daftar, tanggal lahir, jenis kelamin) dibaca mingguan. Order POS lama dibaca ulang sekali (`ORDER_DETAIL_VERSION`).
- **Pelanggan Toko** = pernah belanja di POS, kategori Primaderma Center/HO/Event/Atopan, atau pernah cek LineVu.
  Daftar pelanggan & dashboard default ke segmen ini. **Member** = pernah belanja di POS (aturan membership menyusul).
- **BA**: penjual Jubelio ditautkan ke akun di halaman Pengguna → "Pelanggan saya", kinerja BA di dashboard.
- **Kualitas Data** (admin/developer): yang perlu dirapikan di Jubelio. Alur kasir: [docs/alur-data-pos.md](docs/alur-data-pos.md).
- **Sync per jam** 09.00–18.00 WIB (`sync-hourly`): order yang berubah + pelanggan baru dari kasir; sync lengkap tetap 02.00.
- **Tampilan baru**: token desain di `src/index.css` (coral #FF9D9D + navy #293681, kontras WCAG dicek), komponen di
  `src/components/ui.tsx`, ikon Lucide, font Inter (self-hosted). Screenshot: `npm run test:e2e -- e2e/screens.spec.ts`.

## Rilis ke production

Push ke GitHub tidak men-deploy apa pun (plan Free memblokir build dari push ke repo private oleh non-anggota tim Netlify). Rilis dilakukan dari komputer ini dengan token Netlify akun kantor (`NETLIFY_AUTH_TOKEN` + `NETLIFY_SITE_ID` di `.env`), ≤ 2×/minggu (kuota gratis 300 kredit/bulan, ±15 kredit per deploy production):

```bash
git push origin main:production   # tandai versi yang dirilis
npm run deploy:prod               # build lokal + deploy production
```

Uji dulu dengan `npm run dev:cloud` (http://localhost:5174, terhubung ke Supabase cloud) atau lewat Deploy Preview dari pull request (gratis).
