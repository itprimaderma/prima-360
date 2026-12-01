# Backup & Restore Prima 360

Paket gratis Supabase **tidak punya backup otomatis**. Backup dijalankan GitHub Actions setiap **Minggu 03.00 WIB**
(`.github/workflows/backup.yml`):

| Isi | Kapan | Disimpan | Retensi |
|---|---|---|---|
| Database: semua data aplikasi + akun login (`prima360-db-…sql.enc`) | setiap minggu | Artifact di repo `itprimaderma/prima-360` (tab **Actions**) | 90 hari |
| Foto kulit (`prima360-photos-…bin.enc`) | minggu pertama tiap bulan | idem | 62 hari |

Semua file **terenkripsi AES-256** dengan `BACKUP_PASSPHRASE`. **Tanpa passphrase itu backup tidak bisa dibuka** —
simpan di password manager kantor, jangan di repo atau chat.

Struktur database (tabel, fungsi, RLS) tidak ikut backup karena selalu bisa dibuat ulang dari `supabase/migrations`.

## Menyiapkan (sekali)

1. Buat passphrase acak ≥ 16 karakter (mis. dari password manager) dan simpan di password manager.
2. Supabase dashboard → proyek → **Connect** → **Session pooler** → salin connection string (port 5432, user
   `postgres.<ref>`), ganti `[YOUR-PASSWORD]` dengan password database.
   (Koneksi "Direct" tidak bisa dipakai GitHub Actions karena hanya IPv6.)
3. GitHub repo `itprimaderma/prima-360` → **Settings → Secrets and variables → Actions → New repository secret**:

   | Secret | Isi |
   |---|---|
   | `BACKUP_DB_URL` | connection string dari langkah 2 |
   | `BACKUP_PASSPHRASE` | passphrase dari langkah 1 |
   | `SUPABASE_URL` | sama dengan di `.env` |
   | `SUPABASE_SERVICE_ROLE_KEY` | sama dengan di `.env` |

4. Tab **Actions → Backup mingguan → Run workflow** (pilih foto = `yes`) untuk mencoba. Hasilnya muncul sebagai
   artifact di halaman run tersebut.

## Restore (bila data hilang/rusak)

> Restore **mengganti seluruh data aplikasi dan akun login** di database tujuan.

1. Unduh artifact terbaru dari tab **Actions** (file `.zip`, di dalamnya file `.enc`), ekstrak.
2. Siapkan database tujuan:
   - proyek yang sama: lanjut ke langkah 3;
   - proyek **baru**: buat proyek Supabase, isi `.env` dengan ref/kunci baru, jalankan
     `npm run sb:cloud -- db push --remote`, buat bucket otomatis ikut dari migrasi.
3. Dari folder proyek, dengan PostgreSQL 17 client (`psql`) terpasang:

   ```bash
   BACKUP_PASSPHRASE='…' SUPABASE_URL='…' SUPABASE_SERVICE_ROLE_KEY='…' \
   npx tsx scripts/ops/restore.ts prima360-db-2026-12-06.sql.enc prima360-photos-2026-12-06.bin.enc \
     --db-url 'postgresql://postgres.<ref>:<password>@aws-…pooler.supabase.com:5432/postgres' --yes
   ```

   Tanpa `psql` di komputer, pakai container: tambahkan `PSQL='docker run -i --rm postgres:17 psql'`.
4. Login ke aplikasi dan periksa beberapa pelanggan, foto, dan follow up. Jalankan **Sync Sekarang** agar data
   Jubelio sejak tanggal backup ikut masuk.

## Uji restore

`npm run backup:drill` menjalankan latihan lengkap di Supabase **lokal**: hitung baris → backup → hapus database
(`supabase db reset`) → restore → bandingkan semua tabel, login akun lama, dan isi foto byte demi byte.
Terakhir lulus 30 Nov 2026: 19 tabel identik (9.163 pelanggan, 21.477 order, 41.292 item), login berhasil, foto identik.
Ulangi latihan ini setiap ada migrasi baru yang menambah tabel.
