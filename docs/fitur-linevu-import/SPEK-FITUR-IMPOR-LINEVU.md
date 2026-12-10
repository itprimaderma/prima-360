# Spesifikasi Fitur: Impor Hasil Analisis Kulit Line-Vu

> **Untuk AI Agent.** Dokumen ini adalah spesifikasi lengkap untuk membangun fitur impor laporan PDF mesin analisis kulit **Line-Vu** di proyek ini.
> Fitur ini sudah pernah dibuat dan teruji di proyek lain (CodeIgniter 3). Implementasi pembaca PDF-nya disertakan sebagai referensi.
> Tugasmu: **menyesuaikan fitur ini ke stack & konvensi proyek ini**, bukan menyalin mentah.

## 0. Isi paket & cara memakai dokumen ini

| File | Isi |
|---|---|
| `SPEK-FITUR-IMPOR-LINEVU.md` | Dokumen ini: alur, kontrak data, aturan validasi, kriteria selesai |
| `referensi/linevu-reader.js` | **Pembaca PDF di browser yang sudah terbukti akurat** (vanilla JS, tanpa framework). Sumber kebenaran untuk semua koordinat & ambang. Komentarnya berbahasa Indonesia; atribut `data-*` dan endpoint di dalamnya milik proyek lama, jadi sesuaikan |
| `vendor/pdfjs/` | PDF.js 6.4.299 (`pdf.min.js` + `pdf.worker.min.js`, ES module) |
| `vendor/tesseract/` | Tesseract.js (API `createWorker('eng', 1, {...})`) + core WASM SIMD-LSTM + `lang/eng.traineddata.gz` |

**Urutan kerja yang diminta:**
1. Pelajari proyek ini dulu: stack, struktur folder, cara routing, ORM / query, migrasi, autentikasi & hak akses, penyimpanan file, komponen UI, dan cara pengujian. Ikuti konvensi yang sudah ada.
2. Tulis rencana singkat (file yang dibuat/diubah, tabel, endpoint) dan **tanyakan ke pengguna** hal yang tidak bisa disimpulkan dari kode. Lihat bagian 11.
3. Kerjakan bertahap sesuai bagian 10, uji tiap tahap.

---

## 1. Tujuan

Petugas (mis. Beauty Advisor) memeriksa kulit customer dengan mesin Line-Vu, lalu mendapat **laporan PDF 14 halaman**. Fitur ini:
1. Membaca PDF itu **di browser** (OCR + deteksi centang), mengisi form otomatis.
2. Petugas **meninjau** angka yang ditandai ragu, mengisi data customer, meminta persetujuan customer.
3. Menyimpan hasil (angka + 11 foto wajah kecil) ke server, terhubung ke customer lewat **nomor HP**.
4. Menampilkan hasil dan **perbandingan** dengan pemeriksaan sebelumnya.

## 2. Prinsip yang wajib dipegang

1. **PDF tidak diunggah ke server.** Hanya angka hasil tinjauan, 11 foto WebP, dan sidik SHA-256 PDF yang dikirim. Alasan: privasi (UU PDP), hemat kuota (PDF ±5 MB vs kiriman ±300 KB), dan server/hosting tidak perlu memasang OCR.
2. **Server tidak memercayai hasil browser.** Semua angka divalidasi ulang, semua foto diperiksa lalu di-encode ulang.
3. **Manusia tetap memutuskan.** OCR bisa salah: kolom dengan keyakinan rendah ditandai dan wajib dicocokkan petugas sebelum disimpan.
4. **Aplikasi tidak menafsirkan angka sendiri.** Penilaian membaik/memburuk hanya dari perubahan **status** yang diberikan Line-Vu (Baik/Normal/Buruk), bukan dari naik-turunnya angka.
5. **Persetujuan customer wajib** dan waktunya dicatat.

## 3. Alur lengkap

```
Petugas membuka halaman impor
  └─ browser memanaskan PDF.js + worker Tesseract di latar (tidak ditunggu)
Petugas memilih file PDF
  ├─ SHA-256 dari bytes PDF (crypto.subtle) — sebelum PDF.js (buffer dipindah ke worker)
  ├─ PDF.js membuka PDF → jumlah halaman harus 14, selain itu tolak dengan pesan jelas
  ├─ per halaman: render HANYA area yang dibaca → potong kotak → OCR / deteksi centang / potong foto
  │     (render & OCR berjalan bersamaan; OCR antre di pool worker)
  └─ isi form; kolom ragu diberi tanda (warna + atribut), catatan "n kolom perlu dicocokkan"
Petugas meninjau
  ├─ isi No HP → (debounce 400 ms) cari customer: bila sudah ada, profil terisi + tautan hasil sebelumnya
  ├─ peringatan bila customer ini sudah punya pemeriksaan pada tanggal yang sama
  ├─ (opsional) produk yang dipakai customer + tanggal beli
  └─ centang persetujuan customer
Kirim multipart/form-data
Server: validasi → periksa & encode ulang 11 foto → transaksi DB (tolak duplikat SHA, upsert customer, simpan)
  └─ sukses: arahkan ke halaman hasil
```

## 4. Format laporan Line-Vu (yang membuat fitur ini khusus)

- **14 halaman, setiap halaman adalah gambar penuh tanpa lapisan teks.** Ekstraksi teks PDF tidak berguna; semua harus dibaca dari piksel.
- Tata letak **tetap**, jadi dipakai **template koordinat**. Satuan template: halaman dianggap selebar **952** satuan (tinggi ±1235). Render dilakukan selebar **2000 px** (resolusi asli gambar di PDF), lalu koordinat diskalakan `k = 2000 / 952`.
- Format tanggal Line-Vu: **bulan/tanggal/tahun** (`11/13/2025`). Umur ditulis seperti `34 (05/21/1991)`, tanggal lahir di dalam kurung.

### 4.1 Peta data per halaman (koordinat = satuan template `[x0, y0, x1, y1]`, titik = `[x, y]`)

> Jika ada perbedaan dengan `referensi/linevu-reader.js`, **file JS itulah yang benar**.

| Hal. | Data | Cara baca | Koordinat |
|---|---|---|---|
| 1 | Tanggal pemeriksaan | OCR, whitelist `0123456789/` | `[655,703,765,728]` |
| 1 | Nama | OCR bebas | `[400,785,700,812]` |
| 1 | Gender (`Female`/`Male`) | OCR bebas | `[400,830,560,856]` |
| 1 | Umur (tanggal lahir) | OCR, whitelist `0123456789()/ ` | `[400,878,640,906]` |
| 2 | Usia kulit | OCR angka | `[345,203,430,232]` |
| 2 | Kemerahan 1–5 | centang (5 lingkaran) | y=367, x = 383, 443, 503, 563, 622 |
| 2 | Jerawat 1–5 | centang (5 lingkaran) | y=433, x = 383, 443, 503, 563, 622 |
| 2 | Tipe kulit | titik merah di diagram (lihat 4.3) | area `[333,568,675,750]` |
| 2 | Kelembapan total / T / U (%) | OCR, whitelist `0123456789%/`, ambil angka pertama `^(\d+)%` | `[612,925,655,950]`, `[612,975,655,1000]`, `[612,1025,655,1050]` |
| 3 | Skin tone (Fitzpatrick) | centang (6 lingkaran), **urutan dibalik**: paling kiri = Tipe VI | y=808, x = 305, 375, 450, 525, 597, 670 |
| 4–14 | 11 metrik: nilai "Avg." | OCR angka | `[622,434,735,455]` |
| 4–14 | Status Baik/Normal/Buruk | centang (3 lingkaran, radius 9) | y=532, x = 617, 680, 740 |
| 11 | Status sebum (5 tingkat) | centang (5 lingkaran, radius 8) | y=535, x = 598, 638, 680, 720, 762 |
| 13 | Dark circle 1–4 | centang (4 lingkaran, radius 7) | y=897, x = 334, 387, 440, 493 |
| 4–14 | Foto wajah | potong → perkecil → WebP | `[125,245,522,779]` |

Urutan metrik halaman 4–14 (kunci → label):

| Hal. | Kunci | Label | Skala |
|---|---|---|---|
| 4 | `pores` | Pori-pori | status |
| 5 | `wrinkles` | Kerutan | status |
| 6 | `hidden_wrinkles` | Kerutan tersembunyi | status |
| 7 | `pigmentation` | Pigmentasi | status |
| 8 | `melanin` | Melanin | status |
| 9 | `red` | Kemerahan | status |
| 10 | `brown` | Flek coklat | status |
| 11 | `sebum` | Sebum (minyak) | sebum |
| 12 | `porphyrin` | Porfirin (bakteri) | status |
| 13 | `skin_tone` | Skin tone (warna kulit) | status (+ dark circle) |
| 14 | `radiance` | Kilau kulit | status |

Skala: `status` = `Baik`, `Normal`, `Buruk` (urutan dari terbaik). `sebum` = `Kering`, `Level 2`, `Level 3`, `Level 4`, `Berminyak` (bukan baik/buruk).

### 4.2 Teknik membaca angka (OCR)
1. Potong kotak dan perbesar **2×** (identitas halaman 1: 3×) di atas latar putih.
2. **Binarisasi**: luminans `0.299R + 0.587G + 0.114B < 140` → hitam, sisanya putih. Huruf zona & garis wajah yang abu-abu hilang.
3. **Potong ke tinta**: cari kotak piksel hitam. Bila < 20 piksel → kotak kosong (nilai `null`). Hitung jumlah kelompok kolom bertinta (≈ jumlah karakter). Skalakan ke tinggi huruf **40 px** + margin putih 20 px.
4. Tesseract dengan whitelist digit, page segmentation mode **7**. Bila jumlah digit hasil ≠ jumlah kelompok tinta, ulangi dengan mode **8**, lalu **13**. Bila tetap tidak cocok, keyakinan = 0.
5. Keyakinan = **minimum keyakinan karakter angka** saja (tanda `%`/`/` sering berskor 0 walau benar).
6. **Keyakinan < 80 → tandai kolom untuk ditinjau.**

### 4.3 Deteksi centang & tipe kulit
- **Centang**: untuk tiap lingkaran, hitung rasio piksel gelap (luminans < 90) dalam kotak `2r × 2r` (r = 9 satuan, kecuali disebut lain). Terpilih = rasio tertinggi, **yakin bila** rasio tertinggi > 0,06 **dan** > 2,5 × rasio kedua. Tidak yakin → kosong + tandai.
- **Tipe kulit**: cari piksel merah (`R > 180, G < 70, B < 70`) di area `[333,568,675,750]`, ambil titik pusatnya `(cx, cy)` dalam satuan template:
  - `447 ≤ cx ≤ 560` dan `628 ≤ cy ≤ 688` → **Normal**
  - `cy < 658`: `cx < 503` → **Kombinasi**, selain itu → **Berminyak**
  - `cy ≥ 658`: `cx < 503` → **Kering**, selain itu → **Kombinasi**
  - Tidak ada titik merah → kosong + tandai.

### 4.4 Foto wajah
Potong area foto tiap halaman 4–14, perkecil sampai sisi terpanjang **720 px** (resampling kualitas tinggi, `createImageBitmap` dengan `resizeQuality: 'high'`), encode **WebP kualitas 0,7** (±20–30 KB per foto). Bila browser tidak menghasilkan `image/webp` (diam-diam PNG), tampilkan galat "gunakan Chrome atau Edge terbaru".

### 4.5 Kinerja (target ±1,5 detik per PDF)
- Panaskan PDF.js & Tesseract saat halaman dibuka.
- Render **hanya area yang dibaca** per halaman (offset dibulatkan ke piksel utuh agar hasil identik dengan render penuh).
- Salin piksel secara asinkron (`createImageBitmap`) dan baca halaman beberapa langkah kemudian, agar thread utama tidak menunggu GPU.
- 2 worker OCR bila `navigator.hardwareConcurrency ≥ 4`, selain itu 1. Set parameter worker hanya bila berubah.
- Lepas canvas halaman segera (`width = height = 0`); ±20 MB per halaman.
- Encode WebP di `OffscreenCanvas.convertToBlob` bila ada.

Semua ini sudah ada di `referensi/linevu-reader.js` — **pakai ulang logikanya**, cukup ganti bagian DOM/endpoint.

## 5. Kontrak data form (browser → server)

`POST` multipart/form-data (sertakan proteksi CSRF sesuai proyek):

| Field | Tipe / aturan |
|---|---|
| `no_hp` | wajib, nomor HP Indonesia valid, dinormalisasi (`+62`/`62` → `0`, hanya digit), maks. 25 |
| `nama_customer` | wajib, maks. 150 |
| `gender` | wajib, `Perempuan` / `Laki-laki` (dari laporan: `F…` → Perempuan, `M…` → Laki-laki) |
| `tanggal_lahir` | opsional, `YYYY-MM-DD`, masuk akal (tidak di masa depan) |
| `tipe_kulit` | opsional, tipe kulit profil customer: `Normal`, `Kering`, `Berminyak`, `Kombinasi`, `Sensitif` (diisi dari tipe mesin bila kosong) |
| `tipe_kulit_mesin` | opsional, `Normal` / `Kering` / `Berminyak` / `Kombinasi` |
| `tanggal_pemeriksaan` | wajib, `YYYY-MM-DD`, ≥ 2015-01-01, ≤ hari ini |
| `pdf_sha256` | opsional, `^[0-9a-f]{64}$` (kosong bila halaman bukan HTTPS) |
| `usia_kulit` | opsional, integer 1–120 |
| `kemerahan`, `jerawat` | opsional, integer 1–5 |
| `kelembapan_total`, `kelembapan_t`, `kelembapan_u` | opsional, integer 0–100 |
| `fitzpatrick` | opsional, integer 1–6 |
| `lingkar_hitam` | opsional, integer 1–4 |
| `metrik[<kunci>][rata_rata]` | wajib untuk 11 kunci, integer 0–999 |
| `metrik[<kunci>][status]` | wajib, anggota skala metrik itu (bagian 4.1) |
| `foto[<kunci>]` | wajib 11 file WebP (ditempel ke `<input type=file>` tersembunyi lewat `DataTransfer`) |
| `persetujuan` | wajib `1` |
| `store_id` / konteks lokasi | sesuaikan proyek (lihat bagian 11) |
| `produk[i][produk_id]`, `produk[i][tanggal_beli]` | opsional, maks. 20 baris; produk harus ada & aktif; tanggal wajib ≤ hari ini; produk sama digabung (tanggal terbaru) |

Nilai pilihan 1–5 / 1–6 / 1–4 dikirim sebagai **indeks + 1** dari lingkaran yang tercentang (Fitzpatrick sudah dibalik).

## 6. Server

### 6.1 Validasi
Validasi ulang **semua** field di bagian 5. Pesan galat per field agar bisa ditampilkan di samping isian.

### 6.2 Foto (semua atau tidak sama sekali)
Untuk tiap dari 11 foto:
1. Upload sukses & benar file unggahan (`is_uploaded_file` atau padanannya).
2. Ukuran ≤ **500 KB**.
3. Benar-benar WebP: cek tanda tangan gambar **dan** MIME dari isi file (jangan percaya ekstensi / header `Content-Type`).
4. Sisi ≤ **1000 px**.
5. **Encode ulang** (mis. GD `imagewebp` kualitas 75, Sharp, Pillow) → metadata & isi asing terbuang.
6. Simpan dengan nama **UUID acak** di folder **di luar web root**, mis. `storage/skin/<uuid>.webp`.

Bila satu foto gagal → hapus foto yang sudah tersimpan, kembalikan galat.

### 6.3 Simpan (satu transaksi)
1. Bila `pdf_sha256` sudah ada → tolak **409** "Laporan PDF ini sudah pernah disimpan." + tautan ke hasil lama.
2. Cari customer berdasarkan **No HP ternormalisasi**; buat baru bila belum ada, atau lengkapi profilnya. Ikuti aturan proyek soal data yang boleh ditimpa.
3. Insert `skin_analyses` (`persetujuan_pada = now`).
4. Insert 11 baris `skin_analysis_results` (dengan path foto).
5. Insert produk yang dipakai (bila ada).
6. Bila transaksi gagal → **hapus foto yang sudah tersimpan**, lalu kembalikan galat.

### 6.4 Endpoint (sesuaikan gaya routing proyek)

| Metode | Endpoint | Fungsi |
|---|---|---|
| GET | `/analisis-kulit` | Daftar: satu baris per customer (pemeriksaan terakhir + jumlah pemeriksaan), cari nama / No HP, paginasi |
| GET | `/analisis-kulit/tambah` | Halaman impor |
| POST | `/analisis-kulit` | Simpan |
| GET | `/analisis-kulit/cari-customer?hp=` | JSON: profil customer + tanggal-tanggal pemeriksaannya + tautan hasil sebelumnya (minimal 10 digit) |
| GET | `/analisis-kulit/{id}` | Detail + perbandingan (`?banding={id_lain}`) |
| DELETE/POST | `/analisis-kulit/{id}/hapus` | Hapus pemeriksaan + fotonya (hak khusus admin); customer tetap |
| GET | foto | Lihat 6.5 |

### 6.5 Menyajikan foto
Foto **tidak boleh** bisa dibuka tanpa izin. Pilih salah satu:
- **(Disarankan) URL bertanda tangan**: `HMAC-SHA256(kunci_rahasia, "skin|<uuid>|<exp>")` dipotong 32 hex, `exp` dibulatkan ke akhir hari +2 (URL stabil seharian → cache browser terpakai), tolak bila `exp` > 3 hari ke depan; bandingkan dengan `hash_equals` / constant-time. Kunci acak 32 byte disimpan di luar web root. Header: `Content-Type: image/webp`, `Cache-Control: private, max-age=…, immutable`, `ETag`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, `X-Robots-Tag: noindex`.
- Atau endpoint biasa yang memeriksa sesi & hak akses setiap kali.

## 7. Skema database (sesuaikan tipe/konvensi penamaan proyek)

```sql
CREATE TABLE skin_analyses (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  customer_id BIGINT UNSIGNED NOT NULL,          -- FK customers
  store_id BIGINT UNSIGNED NULL,                 -- konteks lokasi (opsional, sesuaikan)
  dibuat_oleh BIGINT UNSIGNED NOT NULL,          -- FK users
  tanggal_pemeriksaan DATE NOT NULL,
  usia_kulit TINYINT UNSIGNED NULL,
  tipe_kulit VARCHAR(20) NULL,                   -- tipe kulit menurut mesin
  kemerahan TINYINT UNSIGNED NULL,               -- 1–5
  jerawat TINYINT UNSIGNED NULL,                 -- 1–5
  kelembapan_total TINYINT UNSIGNED NULL,        -- %
  kelembapan_t TINYINT UNSIGNED NULL,
  kelembapan_u TINYINT UNSIGNED NULL,
  fitzpatrick TINYINT UNSIGNED NULL,             -- 1–6 (I terang … VI gelap)
  lingkar_hitam TINYINT UNSIGNED NULL,           -- 1–4 (hijau … merah)
  pdf_sha256 CHAR(64) NULL UNIQUE,               -- cegah impor ganda; PDF tidak disimpan
  persetujuan_pada DATETIME NOT NULL,            -- persetujuan customer (UU PDP)
  dibuat_pada DATETIME NOT NULL,
  KEY (customer_id, tanggal_pemeriksaan),
  KEY (tanggal_pemeriksaan),
  KEY (dibuat_oleh, dibuat_pada)
);

CREATE TABLE skin_analysis_results (
  analysis_id BIGINT UNSIGNED NOT NULL,          -- FK skin_analyses ON DELETE CASCADE
  metrik VARCHAR(30) NOT NULL,                   -- kunci bagian 4.1
  rata_rata SMALLINT UNSIGNED NULL,
  status VARCHAR(10) NULL,
  foto VARCHAR(100) NULL,                        -- path relatif, mis. skin/<uuid>.webp
  PRIMARY KEY (analysis_id, metrik)
);

-- opsional
CREATE TABLE skin_analysis_products (
  analysis_id BIGINT UNSIGNED NOT NULL,          -- FK ON DELETE CASCADE
  produk_id BIGINT UNSIGNED NOT NULL,            -- FK products
  tanggal_beli DATE NOT NULL,
  PRIMARY KEY (analysis_id, produk_id)
);
```

Nilai per zona wajah di laporan **sengaja tidak dibaca/disimpan**.
Saat menghapus pemeriksaan: hapus baris DB dalam transaksi, **lalu** hapus file fotonya setelah transaksi berhasil.

## 8. Tampilan

### 8.1 Halaman impor
- Input file `accept="application/pdf,.pdf"`, bilah progres + teks status ("Membaca halaman n dari 14…"), pesan galat yang jelas bila gagal.
- Form disembunyikan sampai PDF selesai dibaca. Setelah selesai: "Selesai dibaca dalam x detik (foto total y KB, PDF z KB)" lalu fokus ke No HP.
- Kolom ragu: warna peringatan (mis. oranye) + catatan "n kolom bertanda perlu dicocokkan dengan PDF sebelum disimpan". Tanda hilang saat kolom diubah.
- Nama dari OCR **selalu** ditandai untuk diperiksa.
- Kartu per metrik: foto, nilai rata-rata (input angka), status (pilihan), ukuran foto.
- Panel customer: "Customer lama: <nama> · n analisis sebelumnya · Lihat hasil sebelumnya" (buka di tab baru agar hasil baca PDF tidak hilang), atau "Customer baru".
- Peringatan pemeriksaan di tanggal yang sama.
- Centang persetujuan: "Customer menyetujui penyimpanan foto & hasil analisis kulitnya."
- Peringatan sebelum meninggalkan halaman bila ada isian yang belum disimpan.
- Ramah sentuh (target ≥ 44 px), nyaman di tablet & HP.

### 8.2 Halaman detail & perbandingan
- Selalu menampilkan **pemeriksaan terakhir** customer. Membuka pemeriksaan lama = mengarahkan ke yang terakhir dengan `?banding=<lama>`.
- Pilih pembanding dari daftar tanggal pemeriksaan lain (dropdown).
- Per metrik: status & angka **sebelum → sesudah**, foto berdampingan, label hasil:
  - status sama → **tetap**
  - skala `status` dan peringkat membaik (`Buruk → Normal → Baik`) → **membaik**, sebaliknya **memburuk**
  - skala `sebum` atau nilai tak dikenal yang berubah → **berubah** (netral)
- Ringkasan jumlah: x membaik, y memburuk, z tetap, w berubah.
- Urutan pemeriksaan ditentukan oleh `tanggal_pemeriksaan`, lalu `id`.
- Label Fitzpatrick `Tipe I … Tipe VI`; dark circle `Level 1 · hijau (paling ringan)` … `Level 4 · merah (paling berat)`.

## 9. Keamanan & privasi (wajib)
- Semua endpoint wajib login + cek hak akses di **server** (impor, lihat, lihat-semua, hapus). Bila proyek punya pembatasan wilayah/cabang, terapkan juga pada daftar, detail, foto, dan pencarian customer.
- Proteksi CSRF untuk POST/DELETE.
- Folder foto di luar web root; nama UUID; tidak bisa di-list.
- Jangan pernah menyimpan atau mengunggah PDF.
- **PDF contoh berisi data pribadi asli** — jangan di-commit ke repo; simpan di folder lokal yang di-ignore.
- `crypto.subtle` hanya tersedia di HTTPS / localhost → produksi wajib HTTPS (tanpa itu pencegahan impor ganda mati).

## 10. Tahapan pengerjaan & kriteria selesai

1. **Vendor & pembaca PDF**
   - Salin `vendor/` ke folder aset statis proyek (self-host, jangan CDN). Pastikan `.wasm.js` dan `.traineddata.gz` tersaji dengan benar.
   - Adaptasi `referensi/linevu-reader.js` ke struktur halaman proyek.
   - ✔ PDF contoh terbaca: semua angka & centang sama dengan yang tertulis di PDF, 11 foto tampil, waktu baca ≤ ±3 detik di laptop biasa.
2. **Database** — migrasi tabel bagian 7 (+ hak akses baru bila proyek memakai sistem permission).
   - ✔ Migrasi naik & turun bersih.
3. **Simpan** — validasi, foto, transaksi, cegah duplikat.
   - ✔ Uji: simpan sukses; PDF sama kedua kali → 409; foto bukan WebP / > 500 KB / > 1000 px → ditolak; angka di luar batas → galat per field; transaksi gagal → tidak ada foto yatim di disk.
4. **Customer** — pencarian No HP, prefill, peringatan tanggal sama.
5. **Daftar, detail, perbandingan, hapus, sajian foto**.
   - ✔ Uji: pengguna tanpa hak tidak bisa membuka detail/foto (403/404); URL foto bertanda tangan kedaluwarsa/salah → 404; hapus → baris & file hilang, customer tetap.
6. **Uji otomatis** sesuai alat uji proyek (unit untuk fungsi verdict/perbandingan & validasi; end-to-end untuk alur impor bila tersedia). Uji akurasi pembaca PDF memakai PDF contoh lokal (dilewati bila file tidak ada).

## 11. Pertanyaan untuk pengguna (tanyakan sebelum membangun)
1. Siapa yang boleh **mengimpor**, **melihat semua**, dan **menghapus**? Apakah ada pembatasan per cabang/toko/kota?
2. Sudah ada tabel **customer** (kunci No HP)? Field mana yang boleh ditimpa oleh data dari laporan?
3. Apakah setiap pemeriksaan perlu dicatat **lokasinya** (toko/cabang)?
4. Perlu bagian **produk yang dipakai customer**? Dari tabel produk yang mana?
5. Di mana file unggahan disimpan di server produksi (folder di luar web root, atau object storage)?
6. Apakah produksi sudah HTTPS?
7. Di mana PDF contoh Line-Vu untuk pengujian (lokal, tidak di-commit)?

## 12. Hal yang TIDAK boleh dilakukan
- Mengunggah/menyimpan PDF di server, atau menjalankan OCR di server.
- Memuat PDF.js/Tesseract dari CDN publik.
- Menyimpan hasil tanpa tinjauan petugas atau tanpa persetujuan customer.
- Menilai membaik/memburuk dari arah angka.
- Menyajikan foto langsung dari folder publik.
- Mengubah koordinat template tanpa mengujinya pada PDF contoh.
