# Laporan M0 — Spike Teknis

| | |
|---|---|
| **Tanggal** | 26 November 2026 |
| **Status** | M0 **selesai**: (a) Jubelio API, (b) parser PDF, (c) batas Netlify/Supabase. Keputusan: **GO ke M1** |

## M0(b) — Parser PDF LineVu

### Keputusan: **GO** untuk jalur parser di browser berbasis koordinat

| Ukuran | Hasil |
|---|---|
| Set uji | 5 PDF (`fixtures-private/1–5.pdf`), satu pelanggan, 5 tanggal ukur (Mei 2025 – Sep 2026) |
| Field yang diuji | 840 (168 per PDF: identitas, Total Result, 11 metrik × zona × nilai terukur/kelompok usia, grade) |
| Terbaca benar | **840 / 840 (100%)**; pada data uji yang tidak dipakai untuk kalibrasi (PDF 2–5): 672 / 672 |
| Salah tanpa tanda | **0** |
| Benar tapi ditandai ragu | 35 (4,2%) — BA hanya perlu melirik field ini |
| Waktu proses | render 14 halaman 3–7 dtk + ekstraksi ±1 dtk per PDF (Node; browser diukur di M3) |
| Target G2 (≥ 95% benar sebelum koreksi) | **Terpenuhi** pada set ini |

### Cara kerja (ringkas)

1. `pdf.js` merender halaman pada 2× (1904 × 2464 px); gambar asli di PDF ±235 dpi, jadi tidak ada detail yang hilang.
2. **Angka di grafik batang** adalah sumber utama, karena memuat nilai per zona, nilai kelompok usia, dan Avg sekaligus. Posisi batang dihitung dari jumlah zona, puncak batang dideteksi dari piksel, lalu digit di atasnya diambil per komponen.
3. **Digit dibaca dengan pencocokan pola font**, bukan Tesseract. Font LineVu selalu sama, dan dalam uji Tesseract salah membaca angka tunggal (misalnya "11" jadi "1", "6" jadi "0"). Pola 0–9 dibangun dari PDF 1 (`npm run build:digits`). Tesseract tetap dipakai untuk nama, jenis kelamin, tanggal, dan moisture.
4. **Centang dan titik merah** (Redness, Acne, grade, level Sebum, Skin Tone, Dark Circles, Skin Type) dibaca lewat jumlah piksel gelap/merah pada posisi tetap.
5. **Pemeriksaan silang otomatis:** kotak Avg dibanding batang Avg; Avg dibanding rata-rata zona (±1); Skin Tone halaman 3 dibanding halaman 13; jumlah label zona pada sumbu-x (mendeteksi perubahan template); kecocokan pola digit yang rendah.
6. Semua koordinat ada di [src/pdf/template.ts](../src/pdf/template.ts).

### Temuan yang mengoreksi PRD

| # | Temuan | Usulan perubahan PRD |
|---|---|---|
| 1 | Moisture bisa **melebihi 30%** (PDF 4: "36% / 30%" dan "60% / 30%") | FR-L1: rentang moisture 0–100, bukan 0–30 (sudah diterapkan) |
| 2 | Grafik batang memuat **nilai kelompok usia per zona** dan, khusus Skin Tone, **indeks skin tone per zona** | Sesuai dengan `skin_metric_zones.age_group_value` / `skin_tone_index`; tidak perlu tabel baru |
| 3 | Set zona tetap per metrik: Pores/Sebum/Porphyrin A,B,G,H · Wrinkles A,C,D,E,F,I,J · Hidden Wrinkles A,E,F,G,H,I,J · Pigmentation/Melanin/Red/Brown/Skin Tone A,B,E,F,G,H · Radiance A,G,H | Bisa jadi constraint/validasi di DB |
| 4 | Field "Age" bernilai 29 di **kelima** PDF (rentang 16 bulan) | Menguatkan §5.2: abaikan Age, hitung dari tanggal lahir |
| 5 | Sebum hanya menampilkan label level yang dicentang (Dry … Oily); levelnya 1–5 | Sesuai PRD |
| 6 | Langkah 4 §6.3 menyebut Tesseract untuk angka | Ganti menjadi "pencocokan pola digit; Tesseract untuk teks" |

### Ukuran foto (risiko R3)

11 foto per pengecekan, ukuran asli ±794 × 1067 px:

| Setelan WebP | Per pengecekan | Kapasitas 1 GB |
|---|---|---|
| 1000 px, q80 (PRD) | 430–610 KB | ±1.700–2.400 pengecekan |
| 1000 px, q70 | 320–440 KB | ±2.400–3.300 |
| 800 px, q75 | 260–360 KB | ±2.900–4.000 |

Estimasi PRD (±1 MB per pengecekan) ternyata terlalu pesimis; pemakaian nyata kira-kira separuhnya. Usul: tetap pakai setelan PRD, lalu turunkan ke 800 px q75 bila pemakaian storage melewati 70%.

### Batasan dan risiko yang tersisa

- **Kelima sampel berasal dari satu orang dan satu alat.** Belum teruji untuk pelanggan pria, nilai 3 digit (misalnya ≥ 100), atau ekspor dari PC/versi LineVu lain. **Mohon kirim 5–10 PDF pelanggan lain** sebelum M3 untuk uji tambahan.
- Pasangan digit 5/6 adalah pasangan yang paling mirip; kasus yang meragukan sudah otomatis ditandai.
- `fixtures/golden.json` diisi dari pembacaan manual dan **wajib diverifikasi Paka** (ubah `"verified": true` per file setelah dicek).
- R1 tetap berlaku: nomor HP memang tidak ada di PDF.

### Cara menjalankan

```bash
npm install
npm run spike:parse -- fixtures-private/1.pdf   # tampilkan hasil ekstraksi
npm run eval:golden                             # akurasi terhadap golden.json
npm test                                        # unit test + golden (golden dilewati jika fixtures-private/ tidak ada)
```

## M0(a) — Jubelio API

### Keputusan R2: **GO bersyarat** untuk kunci nomor HP

Nomor HP bisa jadi kunci penggabungan untuk **pelanggan toko offline/POS** (tempat pengecekan LineVu dilakukan), tetapi **tidak untuk pembeli marketplace**, karena Jubelio menyamarkan nomor mereka. Pembeli marketplace tetap tampil sebagai pelanggan "Hanya Jubelio" dan bisa digabung manual (FR-M3).

### Data nyata (diambil 26 Nov 2026, hanya membaca, via API lama `api2.jubelio.com`)

| Ukuran | Hasil |
|---|---|
| Autentikasi | `POST /login` {email, password} → `token`; header `authorization: <token>` (tanpa "Bearer"). **Kredensial salah dibalas HTTP 500** (`code: "Invalid email or password"`), jadi login tidak boleh di-retry otomatis |
| Total data | **21.405 order** (sejak 31 Jul 2025), **9.308 kontak customer**, **118 produk** (item group dengan varian) |
| Volume | Okt 2026: ≥ 564 (sebagian), 1–26 Nov 2026: **1.436** → ±1.650 order/bulan (asumsi PRD 2.000 masih aman) |
| Channel (500 order sampel) | SHOPEE 92%, "Shop \| Tokopedia" (TikTok Shop) 5%, JUBELIO-POS 3%, TOKOPEDIA <1% |
| Kecepatan | median 133 ms, p95 617 ms per request; tidak ada header rate-limit dan tidak ada 429 |

**Nomor HP (inti R2)**

| Sumber | Valid | Disamarkan | Kosong |
|---|---|---|---|
| Detail order marketplace (`customer_phone`, `shipping_phone`) | 0% | **100%** (`*****…99`, hanya 2 digit terakhir) | 0% |
| Detail order **POS** | 0% | 93% | 7% |
| Kontak customer (500 sampel) | **15%** | 78% | 7% |
| Kontak kategori **"Pelanggan Primaderma Center"** | **95%** (62/65) | 0% | 5% |
| Kontak kategori "Pelanggan HO" | 90% (9/10) | 0% | 10% |
| Kontak kategori "Pelanggan Umum" (marketplace) | 1% | 92% | 7% |
| Kontak yang terhubung ke order POS | **86%** (12/14) | 0% | 14% |

Temuan pendukung:

- **Nomor asli hanya ada di kontak, tidak pernah di order** (termasuk order POS). Sync harus mengambil HP dari `/contacts/customers/`, lalu menautkannya lewat `contact_id` di detail order.
- **Format kontak marketplace:** `******99 - <buyer_id>`. Angka setelah " - " sama persis dengan `buyer_id` order (26/26 cocok), dan 343 dari 346 unik. Artinya Jubelio sudah membuat **satu kontak per pembeli marketplace**, sehingga pembeli berulang di Shopee/TikTok tetap terkumpul dalam satu `contact_id`.
- Email kosong di 100% kontak dan order sampel, jadi **email tidak bisa jadi kunci cadangan**.
- 84 dari 500 nama kontak juga disamarkan (`*`).
- Hanya 1 nomor valid yang dipakai lebih dari 1 kontak (R8 kecil).

### Fakta API untuk desain sync (M2)

| Kebutuhan | Cara di API lama (terverifikasi) |
|---|---|
| Daftar order | `GET /sales/orders/?page=&pageSize=` → `{data, totalCount}`; **urutan bawaan acak**, jadi selalu pakai `sortBy=` + `sortDirection=` |
| Sync inkremental | `lastModifiedSince=<ISO>` berfungsi (658 order berubah sejak 20 Nov), dan `sortBy=last_modified` berfungsi. Rencana: `lastModifiedSince=<cursor − 1 hari>&sortBy=last_modified&sortDirection=ASC`, kursor = `last_modified` terakhir yang tersimpan |
| Rentang tanggal | `transactionDateFrom` / `transactionDateTo` berfungsi (untuk backfill) |
| Detail order + item | `GET /sales/orders/{salesorder_id}` → `contact_id`, `items[]` (`item_code`, `item_name`, `qty`, `price`, `amount`, `is_canceled_item`), `channel_status`, `internal_status`, `grand_total`, `source_name` |
| Kontak | `GET /contacts/customers/?page=&pageSize=` → `contact_id`, `contact_name`, `phone`, `mobile`, `email`, `category_display`, alamat. Tidak ada `last_modified`, jadi **baca ulang penuh setiap hari** (±94 halaman × ±150 ms ≈ 15 detik) |
| Produk | `GET /inventory/items/` → `item_group_id`, `item_name`, `variants[]`, `last_modified` |
| Status order | `internal_status`: COMPLETED, CANCELED, RETURNED (+ status proses); `is_paid`; `is_canceled` |
| Batasan Open API (Shopee > 90 hari tidak tampil) | **Tidak berlaku** di API lama: riwayat sejak Jul 2025 lengkap. Backfill 12 bulan aman |

### Usulan perubahan PRD

1. **§6.4 dan §7.2:** HP dari kontak (bukan order) adalah kunci utama untuk pelanggan offline/POS. Untuk marketplace, identitas pelanggan = `jubelio_contact_id` (`phone_status = masked`), tanpa penggabungan otomatis.
2. **FR-M1 (tambahan, opsional):** kandidat "Lemah" untuk pembeli marketplace bila **2 digit terakhir** HP tersamar sama dengan HP yang diinput BA **dan** nama mirip. Hanya sebagai saran; BA tetap memutuskan.
3. **§7.1 `orders.channel`:** "Shop | Tokopedia" dipetakan ke `tiktok`, JUBELIO-POS ke `pos`.
4. **FR-D2:** usul "penjualan" = `internal_status = COMPLETED` (perlu konfirmasi pemilik produk, pertanyaan §11 no. 7).
5. **§5.1:** kredensial salah = HTTP 500, jadi jangan retry login.

### Alat

- [src/lib/phone.ts](../src/lib/phone.ts): normalisasi HP sesuai §7.2 (15 unit test). Pola tersamar `******99 - 123…` dan `(+62)812******34` dikenali sebagai `masked`.
- [scripts/research/probe-jubelio.ts](../scripts/research/probe-jubelio.ts) (`npm run probe:jubelio`): hanya memakai GET dan hanya mencetak agregat. Data mentah tersimpan di `fixtures-private/jubelio/` (dikecualikan dari Git).

## M0(c) — Batas paket gratis Netlify dan Supabase

Diperiksa dari dokumentasi resmi pada 26 Nov 2026.

### Netlify (paket Free berbasis kredit)

| Fakta | Nilai | Dampak |
|---|---|---|
| Kuota | **300 kredit/bulan, batas keras.** Kalau habis, **semua situs dihentikan** ("Site not available") sampai siklus berikutnya | Risiko utama |
| Deploy production | **15 kredit per deploy.** Deploy Preview, branch deploy, deploy gagal, dan rollback gratis | Maksimal ±18 deploy production/bulan |
| Function compute | 10 kredit per GB-jam (memori default 1 GB) | Sync harian 2–3 menit ≈ 10–15 kredit/bulan |
| Request web | 2 kredit per 10.000 request | Untuk ±5 pengguna, praktis nol |
| Bandwidth | 20 kredit per GB | Aplikasi internal kecil, praktis nol |
| Scheduled Function | Tersedia di Free; **batas 30 detik** | Sesuai PRD: hanya pemicu |
| Background Function | **Tersedia di Free**; batas 15 menit; payload 256 KB | Sesuai PRD |
| Function sinkron | Batas 60 detik; payload 6 MB | Sesuai PRD (parsing PDF tetap di browser) |

**Perkiraan pemakaian bulanan:** sync ±15 + traffic ±5 + deploy (8 × 15 = 120) ≈ **140 dari 300 kredit**. Aman **asal deploy production dibatasi**.

Aturan yang diusulkan (risiko R10):

1. Uji perubahan lewat **Deploy Preview** (gratis). Deploy production cukup **≤ 2× per minggu**.
2. Aktifkan **"Stop auto publishing"** di Netlify, supaya setiap push ke GitHub tidak otomatis memakan 15 kredit. Publikasi dilakukan manual lewat dashboard.
3. Pantau pemakaian kredit setiap bulan. Kalau mendekati 300, pindahkan hosting frontend ke Cloudflare Pages (deploy gratis), sementara sync tetap di Netlify atau dipindah ke GitHub Actions.

### Supabase (Free)

| Fakta | Nilai | Dampak |
|---|---|---|
| Database | 500 MB | Estimasi data saat ini (21 rb order, ±40 rb item, 9 rb kontak) ±30–50 MB; tumbuh ±20 rb order/tahun. Aman bertahun-tahun |
| File storage | 1 GB; unggahan maksimal 50 MB per file | Dengan kompresi otomatis (di bawah): ±15 MB/bulan → **±5 tahun** |
| Egress | 5 GB/bulan | Foto ±30 KB; aman |
| Proyek aktif | Maksimal 2 | Cukup (1 proyek) |
| **Pause** | "Free projects are paused after 1 week of inactivity" | Sync harian menulis ke DB setiap hari, jadi proyek tetap aktif (R7) |
| **Backup** | **Tidak ada** backup otomatis | Wajib backup mingguan `pg_dump` via GitHub Actions (PRD §8) + salinan foto terpisah |
| Email Auth | Layanan email bawaan dibatasi 2 email/jam | Tidak berpengaruh: login memakai email sintetis, akun dibuat admin dengan `email_confirm: true`, konfirmasi email dimatikan |
| **Perubahan 2026: GRANT eksplisit** | Sejak 30 Mei 2026 (proyek baru) dan 30 Okt 2026 (semua proyek), tabel baru di `public` **tidak terbaca Data API/supabase-js tanpa `grant` eksplisit** (error 42501 "permission denied") | **Setiap migrasi wajib menyertakan `grant … to authenticated` selain RLS** |

### Kompresi foto otomatis (keputusan: ±50 pengecekan/bulan)

Diimplementasikan di [src/lib/photo.ts](../src/lib/photo.ts) (7 unit test):

- Mulai dari 800 px pada kualitas 0,75 → 0,65 → 0,55, lalu 640 px bila perlu, sampai foto ≤ **40 KB**.
- Batas otomatis mengetat menjadi 30 KB saat storage terisi ≥ 70%, dan 22 KB / 640 px saat ≥ 85%.
- Hasil pada 5 PDF: **248–326 KB per pengecekan** (sebelumnya 430–610 KB dengan setelan PRD 1000 px q0,8). Pada perbesaran 3×, titik anotasi pori dan kerutan tetap terbaca.

## Keputusan pemilik produk (26 Nov 2026)

| Pertanyaan | Jawaban |
|---|---|
| Status order yang dihitung sebagai penjualan | Hanya `internal_status = COMPLETED` |
| Volume pengecekan kulit | ±50 per bulan, dengan kompresi foto otomatis |
| Lokasi pengecekan LineVu | Hanya di Primaderma Center, jadi pelanggan cek kulit = pelanggan toko yang nomor HP-nya valid di Jubelio (95%) |

## Kesimpulan M0: **GO ke M1**

- **Parser PDF:** 840/840 field benar, 0 salah diam-diam.
- **Kunci HP (R1, R2):** berjalan untuk pelanggan toko, kelompok yang memang melakukan cek kulit. Pembeli marketplace tetap tampil sebagai pelanggan "Hanya Jubelio" berbasis `contact_id`.
- **Paket gratis:** cukup, dengan dua disiplin: deploy production dibatasi, dan migrasi selalu menyertakan GRANT.

### Rangkuman perubahan PRD yang diusulkan

1. FR-L1: moisture 0–100, bukan 0–30.
2. §6.3 langkah 4: angka dibaca dengan pencocokan pola digit; Tesseract untuk teks.
3. §6.3 langkah 7 / FR-L5: kompresi foto otomatis dengan batas ukuran (bukan 1000 px q0,8 tetap).
4. §6.4 / §7.2: HP diambil dari kontak Jubelio, bukan dari order. Pembeli marketplace = `jubelio_contact_id`, `phone_status = masked`.
5. FR-M1 (opsional): kandidat "Lemah" dari 2 digit terakhir HP tersamar + nama mirip.
6. §7.1: "Shop | Tokopedia" dipetakan ke `tiktok`, JUBELIO-POS ke `pos`.
7. FR-D2: penjualan = `internal_status = COMPLETED`.
8. §13 aturan kerja: setiap migrasi menyertakan `grant` eksplisit + RLS; deploy production ≤ 2×/minggu, auto publishing dimatikan.
9. §5.1: kredensial Jubelio salah dibalas HTTP 500, jadi login tidak boleh di-retry.
