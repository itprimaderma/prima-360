# PRD — Customer 360° (Jubelio + LineVu)

| | |
|---|---|
| **Versi** | 1.1 (diperbarui setelah M0, lihat `docs/m0-laporan.md`) |
| **Tanggal** | 26 November 2026 |
| **Pemilik produk** | Paka |
| **Stack** | React + Vite + TypeScript · Netlify (hosting + Functions) · Supabase (Postgres, Auth, Storage) |
| **Biaya** | Free tier dahulu |
| **Bahasa UI** | Indonesia |
| **Perangkat** | Desktop + Tablet |

> **Catatan privasi untuk repo:** jangan commit PDF asli LineVu, foto wajah, atau data customer ke Git. PRD ini sengaja hanya memuat nilai contoh tanpa identitas.

---

## 1. Ringkasan

Web app internal untuk **satu toko** yang menggabungkan dua sumber data menjadi satu profil pelanggan:

1. **Jubelio** (via API): data customer dan transaksi dari Shopee, TikTok Shop, Tokopedia, dan Jubelio POS.
2. **LineVu** (via upload PDF hasil analisis kulit): skor kulit, foto wajah, dan riwayat pengecekan.

Hasilnya adalah **profil Customer 360°**: siapa pelanggan, apa yang pernah dibeli, bagaimana kondisi dan perkembangan kulitnya, dan produk apa yang sebaiknya di-follow up lewat WhatsApp. Tujuan akhirnya adalah database yang rapi supaya strategi penjualan bisa direncanakan berdasarkan data, bukan feeling.

## 2. Tujuan dan Metrik Sukses

| # | Tujuan | Metrik (usulan target) |
|---|---|---|
| G1 | Satu profil per pelanggan yang menyatukan transaksi dan hasil kulit | ≥ 90% hasil LineVu tertaut ke pelanggan Jubelio dalam 24 jam setelah diunggah |
| G2 | Input hasil LineVu cepat dan akurat | ≤ 3 menit per PDF (termasuk verifikasi); ≥ 95% nilai terbaca benar sebelum dikoreksi (diuji pada set data emas, lihat §9) |
| G3 | Data Jubelio selalu segar | Sync harian sukses ≥ 98% hari; data tertinggal maksimal 1 hari |
| G4 | Follow up penjualan terstruktur | 100% follow up tercatat statusnya (rencana → terkirim → dibalas → beli/batal) |
| G5 | Fondasi analitik | Dashboard menjawab: siapa yang sudah cek kulit tapi belum beli, masalah kulit terbanyak, performa per channel |

**Non-goals (v1):** modul membership, kirim WhatsApp otomatis (WA Business API), integrasi langsung ke perangkat LineVu, rekomendasi produk berbasis AI, atribusi pembelian otomatis dari follow up, multi-toko, aplikasi mobile native, mengubah data di Jubelio (sistem ini **read-only** terhadap Jubelio).

## 3. Pengguna dan Hak Akses

| Role | Siapa | Hak akses |
|---|---|---|
| **admin** | Pemilik/manajer | Semua fitur + kelola akun, template WA, hapus data (hard delete) |
| **ba** | Beauty Advisor | Lihat pelanggan, unggah PDF LineVu, review penggabungan, buat dan kelola follow up, tombol Sync Manual |
| **developer** | Pengembang | Baca semua data (read-only), lihat log sinkronisasi dan error, tidak bisa menghapus |

- Login **Username + Password**. Akun **hanya dibuat oleh admin** (tidak ada pendaftaran mandiri).
- Satu toko saja, jadi tidak ada konsep tenant.

## 4. Gambaran Arsitektur

```
 Browser (React + Vite, TS)  ──────────────►  Supabase
   │  Auth, query data (RLS)                    ├─ Postgres  (data + RLS)
   │  Upload PDF LineVu:                        ├─ Auth      (username → email sintetis)
   │   pdf.js render → crop → OCR (di browser)  └─ Storage   (bucket PRIVAT: foto kulit)
   │   foto WebP → upload langsung ke Storage         ▲
   │                                                  │ service_role (server-side saja)
   ▼                                                  │
 Netlify                                              │
   ├─ Scheduled Function  (cron harian 02:00 WIB) ──► memicu Background Function
   ├─ Background Function (sync Jubelio, maks 15 menit, bisa menyambung diri)
   ├─ Function "sync-run"  (tombol Sync Manual, cek JWT)
   └─ Function "admin-users" (buat/reset/nonaktifkan akun, hanya admin)
                    │
                    ▼
              Jubelio API (login → token → ambil kontak, order, produk)
```

**Keputusan arsitektur dan alasannya**

| Keputusan | Alasan |
|---|---|
| Sync Jubelio = Scheduled Function yang memicu **Background Function** | Scheduled function dibatasi 30 detik; background function boleh sampai 15 menit dan tersedia di plan gratis (credit-based). Payload background function hanya 256 KB, jadi yang dikirim cukup `run_id`; data dibaca dari DB. |
| Parsing PDF dilakukan **di browser**, bukan di Function | Satu PDF LineVu ±4,3 MB; setelah base64 hampir menyentuh batas 6 MB payload Function sinkron. Browser juga gratis dan tidak ada risiko timeout. |
| Foto diunggah **langsung dari browser ke Supabase Storage** (bucket privat) | Menghindari batas payload Function. Akses foto lewat *signed URL* berumur pendek. |
| Kunci `service_role` hanya ada di environment variable Netlify | Tidak pernah masuk bundle frontend. |
| Semua tabel memakai **Row Level Security** | Pagar terakhir kalau ada bug di frontend. |
| Cron Netlify berjalan dalam **UTC** | 02:00 WIB = `0 19 * * *` UTC. |

## 5. Sumber Data

### 5.1 Jubelio (API)

- Autentikasi (API lama `https://api2.jubelio.com`, terverifikasi di M0): `POST /login` {email, password} → `token`, lalu header `authorization: <token>` (tanpa "Bearer") di setiap request. **Disarankan membuat user Jubelio khusus API dengan hak baca saja.** Kredensial disimpan di env var Netlify (`JUBELIO_EMAIL`, `JUBELIO_PASSWORD`), token di-cache di memori dan di-refresh otomatis saat 401. **Kredensial salah dibalas HTTP 500 (`code: "Invalid email or password"`), jadi login tidak boleh di-retry otomatis** (risiko akun terkunci).
- Data yang ditarik: **kontak/customer** (`GET /contacts/customers/`), **order beserta item dan channel** (`GET /sales/orders/`; detail `GET /sales/orders/{salesorder_id}` berisi `contact_id` dan `items[]`), dan **produk/SKU** (`GET /inventory/items/`). Paginasi `page` + `pageSize`, respons `{data, totalCount}`.
- Volume (M0, Nov 2026): 21.405 order sejak Jul 2025, ±1.650 order/bulan; 9.308 kontak; 118 produk. Median 133 ms per request. **Rate limit ada** (terlihat saat backfill M2, ribuan request berturut-turut): HTTP 429 dan 408, sehingga detail order diambil maksimal 4 paralel, semua request berhenti bersama saat kena 429, dan order yang tetap gagal masuk daftar coba ulang untuk sync berikutnya. Backfill penuh ±40 menit (dijalankan sekali dari komputer lewat `npm run sync:local -- --cloud`); sync harian ±100 detik.
- Sinkronisasi **order inkremental**: `lastModifiedSince=<kursor − 1 hari>&sortBy=last_modified&sortDirection=ASC` (urutan bawaan daftar order acak, jadi selalu pakai `sortBy`). Semuanya **idempoten** (upsert berdasarkan ID Jubelio).
- **Kontak tidak punya filter perubahan**, jadi dibaca ulang penuh setiap sync (±94 halaman, ±15 detik).
- **Nomor HP asli hanya ada di kontak, tidak pernah di order** (`customer_phone`/`shipping_phone` di order selalu tersamar, termasuk POS). Kontak marketplace berformat `******99 - <buyer_id>`, dan Jubelio sudah membuat satu kontak per pembeli marketplace.
- *Backfill* awal: **seluruh riwayat** (±21 ribu order sejak Jul 2025), diurutkan per `salesorder_id` (tidak berubah, jadi paginasi tidak melewatkan data); bisa dibatasi lewat env var `BACKFILL_FROM`. Kontak diurutkan per `contact_id`; ID negatif adalah kontak bawaan Jubelio dan tidak dijadikan pelanggan.

### 5.2 LineVu (PDF hasil analisis)

Hasil pemeriksaan terhadap PDF contoh (M0 memakai 5 PDF dari satu pelanggan):

- **Dicetak via "Microsoft: Print To PDF"**: seluruh halaman berupa **gambar (raster) tanpa text layer** dan tanpa font. Artinya `pdftotext` kosong; data harus dibaca lewat **OCR + deteksi piksel**.
- 14 halaman, ukuran Letter, ±4,3 MB per file. Tata letak identik antar-file (template tetap), sehingga **pembacaan berbasis koordinat tetap** layak dan jauh lebih akurat daripada OCR bebas.
- **Nomor HP tidak ada di PDF.** Hanya ada Nama, Jenis Kelamin, Tanggal Lahir, Usia, dan Tanggal Registrasi. Karena kunci penggabungan adalah nomor HP, nomornya **harus diinput/dikonfirmasi BA saat unggah** (lihat §6.3).
- Field "Age" tidak konsisten (kelima PDF contoh, yang berjarak hingga 16 bulan, sama-sama menulis 29 dan tidak cocok dengan tanggal lahir). **Jangan dipakai.** Usia dihitung sendiri dari tanggal lahir. Format tanggal mengikuti MM/DD/YYYY (terlihat dari tanggal registrasi 05/16/2025).

**Isi per halaman**

| Hal. | Isi | Data yang diambil |
|---|---|---|
| 1 | Sampul | Tanggal registrasi (tanggal ukur), nama, jenis kelamin, tanggal lahir |
| 2 | Total Result 1 | Skin Age; Redness (skala 1–5); Acne (1–5); Skin Type (dry/normal/oily/combination, dari posisi titik merah); Moisture Total, T-Zone, U-Zone (format `18% / 30%`; nilainya **bisa melebihi 30**, misalnya `60% / 30%`) |
| 3 | Total Result 2 | Radar Skin Concerns (tidak diparsing; diturunkan dari grade per metrik); Skin Tone (skala 1–6); Memo (biasanya kosong) |
| 4–14 | 11 halaman metrik: **Pores, Wrinkles, Hidden Wrinkles, Pigmentation, Melanin, Red, Brown, Sebum, Porphyrin, Skin Tone (+ Dark Circles 1–4), Radiance** | Foto wajah beranotasi; nilai per zona wajah; rata-rata (Avg); nilai rata-rata kelompok usia per zona dan Avg (dari grafik batang); grade Good/Normal/Bad (Sebum: level 1–5 Dry…Oily); khusus Skin Tone: indeks skin tone per zona. Set zona tetap: Pores/Sebum/Porphyrin A,B,G,H · Wrinkles A,C,D,E,F,I,J · Hidden Wrinkles A,E,F,G,H,I,J · Pigmentation/Melanin/Red/Brown/Skin Tone A,B,E,F,G,H · Radiance A,G,H |
| (dalam 4–14) | Kotak Advice | Teks baku bawaan alat, **tidak disimpan** |

**Kalibrasi** (piksel pada render 952×1232 untuk halaman Letter; dirender 2× karena gambar asli ±235 dpi): semua konstanta ada di `src/pdf/template.ts` (sudah dikalibrasi di M0).

## 6. Kebutuhan Fungsional

Prioritas: **M** = Must (v1), **S** = Should (v1 jika sempat), **C** = Could (setelah v1).

### 6.1 Autentikasi dan Pengguna

| ID | Kebutuhan | P |
|---|---|---|
| FR-A1 | Login memakai username + password; di balik layar username dipetakan ke email sintetis (`{username}@users.internal.invalid`) karena Supabase Auth butuh email. Pendaftaran publik dimatikan. | M |
| FR-A2 | Admin dapat membuat akun, reset password, mengubah role, dan menonaktifkan akun lewat Function `admin-users` (memakai `service_role`, memverifikasi bahwa pemanggil adalah admin dari JWT-nya). | M |
| FR-A3 | Kebijakan password minimal 10 karakter; sesi otomatis berakhir setelah tidak aktif. | M |
| FR-A4 | Pembatasan percobaan login gagal (bawaan Supabase) dan pencatatan login ke audit log. | S |

### 6.2 Sinkronisasi Jubelio

| ID | Kebutuhan | P |
|---|---|---|
| FR-S1 | Sync terjadwal harian 02:00 WIB. | M |
| FR-S2 | Tombol **Sync Sekarang** (admin, ba) membuat `sync_runs` baru dan memicu background function; UI menampilkan status berjalan, berhasil, atau gagal. Cegah dua sync berjalan bersamaan. | M |
| FR-S3 | Sync dapat dilanjutkan: kursor disimpan di `sync_cursors`; bila mendekati batas 12 menit, function menyimpan kursor lalu memanggil dirinya sendiri. | M |
| FR-S4 | Penanganan error: retry dengan backoff untuk 429/5xx, log per run (jumlah baru/berubah/gagal, pesan error) tampil di halaman Sinkronisasi. | M |
| FR-S5 | Normalisasi nomor HP (lihat §7.2) dan pengelompokan kontak Jubelio dengan nomor identik menjadi satu pelanggan. | M |
| FR-S6 | Notifikasi di dashboard jika sync terakhir gagal atau lebih dari 36 jam yang lalu. | S |

### 6.3 Unggah dan Parsing Hasil LineVu

Alur unggah:

1. BA menyeret 1–10 file PDF ke halaman **Unggah Hasil LineVu**.
2. Browser menghitung hash SHA-256 file; bila sudah pernah diunggah, tampilkan peringatan duplikat.
3. `pdf.js` merender 14 halaman; validasi template (jumlah halaman = 14 dan halaman 1 memuat tulisan "Line-Vu / The Result of Skin Analysis"). Jika tidak cocok: tolak dengan pesan jelas dan tawarkan input manual.
4. Ekstraksi berbasis koordinat: **angka dibaca dengan pencocokan pola digit** (font LineVu tetap; di M0 Tesseract salah membaca angka tunggal), Tesseract.js hanya untuk teks (nama, jenis kelamin, tanggal, moisture), deteksi piksel untuk tanda centang skala dan titik merah Skin Type, crop 11 foto wajah. Akurasi M0: 840/840 field benar, 0 salah tanpa tanda.
5. **Layar verifikasi:** pratinjau halaman asli di kiri, formulir nilai terbaca di kanan; field berkepercayaan rendah atau gagal validasi disorot. BA mengoreksi lalu menyimpan. Tidak ada data yang masuk status `verified` tanpa klik BA.
6. **Penautan pelanggan:** BA mengisi **nomor HP** (atau mencari pelanggan berdasar nama/HP). Sistem menampilkan kandidat dan skor kemiripan nama; BA memilih pelanggan yang benar, atau "Buat pelanggan baru (hanya LineVu)".
7. Foto **dikompres otomatis** ke WebP dengan batas ukuran (`src/lib/photo.ts`): 800 px pada kualitas 0,75 → 0,55, lalu 640 px bila perlu, sampai ≤ 40 KB per foto; batas mengetat menjadi 30 KB saat storage ≥ 70% dan 22 KB / 640 px saat ≥ 85%. Hasil M0: ±250–330 KB per pengecekan. Lalu diunggah ke bucket privat.

| ID | Kebutuhan | P |
|---|---|---|
| FR-L1 | Ekstraksi sesuai tabel §5.2, dengan validasi otomatis: Avg ≈ rata-rata nilai zona (toleransi ±1); kotak Avg = batang Avg; Skin Tone hal. 3 = hal. 13; jumlah label zona sesuai template; nilai berada dalam rentang wajar; persentase moisture 0–100; tanggal registrasi tidak di masa depan. Pelanggaran dan digit berkepercayaan rendah ditandai di layar verifikasi. | M |
| FR-L2 | Layar verifikasi dengan edit manual semua field dan opsi **input manual penuh** bila OCR gagal total. | M |
| FR-L3 | Konfirmasi persetujuan: checkbox wajib "Pelanggan sudah menyetujui pengumpulan dan pemakaian data kulit" (tersimpan di `skin_analyses.consent_confirmed`). | M |
| FR-L4 | Deteksi duplikat via hash file dan via kombinasi (pelanggan + tanggal ukur). | M |
| FR-L5 | Simpan 11 foto kulit per analisis dengan kompresi otomatis (§6.3 langkah 7); PDF asli **tidak disimpan secara default** untuk menghemat storage (opsi per unggahan). | M |
| FR-L6 | Pengunggahan massal dengan antrean dan progres per file. | S |
| FR-L7 | Antrean review penggabungan (§6.4). | M |

### 6.4 Penggabungan (Merge) dan Review Manual

Aturan (sesuai keputusan produk):

- **Kunci utama: nomor HP** ternormalisasi (§7.2), **diambil dari kontak Jubelio**, bukan dari order. Ini berjalan untuk pelanggan toko/POS (95% nomor valid di kategori "Pelanggan Primaderma Center"), yaitu kelompok yang melakukan cek LineVu.
- **Pembeli marketplace**: nomornya tersamar, sehingga identitasnya adalah `jubelio_contact_id` (satu kontak per pembeli) dengan `phone_status = masked`, tanpa penggabungan otomatis.
- **Review manual wajib** pada v1: sistem hanya mengusulkan, BA yang memutuskan.
- Bila data bentrok, **data Jubelio yang dipakai** untuk nama, kontak, dan alamat; data LineVu hanya mengisi tanggal lahir dan jenis kelamin bila di Jubelio kosong.
- Pelanggan yang hanya ada di satu sistem **tetap ditampilkan** (dengan label sumber).

| ID | Kebutuhan | P |
|---|---|---|
| FR-M1 | Halaman **Review Penggabungan**: daftar analisis LineVu yang belum tertaut, dengan kandidat pelanggan (cocok HP persis, atau nama mirip lewat `pg_trgm`), skor, dan tombol Setujui / Tolak / Buat Baru. | M |
| FR-M2 | Label kekuatan kecocokan: **Kuat** (HP persis + nama mirip ≥ 0,5), **Perlu dicek** (HP persis tapi nama beda; bisa jadi nomor dipakai bersama anggota keluarga), **Lemah** (hanya nama mirip, atau 2 digit terakhir HP tersamar sama dengan HP yang diinput BA + nama mirip). | M |
| FR-M3 | **Gabungkan pelanggan manual**: menyatukan dua pelanggan (misal nomor tersamarkan dan nomor asli) dengan riwayat yang bisa ditelusuri dan dibatalkan (`customer_merges`). | S |
| FR-M4 | Semua keputusan penggabungan mencatat siapa dan kapan (audit). | M |

### 6.5 Daftar Pelanggan

| ID | Kebutuhan | P |
|---|---|---|
| FR-C1 | Tabel pelanggan dengan **paginasi di server**, pencarian nama/HP (indeks trigram), dan filter: sumber (Hanya Jubelio / Hanya LineVu / Tergabung), channel, punya analisis kulit, tipe kulit, rentang total belanja, tanggal transaksi terakhir. | M |
| FR-C2 | Kolom: nama, HP (disamarkan sebagian untuk role developer), sumber, jumlah order, total belanja, transaksi terakhir, cek kulit terakhir, tipe kulit, status follow up. | M |
| FR-C3 | Ekspor hasil filter ke CSV (admin). | C |

### 6.6 Detail Pelanggan (360°)

Halaman dengan tab:

| Tab | Isi | P |
|---|---|---|
| **Ringkasan** | Identitas, sumber data, jumlah dan total belanja, channel favorit, hasil kulit terakhir, follow up aktif, catatan internal | M |
| **Transaksi** | Daftar order (channel, nomor, tanggal, status, total) dengan item yang dibeli | M |
| **Analisis Kulit** | Linimasa semua pengecekan; **grafik perkembangan** (lihat bawah); foto per metrik | M |
| **Follow Up** | Riwayat dan rencana follow up | M |

**Grafik perkembangan** (muncul bila ada ≥ 2 pengecekan; dibuat dengan Recharts):

- Skin Age dan Moisture (Total, T-Zone, U-Zone) dari waktu ke waktu.
- Per metrik: nilai rata-rata pelanggan versus rata-rata kelompok usia.
- Pembanding dua tanggal: foto sebelum/sesudah per metrik (berdampingan) dan tabel selisih.
- Jika satu nomor HP dipakai beberapa orang, analisis dikelompokkan per **subjek** (nama LineVu + tanggal lahir) agar grafik tidak tercampur.

### 6.7 Dashboard Ringkasan

| ID | Widget | P |
|---|---|---|
| FR-D1 | Total pelanggan; pelanggan tergabung (% punya Jubelio **dan** LineVu); pelanggan baru bulan ini | M |
| FR-D2 | Order dan omzet per bulan, dipecah per channel (hanya order dengan `internal_status = COMPLETED`; keputusan pemilik produk 26 Nov 2026) | M |
| FR-D3 | Distribusi tipe kulit dan **masalah kulit terbanyak** (jumlah pelanggan dengan grade Bad/Normal per metrik, dari analisis terakhir tiap pelanggan) | M |
| FR-D4 | **Peluang penjualan**: sudah cek kulit tetapi belum ada order setelah X hari (default 14 hari, bisa diatur) | M |
| FR-D5 | Follow up hari ini dan yang terlambat; antrean review penggabungan; status sync terakhir | M |
| FR-D6 | Tingkat pembelian ulang (repeat purchase rate) | S |

### 6.8 Follow Up Produk via WhatsApp

Tanpa WA Business API (berbayar): sistem menyiapkan pesan dan membuka WhatsApp lewat tautan `https://wa.me/{nomor}?text={pesan_ter-encode}`; **BA menekan kirim sendiri**, lalu menandai statusnya.

| ID | Kebutuhan | P |
|---|---|---|
| FR-F1 | Buat follow up untuk pelanggan: pilih produk (dari SKU hasil sync) atau teks bebas, pilih template, atur tanggal rencana, catatan. | M |
| FR-F2 | **Template pesan** berbahasa Indonesia dengan variabel `{nama}`, `{produk}`, `{tanggal_cek}`, `{ringkasan_kulit}`; dikelola admin. | M |
| FR-F3 | Tombol **Buka WhatsApp** menghasilkan pesan terisi dari template; setelah itu BA mengubah status ke *Terkirim*. | M |
| FR-F4 | Status: `direncanakan → terkirim → dibalas → beli / batal`, lengkap dengan tanggal dan pelakunya. | M |
| FR-F5 | Daftar Follow Up dengan filter status, tanggal, dan BA; ringkasan "hari ini" di dashboard. | M |
| FR-F6 | Penanda **jangan dihubungi** (`do_not_contact`) per pelanggan; tombol WA dinonaktifkan jika aktif. | M |
| FR-F7 | Saran produk otomatis berbasis aturan (misal Moisture rendah → produk pelembap) lewat tabel pemetaan yang dikelola admin. | C |
| FR-F8 | Atribusi otomatis: order setelah follow up terkirim yang memuat SKU rekomendasi diberi tanda "kemungkinan hasil follow up". | C |

### 6.9 Sinkronisasi (halaman) dan Pengaturan

| ID | Kebutuhan | P |
|---|---|---|
| FR-X1 | Halaman Sinkronisasi: riwayat run, durasi, statistik, error, dan tombol Sync Sekarang. | M |
| FR-X2 | Halaman Pengguna (admin), Template WA (admin), Penyimpanan (pemakaian storage dan jumlah foto, admin/developer). | M |
| FR-X3 | Hapus data pelanggan permanen (hard delete, admin) beserta foto di storage, tercatat di audit log. Dibutuhkan untuk permintaan penghapusan data dari pelanggan. | M |

## 7. Model Data (Supabase / Postgres)

Konvensi: kunci primer `uuid` (kecuali ID eksternal Jubelio disimpan sebagai kolom unik tersendiri), `created_at/updated_at timestamptz` (UTC; tampil WIB), mata uang rupiah sebagai `numeric(14,0)`, nama tabel dan kolom `snake_case` Inggris, label UI Indonesia. Aktifkan ekstensi `pg_trgm`. Migrasi disimpan di `supabase/migrations`.

### 7.1 Tabel

| Tabel | Kolom penting |
|---|---|
| `profiles` | `id` (= `auth.users.id`), `username` unik, `full_name`, `role` (`admin`/`ba`/`developer`), `is_active` |
| `customers` | `id`, `display_name`, `phone_normalized`, `phone_status` (`valid`/`masked`/`missing`), `email`, `gender`, `birth_date`, `address_text`, `has_jubelio`, `has_linevu`, `do_not_contact`, `notes`, `first_seen_at` |
| `jubelio_contacts` | `id`, `jubelio_contact_id` unik, `customer_id` → customers, `name`, `phone_raw`, `phone_normalized`, `email`, `address_text`, `source_channel`, `synced_at` |
| `products` | `id`, `jubelio_item_id` unik, `sku` unik, `name`, `is_active` |
| `orders` | `id`, `jubelio_order_id` unik, `customer_id`, `jubelio_contact_id`, `channel` (`shopee`/`tiktok`/`tokopedia`/`pos`/`other`; dari `channel_name`: SHOPEE → shopee, "Shop \| Tokopedia" → tiktok, TOKOPEDIA → tokopedia, JUBELIO-POS → pos), `order_no`, `ordered_at`, `status` (`internal_status` Jubelio: COMPLETED, CANCELED, RETURNED, …), `is_paid`, `grand_total`, `last_modified_at`, `synced_at` |
| `order_items` | `id`, `order_id`, `product_id` (nullable), `sku`, `product_name`, `qty`, `unit_price` |
| `skin_analyses` | `id`, `customer_id` (nullable sampai tertaut), `measured_at` (tanggal registrasi), `linevu_name`, `linevu_gender`, `linevu_birth_date`, `skin_age`, `redness_level` (1–5), `acne_level` (1–5), `skin_type` (`dry`/`normal`/`oily`/`combination`), `moisture_total`, `moisture_t_zone`, `moisture_u_zone`, `skin_tone_level` (1–6), `dark_circle_level` (1–4), `status` (`needs_review`/`verified`), `link_status` (`unlinked`/`linked`), `file_hash` unik, `consent_confirmed`, `uploaded_by`, `verified_by` |
| `skin_metrics` | `analysis_id`, `metric` (`pores`/`wrinkles`/`hidden_wrinkles`/`pigmentation`/`melanin`/`red`/`brown`/`sebum`/`porphyrin`/`skin_tone`/`radiance`), `avg_value`, `age_group_avg`, `grade` (`good`/`normal`/`bad`), `level` (untuk Sebum 1–5), `photo_path`; PK (`analysis_id`,`metric`) |
| `skin_metric_zones` | `analysis_id`, `metric`, `zone_code` (A–J), `value`, `age_group_value`, `skin_tone_index` (khusus Skin Tone); fleksibel karena set zona berbeda per metrik |
| `match_reviews` | `id`, `analysis_id`, `candidate_customer_id`, `score`, `reason` (`phone_exact`/`name_similar`), `status` (`pending`/`approved`/`rejected`), `reviewed_by`, `reviewed_at` |
| `customer_merges` | `id`, `from_customer_id`, `into_customer_id`, `merged_by`, `merged_at`, `snapshot jsonb` (untuk pembatalan) |
| `followups` | `id`, `customer_id`, `product_id` (nullable), `product_text`, `template_id`, `message_text`, `planned_date`, `status`, `sent_at`, `outcome_note`, `created_by` |
| `message_templates` | `id`, `name`, `body` (dengan variabel), `is_active` |
| `sync_runs` | `id`, `trigger` (`scheduled`/`manual`), `status`, `started_at`, `finished_at`, `stats jsonb`, `error_text`, `requested_by` |
| `sync_cursors` | `source` unik, `last_modified_at`, `state jsonb` |
| `audit_logs` | `id`, `user_id`, `action`, `entity`, `entity_id`, `meta jsonb`, `at` |

Indeks wajib: trigram pada `customers.display_name` dan `customers.phone_normalized`; `orders(customer_id, ordered_at desc)`; `skin_analyses(customer_id, measured_at desc)`; `followups(status, planned_date)`; unik pada semua ID eksternal Jubelio dan `file_hash`.

### 7.2 Normalisasi nomor HP

1. Buang semua karakter non-angka.
2. `+62…`/`62…` dipertahankan; awalan `0` diganti `62`; awalan `8` ditambah `62`.
3. **Valid** jika 10–14 digit dan tidak mengandung karakter penyamar (`*`, `x`) pada nilai asli. Selain itu `phone_status = masked` atau `missing` dan **tidak ikut penggabungan otomatis**.
4. Simpan nilai asli di `phone_raw` untuk audit.
5. Implementasi: `src/lib/phone.ts`. Pola Jubelio `******99 - <buyer_id>` dan `(+62)812******34` dikenali sebagai `masked`.

### 7.3 Row Level Security (RLS)

| Tabel | admin | ba | developer |
|---|---|---|---|
| customers, orders, order_items, products, skin_* | CRUD | baca; tulis hanya `skin_*`, `match_reviews`, `customers.notes/do_not_contact` | baca |
| followups, message_templates | CRUD | CRUD followups; baca templates | baca |
| sync_runs, sync_cursors | baca | baca `sync_runs` | baca |
| profiles, audit_logs | CRUD / baca | baca profil sendiri | baca audit |
| Penulisan hasil sync Jubelio | via `service_role` (Function) saja; tidak ada role pengguna yang boleh menulis `jubelio_contacts`, `orders`, `order_items`, `products` | | |

Storage: bucket `skin-photos` **privat**; path `{analysis_id}/{metric}.webp`; policy mengikuti role; tampilan lewat signed URL berumur ≤ 10 menit.

## 8. Kebutuhan Non-Fungsional

| Area | Kebutuhan |
|---|---|
| **Performa** | Daftar pelanggan memuat < 2 detik pada 50.000 baris; pencarian < 500 ms; query dashboard memakai view/materialized view agar ringan |
| **Keamanan** | HTTPS; RLS di semua tabel; `service_role` dan kredensial Jubelio hanya di env var Netlify; tidak ada secret di repo; header keamanan di `netlify.toml` (CSP, X-Frame-Options, dsb.); audit log untuk login, penggabungan, penghapusan, dan ekspor |
| **Privasi** | Foto wajah dan data kulit tergolong data pribadi sensitif: bucket privat, akses sesuai role, jejak audit, kemampuan hapus permanen (FR-X3), nomor HP disamarkan untuk role developer. Persetujuan dicatat per analisis (FR-L3) |
| **Retensi** | Data disimpan tanpa batas waktu (keputusan produk), tetapi tetap bisa dihapus atas permintaan pelanggan |
| **Ketersediaan** | Satu toko, jam kerja; cukup *best effort*. Sync harian ikut menjaga proyek Supabase gratis agar tidak di-*pause* karena tidak aktif seminggu |
| **Backup** | Plan gratis Supabase **tidak punya backup harian**. Wajib ada backup mingguan (mis. GitHub Actions + `pg_dump` ke repo privat/terenkripsi) dan prosedur restore yang pernah diuji. Foto tidak ikut `pg_dump`, jadi perlu strategi terpisah (lihat risiko R3) |
| **Aksesibilitas/UI** | Tablet 768–1024 px dan desktop ≥ 1280 px; target sentuh ≥ 44 px; kontras memadai; semua teks Bahasa Indonesia; format tanggal `DD MMM YYYY`, rupiah `Rp1.234.567`, zona waktu WIB |
| **Pengujian** | Unit test (normalisasi HP, kalkulasi skor kecocokan, validator ekstraksi); uji ekstraksi pada **set data emas** (§9); uji RLS per role; uji E2E (Playwright) untuk alur: login → unggah PDF → verifikasi → tautkan → lihat grafik → buat follow up |

## 9. Set Data Emas (untuk menguji ekstraksi PDF)

Lima PDF contoh (`fixtures-private/1–5.pdf`) adalah **pelanggan yang sama pada lima tanggal berbeda** (Mei 2025 – Sep 2026), cocok sebagai uji grafik perkembangan. PDF asli disimpan di folder lokal terkecualikan Git (`/fixtures-private`); nilai harapan lengkap (semua zona) ada di `fixtures/golden.json` (diverifikasi Paka 26 Nov 2026); `npm run eval:golden` mengukur akurasi. Nilai kunci dua sampel pertama:

| Field | Sampel 1 (16 Mei 2025) | Sampel 2 (13 Nov 2025) |
|---|---|---|
| Skin Age | 26 | 24 |
| Redness / Acne (skala 1–5) | 3 / 1 | 2 / 1 |
| Skin Type | dry | normal |
| Moisture Total / T / U (%) | 18 / 15 / 21 | 14 / 23 / 4 |
| Skin Tone (1–6) / Dark Circles (1–4) | 3 / 1 | 2 / 1 |
| Pores avg (grade) | 27 (normal) | 23 (good) |
| Wrinkles avg (grade) | 9 (good) | 8 (good) |
| Hidden Wrinkles avg (grade) | 2 (good) | 5 (good) |
| Pigmentation avg (grade) | 6 (good) | 6 (good) |
| Melanin avg (grade) | 4 (good) | 2 (good) |
| Red avg (grade) | 1 (good) | 1 (good) |
| Brown avg (grade) | 4 (good) | 5 (good) |
| Sebum avg (level) | 2 (1 = Dry) | 3 (3 = Normal) |
| Porphyrin avg (grade) | 0 (good) | 0 (good) |
| Skin Tone deviation avg (grade) | 6 (bad) | 3 (normal) |
| Radiance avg (grade) | 41 (bad) | 28 (bad) |

Nilai per zona untuk kelima sampel ada di `golden.json`.

## 10. Risiko dan Mitigasi

| ID | Risiko | Dampak | Mitigasi |
|---|---|---|---|
| **R1** | **Nomor HP tidak ada di PDF LineVu** | Penggabungan tidak bisa otomatis | Input/konfirmasi HP saat unggah (§6.3, langkah 6); kandidat dari kemiripan nama |
| **R2** | **Nomor HP pembeli marketplace tersamarkan** (terverifikasi M0: 100% di order, 92% di kontak "Pelanggan Umum") | Pembeli marketplace tidak bisa ditautkan otomatis | Diterima: cek LineVu hanya di Primaderma Center, yang pelanggannya 95% bernomor valid. Marketplace = `jubelio_contact_id`; gabung manual (FR-M3); kandidat Lemah dari 2 digit terakhir. Email kosong di 100% kontak, jadi tidak bisa jadi kunci cadangan |
| **R3** | Storage gratis Supabase hanya **1 GB** | Penuh bila volume cek tinggi | Terukur di M0: ±250–330 KB per pengecekan dengan kompresi otomatis; ±50 cek/bulan ≈ 15 MB/bulan → ±5 tahun. Batas kompresi mengetat otomatis di 70% dan 85%; pantau di halaman Penyimpanan |
| **R4** | Database 500 MB (plan gratis) | Aman untuk teks: estimasi < 100 MB/tahun pada 2.000 order/bulan | Jangan simpan payload mentah Jubelio; simpan kolom terpilih saja |
| **R5** | OCR salah baca angka | Data kulit keliru | Koordinat tetap + whitelist angka + validasi silang (Avg vs zona) + verifikasi manual wajib |
| **R6** | PDF template LineVu berubah (versi alat/ekspor baru) | Parser gagal | Validasi template di awal; mode input manual; konstanta koordinat terpusat di satu file |
| **R7** | Proyek Supabase gratis ter-*pause* bila tidak aktif seminggu; tidak ada backup otomatis | Aplikasi mati / kehilangan data | Sync harian sebagai aktivitas; backup mingguan (§8) |
| **R8** | Satu nomor HP dipakai beberapa orang (keluarga) | Riwayat kulit tercampur | Label "Perlu dicek" (FR-M2); grafik per subjek (§6.6) |
| **R9** | Pesan WhatsApp promosi ke pelanggan yang hanya menyetujui pengecekan kulit | Risiko kepatuhan dan keluhan pelanggan | Tambahkan penjelasan penggunaan untuk follow up pada formulir persetujuan toko; gunakan `do_not_contact` |
| **R10** | Plan gratis Netlify: **300 kredit/bulan, batas keras**; habis berarti **semua situs dihentikan**. Deploy production = 15 kredit | Aplikasi mati sampai bulan berikutnya | Production branch = `production`, rilis ≤ 2×/minggu, uji lewat Deploy Preview (gratis) atau `dev:cloud`; perkiraan ±140 kredit/bulan. Cadangan: frontend pindah ke Cloudflare Pages |

## 11. Asumsi dan Pertanyaan Terbuka

Asumsi di bawah dipakai di PRD ini; mohon dikoreksi bila keliru.

1. ~~"±2.000 per bulan" diasumsikan jumlah order~~ → Terjawab M0: ±1.650 order/bulan.
2. **Membership** disebut dalam visi Customer 360° tetapi tidak ada dalam daftar fitur v1; dianggap **fase berikutnya** (§12).
3. ~~Berapa pengecekan kulit per bulan?~~ → ±50 per bulan, dengan kompresi foto otomatis.
4. ~~Akses API Jubelio~~ → Terjawab: API lama dengan email + password; tidak ada rate-limit yang terlihat.
5. Seberapa jauh **backfill** order yang dibutuhkan (default 12 bulan)?
6. Apakah formulir persetujuan toko sudah mencakup **kontak promosi via WhatsApp** (R9)?
7. ~~Status order yang dihitung sebagai penjualan~~ → `internal_status = COMPLETED`.
8. Apakah ada cara mengambil **nomor HP dari sistem LineVu** (misalnya pada kolom ID pelanggan di alat) agar R1 bisa dikurangi?
9. ~~Lokasi pengecekan LineVu~~ → Hanya di Primaderma Center.

## 12. Peta Jalan dan Milestone

| Milestone | Isi | Kriteria selesai |
|---|---|---|
| **M0 — Spike teknis** ✅ | (a) Jubelio API, (b) parser PDF, (c) batas Netlify dan Supabase | **Selesai 26 Nov 2026: GO** (lihat `docs/m0-laporan.md`) |
| **M1 — Fondasi** ✅ | Repo, Vite + TS, Supabase project, migrasi skema, RLS, login username/password, halaman kelola pengguna | Tiga role bisa login; uji RLS lulus. **Selesai 27 Nov 2026** (production: primaderma.netlify.app) |
| **M2 — Sync Jubelio** ✅ | Scheduled + Background Function, backfill, normalisasi HP, log, tombol Sync Manual | Sync harian dan manual berjalan; data order/kontak tampil. **Selesai 28 Nov 2026**: 21.501 order cocok dengan Jubelio, sync manual di production berhasil |
| **M3 — Unggah LineVu** ✅ | Pipeline PDF, layar verifikasi, penyimpanan foto, review penggabungan | Dua PDF contoh lulus set data emas; analisis tertaut ke pelanggan. **Selesai 28 Nov 2026**: uji E2E di Chrome dengan CSP production (`npm run test:e2e`), semua nilai = set data emas, foto ±250–280 KB per pengecekan. Ditunda: opsi simpan PDF asli (FR-L5) dan gabung pelanggan manual (FR-M3, S) |
| **M4 — Profil 360°** ✅ | Daftar pelanggan, detail dengan 4 tab, grafik perkembangan, pembanding foto | Grafik dua sampel tampil benar. **Selesai & dirilis 30 Nov 2026**: uji E2E grafik + pembanding + foto lolos; daftar 9 ribu pelanggan ±120 ms, cari ±40 ms. Ditunda: ekspor CSV (FR-C3, C) |
| **M5 — Follow up dan Dashboard** ✅ | Template, follow up via `wa.me`, widget dashboard | Alur E2E lengkap lulus; backup dan restore teruji. **Selesai & dirilis 30 Nov 2026**: E2E login → unggah → verifikasi → tautkan → grafik → follow up WA lulus; latihan restore (`npm run backup:drill`) lulus. Backup GitHub Actions pertama (30 Nov) berhasil dan isinya diverifikasi cocok dengan cloud |
| **Fase 2** | Membership, saran produk berbasis aturan, atribusi pembelian, ekspor CSV, penggabungan pelanggan lanjutan, pemindahan storage bila perlu | Ditentukan setelah v1 dipakai |

## 12a. Sprint 1 (Des 2026): fokus Primaderma Center

Keputusan pemilik produk (30 Nov 2026):

- Prioritas = data dari **Jubelio POS** (satu toko, "Pusat") yang dikelola BA dan Admin; marketplace tetap tersedia tetapi bukan tampilan utama.
- **Penjual (salesmen) di Jubelio = BA**; ditautkan ke akun aplikasi oleh admin.
- **Member** otomatis bagi yang sudah berbelanja di toko; konsep mirip affiliate. **Aturan membership (level, poin, benefit) ditunda** sampai ditentukan pemilik produk. Fitur loyalty bawaan Jubelio ada tetapi hampir tidak dipakai (poin di 1% order).
- Jubelio tetap **sumber utama** data pelanggan; aplikasi hanya membaca. Kasir mengisi tanggal lahir & jenis kelamin di kontak Jubelio (field tersedia, saat ini kosong di 99% pelanggan toko).
- Sync ringan **per jam 09.00–18.00 WIB** selain sync lengkap 02.00 WIB.
- Tampilan baru: bersih & modern, warna brand coral #FF9D9D + navy #293681.

Temuan data (300 order POS + 40 kontak): penjual tercatat di 82–86% order, kasir & metode bayar 100% (QRIS 60%, Kas 33%, Debit 7%), promo di 19% order, 1 order tanpa pelanggan; ±50–60 transaksi toko per bulan; 678 pelanggan toko, 477 member, 187 belanja ≥ 2×.

## 12b. Sprint 2 (Des 2026): kerja harian BA & penjualan (kelompok A + B)

Kartu Pelanggan (cari cepat), Tugas Hari Ini (follow up jatuh tempo, ulang tahun, member baru, saran aturan, peluang, perlu perhatian; "Lewati"), linimasa pelanggan, badge menu & toast; saran produk dari hasil kulit dan saran follow up setelah belanja (aturan dikelola admin, **tidak ada pesan otomatis**), atribusi follow up → pembelian (≤ 14 hari), segmen RFM (ambang dari data toko: jeda belanja median 25 hari, p75 53, p90 112 → aktif ≤ 60 hari, perlu perhatian 61–120, hampir hilang 121–240, tidak aktif > 240). FR-F7 dan FR-F8 dari §6.8 kini terpenuhi.

## 12c. Sprint 3 (Des 2026): data rapi, admin, kemudahan pakai, operasional (kelompok C + E + F)

Gabung pelanggan manual + batalkan (FR-M3 terpenuhi; kandidat ganda di Kualitas Data), ekspor CSV khusus admin yang tercatat, halaman Audit Log (aktivitas + error aplikasi), PWA (bisa dipasang, halaman offline, tata letak HP), perintah cepat Ctrl + K, bantuan per halaman dan panduan awal, pencatatan error browser + cek kesehatan harian via GitHub Actions (email bila bermasalah), CI GitHub, tipe database otomatis, dan staging (proyek Supabase kedua, dijalankan lokal; `docs/staging.md`). Kelompok D (membership, affiliate, laporan bulanan, target BA) menunggu keputusan pemilik produk.

## 12d. Sprint 4 (Des 2026): fokus Jubelio POS

Keputusan pemilik produk (1 Des 2026): tampilkan data toko (Jubelio POS) saja, online disembunyikan tetapi datanya tetap disimpan; follow up H+7 setelah **setiap** pembelian; ekspor penjualan ke Excel dengan periode harian/mingguan/bulanan/tahunan/bebas, **khusus admin**; tampilkan "pelanggan baru yang kembali"; tampilan dipadatkan di desktop, tablet, dan HP. Tidak dibuat karena sudah ada di Jubelio: pengingat produk habis dan rekap kasir harian. Target BA belum ada. Syarat kelengkapan data untuk membership dikerjakan bersama aturan membership nanti. Temuan: jumlah barang POS selama ini terbaca 0 (Jubelio mengirim `qty_in_base`), sudah diperbaiki.

## 12e. Peran pengguna (Des 2026)

Keputusan pemilik produk (1 Des 2026): empat peran **BA, Supervisor, Admin, Super Admin**, ditambah Developer sebagai peran teknis (baca saja, nomor HP disamarkan). Setiap peran mendapat semua hak peran di bawahnya. BA: pelanggan dan tugas sendiri, follow up, LineVu, kinerja sendiri, tanpa menu Penjualan. Supervisor: semua BA, gabung pelanggan, Kualitas Data, Penjualan tanpa unduh (satu toko). Admin: ekspor, template, aturan, sync, Audit Log, Penyimpanan. Super Admin: akun dan peran, tautan BA, hapus permanen. Akun Admin lama menjadi Super Admin. Fitur tampil sesuai peran, dan database menegakkan aturan yang sama (bagian §3 diperbarui oleh ini).

## 12f. Sprint 5 (Des 2026)

Keputusan pemilik produk: kampanye WhatsApp massal **tidak** dibuat (risiko nomor diblokir); follow up tetap satu per satu, personal, ke pelanggan yang pernah belanja, dan yang menolak ditandai jangan dihubungi. Dikerjakan: ajakan cek kulit ulang dari cek kulit terakhir, cara pakai produk di pesan, aktivitas follow up per BA untuk supervisor, formulir data pelanggan lewat QR (pelanggan mengisi sendiri; Jubelio tetap sumber utama; persetujuan WhatsApp dicatat untuk UU PDP), dan "data member lengkap" (HP valid, tanggal lahir, jenis kelamin) sebagai persiapan syarat membership. Rilis ke production menunggu versi final.

## 12g. Follow up otomatis (Des 2026)

Keputusan pemilik produk: setiap penjualan (invoice) baru di toko otomatis masuk ke Follow Up (H+7, sesuai aturan yang ditandai otomatis), ditugaskan ke BA yang melayani, dengan pesan siap kirim; pengiriman tetap manual lewat WhatsApp di perangkat BA. Follow up juga tetap bisa ditambahkan secara manual dari halaman Follow Up, profil pelanggan, atau Tugas Hari Ini.

## 13. Panduan pengembangan

**Struktur repo yang disarankan**

```
/src                  # React + Vite + TS
  /features           # auth, customers, skin, followup, dashboard, sync, admin
  /lib                # supabaseClient, phone.ts, format.ts
  /pdf                # template.ts (koordinat), extract.ts, ocr.ts, validate.ts
/netlify/functions    # sync-scheduled.mts, sync-jubelio-background.mts, sync-run.mts, admin-users.mts
/supabase/migrations  # SQL migrasi + policy RLS
/fixtures             # golden.json (tanpa data pribadi)
/fixtures-private     # PDF asli (di .gitignore)
PRD.md
```

**Pustaka yang disarankan:** React Router, TanStack Query, `@supabase/supabase-js`, Tailwind CSS + shadcn/ui, Recharts, `pdfjs-dist`, `tesseract.js`, Zod + React Hook Form, Vitest, Playwright. Tipe database dibuat dengan `supabase gen types typescript`.

**Variabel lingkungan (Netlify):** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (hanya Function), `JUBELIO_EMAIL`, `JUBELIO_PASSWORD`, `BACKFILL_FROM`. Frontend hanya memakai `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY`.

**Aturan kerja**

1. Kerjakan **berurutan per milestone** dan mulai dari **M0**; jangan lanjut sebelum keputusan R1 dan R2 jelas.
2. Setiap tabel baru **wajib** punya RLS, **`grant` eksplisit** ke role yang membutuhkan (sejak Okt 2026 Supabase tidak lagi memberi akses Data API otomatis; tanpa `grant` muncul error 42501), dan uji untuk tiga role.
3. Tidak ada secret, PDF asli, foto, atau data pelanggan di Git.
4. Seluruh teks UI dalam Bahasa Indonesia; kode, nama tabel, dan komentar teknis dalam bahasa Inggris.
5. Semua operasi sync harus idempoten dan dapat diulang aman.
6. Konstanta koordinat PDF hanya di `src/pdf/template.ts`.
7. Setiap fitur disertai kriteria penerimaan yang diuji (unit/E2E) sebelum dianggap selesai.
8. Hemat kredit Netlify: production branch Netlify = `production` (push ke `main` tidak men-deploy); rilis dengan `npm run deploy:prod` (Netlify CLI + token akun kantor; plan Free memblokir build dari push non-anggota) ≤ 2×/minggu; uji lewat `npm run dev:cloud` atau Deploy Preview.
9. Asisten pengembangan tidak melakukan `git commit`/`push`; pemilik produk yang mendorong ke GitHub.
