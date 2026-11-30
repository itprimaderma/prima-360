# Alur data Jubelio POS → Prima 360

Jubelio POS adalah **sumber utama** data pelanggan toko. Prima 360 hanya **membaca** Jubelio (tidak pernah mengubahnya),
jadi data yang rapi di kasir = data yang rapi di aplikasi.

## Yang dibaca dari setiap transaksi toko

| Data di Jubelio POS | Dipakai di Prima 360 untuk |
|---|---|
| Pelanggan (kontak) | riwayat belanja, status **member** (otomatis setelah belanja pertama di toko) |
| **Penjual** | kinerja BA, "Pelanggan saya" untuk BA |
| Kasir, metode bayar, promo/hadiah | detail transaksi |
| Tanggal lahir, jenis kelamin di kontak | ucapan/promo ulang tahun, rekomendasi, usia pada analisis kulit |

## Checklist kasir (setiap transaksi)

1. **Pilih pelanggan** — cari dengan nomor HP. Pelanggan baru: buat kontak dengan **nama, nomor HP (08…), tanggal lahir,
   jenis kelamin**.
2. **Pilih Penjual** = BA yang melayani.
3. Simpan transaksi seperti biasa.

Pelanggan lama yang datanya belum lengkap: lengkapi tanggal lahir & jenis kelamin di kontaknya saat mereka datang lagi.

## Kapan data muncul di aplikasi

- **Setiap jam 09.00–18.00 WIB**: transaksi baru dan pelanggan baru dari kasir.
- **Setiap hari 02.00 WIB**: sinkronisasi lengkap (produk, semua kontak, detail kontak pelanggan toko).
- Perlu sekarang juga: tombol **Sync Sekarang** di halaman Sinkronisasi.

## Memantau

Halaman **Kualitas Data** (admin) menampilkan yang perlu dirapikan: pelanggan toko tanpa tanggal lahir / jenis kelamin /
nomor HP valid, satu nomor dipakai beberapa kontak, transaksi tanpa penjual atau tanpa pelanggan, dan penjual yang belum
ditautkan ke akun BA (tautkan di halaman **Pengguna**).
