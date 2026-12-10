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
| `npm run test:e2e` | Uji browser (Playwright + Chrome terpasang) terhadap build production dengan CSP `netlify.toml` dan Supabase lokal: impor 2 PDF contoh (= set data emas), daftar & perbandingan analisis kulit, hapus (admin), dan profil 360° (grafik, foto). Screenshot di `test-results/` |
| `npm run test:golden` | Uji parser PDF pada set data emas (jika `fixtures-private/` ada); dipisah karena OCR berat membuat uji Supabase lokal tidak stabil |
| `npm run typecheck` | Pemeriksaan TypeScript |
| `npm run db:reset` | Buat ulang DB lokal dari `supabase/migrations` (data lokal hilang) |
| `npm run eval:golden` | Akurasi parser PDF terhadap `fixtures/golden.json` |
| `npm run probe:jubelio` | Cek baca-saja API Jubelio (butuh `JUBELIO_*` di `.env`) |
| `npm run backup:drill` | Latihan restore di Supabase lokal: backup → hapus database → restore → bandingkan semua tabel, login, foto |
| `npm run sync:local` | Sync Jubelio asli (baca-saja) ke Supabase **lokal**, tanpa Netlify; `-- --cloud` ke proyek cloud (dipakai untuk backfill pertama, hemat kredit Netlify) |
| `npm run db:types` | Perbarui `src/lib/database.types.ts` dari skema Supabase lokal setelah menambah migrasi (CI menolak bila basi) |
| `npm run dev:staging` / `sb:staging` | Aplikasi / Supabase CLI terhadap proyek **staging** dari `.env.staging` (lihat `docs/staging.md`) |
| `npx tsx scripts/dev/build-icons.ts` | Render ulang ikon PWA dari `public/icons/*.svg` |

## Struktur

Peta folder dan aturan main (halaman baru, hak akses, migrasi, tes): **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.
Lapisan keamanan dan daftar periksa saat rilis: **[docs/SECURITY.md](docs/SECURITY.md)**.

```
src/app/        tabel rute (routes.ts), layout, Ctrl+K & bantuan, halaman status
src/domain/     aturan bisnis bersama browser & server: peran & hak akses, fokus POS, pemetaan Jubelio, label
src/lib/        infrastruktur & utilitas: supabase + tipe database, format, csv/xlsx, error reporter
src/features/   satu folder per fitur (customers, tasks, followups, forms, linevu, sales, users, audit, …)
src/pdf/        parser LineVu
netlify/        functions (endpoint & jadwal sync) + lib (mesin sync, klien Jubelio)
supabase/       migrations (skema, RLS, fungsi) + tests (database)
scripts/        ops/ (backup, kesehatan, deploy, staging) · dev/ (E2E, aset) · research/ (alat riset M0)
e2e/            Playwright (alur, peran, rute, aksesibilitas, HP)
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

## Analisis Kulit LineVu (impor PDF, Des 2026)

Spesifikasi: [docs/fitur-linevu-import/SPEK-FITUR-IMPOR-LINEVU.md](docs/fitur-linevu-import/SPEK-FITUR-IMPOR-LINEVU.md).
Menu *Analisis Kulit* = tab Daftar (`/analisis-kulit`), Impor PDF (`/analisis-kulit/tambah`, BA ke atas) dan Review.

- **Impor**: PDF dibaca **di browser** (pdf.js + Tesseract dengan aset sendiri di `/ocr`, disalin otomatis oleh
  `scripts/dev/copy-ocr-assets.ts`); PDF tidak pernah dikirim ke server. Hanya area yang dibaca yang dirender; ±3 detik per PDF.
  Kolom ragu kuning, nama hasil OCR selalu ditandai; nilai per zona wajah tidak dibaca. No HP wajib: nomor yang dikenal
  langsung tertaut, nomor baru membuat pelanggan baru, "nomor dipakai keluarga" masuk Review. Persetujuan customer wajib.
- **Simpan** lewat fungsi `linevu-save` (`netlify/functions/linevu-save.mts`): validasi ulang semua isian, 11 foto diperiksa
  (WebP asli, ≤ 500 KB, ≤ 1000 px) lalu di-encode ulang dengan sharp ke `<id>/<uuid>.webp`, kemudian satu transaksi
  `save_skin_analysis`. PDF yang sama dua kali → 409 dengan tautan ke hasil lama. Gagal di tengah → foto dibersihkan.
- **Daftar** (`skin_analysis_list`): satu baris per pelanggan, pemeriksaan terakhir + jumlah, cari nama/HP.
- **Detail** (`/analisis-kulit/:id`): selalu pemeriksaan terakhir; pemeriksaan lama dibuka sebagai `?banding=<id>`.
  Per metrik status & angka sebelum → sesudah, foto berdampingan, label membaik/memburuk/tetap/berubah menurut status
  LineVu saja (`src/domain/skin-verdict.ts`). Fitzpatrick Tipe I–VI, lingkar hitam Level 1 hijau … 4 merah.
- **Hapus** (admin): `delete_skin_analysis` menghapus baris dalam satu transaksi, lalu fotonya; pelanggan tetap.
- Butuh browser yang bisa membuat WebP (Chrome / Edge / Firefox; Safari lama tidak) dan HTTPS (`crypto.subtle`).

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

## Sprint 2 — kerja harian BA & penjualan

- **Kartu Pelanggan**: ketik di pencarian atas → hasil langsung → Enter/klik membuka panel ringkas (member, segmen, BA,
  belanja & kulit terakhir, saran produk, catatan; tombol Follow up / WhatsApp / Profil). Bisa dibuka dari Tugas & Ringkasan.
- **Tugas Hari Ini** (`/tugas`, `tasks_today`): follow up jatuh tempo, ulang tahun 7 hari, sapa member baru, saran follow up
  dari aturan, cek kulit tanpa belanja, pelanggan perlu perhatian. "Buat follow up" (template terisi) atau "Lewati".
  BA melihat pelanggannya sendiri bila sudah ditautkan ke penjual Jubelio. Badge angka di menu (`nav_counts`).
- **Linimasa** di profil (`customer_timeline`), notifikasi toast setelah aksi.
- **Aturan Otomatis** (`/aturan`, admin): saran produk dari hasil kulit (`product_rules`) dan saran follow up N hari setelah
  belanja (`followup_rules`). Semuanya hanya saran; BA yang mengirim.
- **Atribusi**: pembelian ≤ 14 hari setelah follow up terkirim (`followup_attribution`), konversi di Ringkasan.
- **Segmen RFM** (`customer_rfm`): Setia, Potensial, Baru, Perlu perhatian, Hampir hilang, Tidak aktif — ambang dari pola
  belanja toko (median jeda 25 hari, p90 112 hari). Filter & badge di Pelanggan, distribusi di Ringkasan.

## Sprint 3 — data rapi, admin, kemudahan pakai, operasional

- **Gabung pelanggan** (FR-M3, `merge_customers` / `unmerge_customers`): dari
  Kualitas Data → *Kemungkinan pelanggan ganda* (nama mirip ≥ 80%, salah satunya tanpa nomor valid). Order, kontak Jubelio,
  hasil LineVu, follow up pindah; field kosong diisi; bisa **dibatalkan** dari *Riwayat penggabungan*. Sync berikutnya
  tidak membuat ulang pelanggan yang sudah digabung.
- **Ekspor CSV** (admin) di Pelanggan: semua hasil filter (maks. 10.000), siap Excel (`;`, UTF-8, nomor HP tetap teks),
  tercatat di Audit Log.
- **Audit Log** (`/audit`, admin & developer): aktivitas (masuk, ekspor, gabung, hapus, pengguna, LineVu, follow up) dengan
  filter, dan tab **Error aplikasi** (`client_errors`, diisi otomatis dari browser; nomor HP disamarkan).
- **PWA**: bisa dipasang di tablet/HP (*Tambahkan ke layar utama*), halaman offline; tampilan HP tanpa geser ke samping
  (diuji `e2e/phone.spec.ts`), daftar pelanggan jadi kartu di HP.
- **Perintah cepat** `Ctrl + K`: buka halaman, cari pelanggan, perintah. **Bantuan** per halaman (tombol atau `?`) dan
  **panduan awal** sekali per pengguna.
- **Operasional**: GitHub Actions `CI` (typecheck, unit + DB test dengan Supabase di Docker, tipe DB, build) dan
  `Cek kesehatan` (08.00 & 19.30 WIB; gagal → email GitHub bila sync macet/gagal > 36 jam atau error aplikasi ≥ 25/hari).
  Tipe database otomatis (`npm run db:types`). Staging: `docs/staging.md`.

## Sprint 4 — fokus Jubelio POS, ekspor penjualan, tampilan padat

- **Mode fokus POS**: semua layar dan statistik hanya menghitung transaksi toko (Jubelio POS); order online tetap
  tersimpan di database. Diatur di satu tempat: fungsi `public.focus_channels()` (dan `src/domain/focus.ts` untuk baca
  tabel langsung). Pembeli yang hanya belanja online tidak tampil di daftar/pencarian.
- **Perbaikan data**: jumlah barang transaksi POS dibaca dari `qty_in_base` (Jubelio mengirim `qty = 0`);
  `ORDER_DETAIL_VERSION = 3` membuat sync membaca ulang detail POS sekali.
- **Follow up H+7** setelah setiap pembelian di toko (aturan "Tanya kabar setelah belanja"), menyebut semua produk
  transaksi itu; member baru yang sudah jatuh tempo H+7 hanya mendapat satu tugas.
- **Penjualan** (`/penjualan`, admin): periode Hari ini … Tahun lalu atau tanggal bebas, ringkasan di layar, unduh
  **Excel (.xlsx)** 7 sheet (`sales_export`, writer kecil `src/lib/xlsx.ts` dengan fflate); tercatat di Audit Log.
- **Ringkasan**: "Pelanggan baru kembali ≤ 60 hari" (12 bulan terakhir); Kinerja BA menampilkan bulan lalu bila bulan
  ini belum ada transaksi.
- **Tampilan padat**: tombol/input 36 px dengan mouse dan tetap 44 px di layar sentuh (`pointer-coarse`), kartu/tabel/
  header lebih rapat, lebar konten sampai 1680 px, grid 3 kolom di desktop dan 2 di tablet, Tugas Hari Ini tanpa
  celah (kelompok kosong jadi satu baris), profil dua kolom bertumpuk.

### Penyederhanaan tampilan (Des 2026)

- **Menu ringkas** (`src/app/routes.ts`): 7 menu. *Analisis Kulit* = tab Daftar + Impor PDF + Review; *Pengaturan* = tab Template WA, Aturan,
  Sinkronisasi, Kualitas Data, Pengguna, Penyimpanan, Audit Log (tab sesuai peran). Alamat lama tetap berlaku.
- **Ringkasan**: angka utama, grafik omzet, Kinerja BA, Segmen, Follow up → pembelian; kartu kulit hanya bila ada data.
- **Profil 3 tab**: Ringkasan (termasuk daftar follow up), Riwayat (linimasa / tabel transaksi), Analisis Kulit;
  "Buat follow up" membuka panel samping. `?tab=linimasa|transaksi|followup` lama dialihkan.
- **Daftar pelanggan** 5 kolom, member = ikon centang, satu badge segmen; Tugas: teks satu baris, "Lewati" ikon.

## Sprint 5 — follow up lebih berguna, data member lengkap

- **Ajakan cek kulit ulang** (A2): aturan follow up kini bisa dipicu *setelah cek kulit terakhir* (`followup_rules.trigger`),
  bawaan 42 hari; muncul di Tugas Hari Ini.
- **Cara pakai produk** (A3): Pengaturan → Produk (admin ke atas), dipakai lewat `{cara_pakai}`; H+7 otomatis membawa cara
  pakai produk yang dibeli. Sync produk tidak menimpa `products.usage_note`.
- **Aktivitas follow up per BA** (B4): Follow Up → Aktivitas BA (supervisor ke atas): dibuat, terkirim, dibalas, membeli,
  belanja ≤ 14 hari, omzet terkait. Bukan target.
- **Formulir data via QR** (C5): halaman publik `/isi-data?t=<token>` (tanpa login; token, honeypot, maks 3/HP/hari dan
  300/hari) → Pelanggan → Isian QR. Staf memasukkan data ke Jubelio lalu menandai selesai; persetujuan WhatsApp disimpan
  di `customers.wa_consent_at` (bisa juga dicentang staf di profil). QR bisa ditampilkan/dicetak; admin bisa ganti kode.
- **Data member lengkap** (C6) = HP valid + tanggal lahir + jenis kelamin: badge di profil, filter "Data member", angka di
  Ringkasan, tugas "Lengkapi data member" dengan template berisi `{link_formulir}`.

## Pemberitahuan (Des 2026)

Lonceng di bar atas (`my_notifications`, dihitung langsung dari data, diperbarui tiap menit): follow up terlambat (BA:
miliknya / supervisor ke atas: semua), isian formulir QR baru, hasil LineVu menunggu review (BA ke atas), sync Jubelio
gagal (admin, super admin, developer). Hanya "terakhir dibuka" yang disimpan (`notification_state`) untuk menghitung
yang belum dibaca; item yang sudah ditangani hilang sendiri.

## Follow up otomatis dari penjualan (Des 2026)

- Setiap transaksi POS baru (`orders` selesai, ≤ 3 hari) memicu `create_auto_followups` lewat *constraint trigger* yang
  ditunda sampai akhir transaksi (sync menulis order lalu itemnya). Untuk tiap aturan setelah-belanja yang aktif dan
  bertanda **otomatis** (`followup_rules.auto_create`, bawaan: "Tanya kabar setelah belanja" H+7): follow up *direncanakan*
  dengan produk transaksi, pesan dari template (`render_message`), dan `assigned_to` = BA yang melayani (bila ditautkan).
- Penjualan yang lebih baru membatalkan follow up otomatis lama yang belum dikirim; pelanggan "jangan dihubungi" atau
  tanpa nomor valid dilewati; sync ulang tidak membuat duplikat (indeks unik aturan + order).
- Manual tetap ada: tombol **Tambah follow up** di halaman Follow Up (pilih pelanggan), dari profil, dan dari Tugas.
- Aturan tanpa tanda otomatis tetap menjadi saran di Tugas Hari Ini.
- **Pelanggan HO** (salah satu kontak Jubelio berkategori "Pelanggan HO", `ho_customer_ids()`): tanpa follow up produk.
  Tidak dibuatkan follow up otomatis setelah belanja, dan tidak muncul di "Saran follow up otomatis" maupun "Cek kulit,
  belum belanja". Follow up otomatis yang masih direncanakan dibatalkan saat kontaknya menjadi HO (sync/gabung).
  Ulang tahun, member baru, lengkapi data, "Perlu perhatian", dan follow up manual tetap ada.

## Ubah data pelanggan (Des 2026)

- Tombol **Ubah data** di profil pelanggan (BA ke atas; developer hanya membaca): nama, no HP, jenis kelamin, tanggal lahir,
  email, alamat. Disimpan lewat `update_customer_profile` yang memvalidasi semua kolom dan menolak nomor milik pelanggan lain.
- Data di Jubelio **tidak** diubah. Kolom yang diubah dicatat di `customers.edited_fields` dan tidak ditimpa sync Jubelio
  (`sync_upsert_contacts`, `sync_contact_details`); kolom lain tetap diisi dari Jubelio.
- Ganti nomor tidak membuat pelanggan ganda: kontak Jubelio tetap tertaut ke pelanggan yang sama.
- Audit `customer_edit` hanya mencatat nama kolom, bukan isinya. Tombol *Gabungkan* di profil dihapus; penggabungan tetap
  dari Kualitas Data dan bisa dibatalkan dari *Riwayat penggabungan*.

## Perbaikan UI/UX (Des 2026)

- **Tugas Hari Ini**: tiap bagian menampilkan 5 teratas (follow up jatuh tempo 8) dengan *Lihat semua*; bagian kosong
  dirangkum dalam satu baris; tombol di tiap baris tidak lagi coral. *Lengkapi data member* punya tombol **Lengkapi** yang
  membuka form Ubah data langsung di kolom yang kosong (juga di kotak Kelengkapan data di profil).
- **Kartu Follow Up** lebih ringkas: sumber cukup satu baris, nomor order dan pesan WhatsApp di *Pesan WhatsApp & detail*,
  status selalu di kanan atas.
- **Warna**: coral hanya untuk aksi dan tanda brand; penanda *Member*, grafik Kinerja BA, dan jumlah per bagian memakai navy,
  agar tidak terbaca sebagai peringatan. Tombol nonaktif berwarna abu-abu.
- **Nomor HP** ditampilkan `0822-3048-2273` (`formatPhone`); judul halaman di HP tidak lagi terdesak tombol.

## Peran pengguna (Des 2026)

Satu peta hak akses: `src/domain/permissions.ts` (menu, halaman, tombol) dan database (`20261206000001_roles.sql`:
`is_staff` / `is_supervisor` / `is_admin` / `is_super_admin`, RLS, fungsi). Akun Admin lama menjadi Super Admin.

| Peran | Bisa |
|---|---|
| Beauty Advisor | pelanggan & tugas sendiri, follow up WA, unggah/review LineVu, catatan; "Kinerja saya" |
| Supervisor | + semua BA (tugas, kinerja), gabung/batal gabung pelanggan, Kualitas Data, Penjualan (lihat) |
| Admin | + ekspor (Excel penjualan, CSV pelanggan), Template WA & Aturan, Sync Sekarang, Audit Log, Penyimpanan |
| Super Admin | + akun & peran pengguna, tautan BA ↔ penjual Jubelio, hapus permanen data pelanggan |
| Developer | baca saja, nomor HP disamarkan (teknis) |

## Rilis ke production

Push ke GitHub tidak men-deploy apa pun (plan Free memblokir build dari push ke repo private oleh non-anggota tim Netlify). Rilis dilakukan dari komputer ini dengan token Netlify akun kantor (`NETLIFY_AUTH_TOKEN` + `NETLIFY_SITE_ID` di `.env`), ≤ 2×/minggu (kuota gratis 300 kredit/bulan, ±15 kredit per deploy production):

```bash
git push origin main:production   # tandai versi yang dirilis
npm run deploy:prod               # build lokal + deploy production
```

Uji dulu dengan `npm run dev:cloud` (http://localhost:5174, terhubung ke Supabase cloud) atau lewat Deploy Preview dari pull request (gratis).
