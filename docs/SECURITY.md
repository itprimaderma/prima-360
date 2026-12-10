# Keamanan

## Lapisan perlindungan

| Lapisan | Yang dilakukan |
|---|---|
| Database (sumber kebenaran) | RLS di **semua** tabel; peran dicek di database (`is_staff`, `is_supervisor`, `is_admin`, `is_super_admin`); fungsi `SECURITY DEFINER` selalu dengan `search_path` kosong |
| Tanpa login (`anon`) | Hanya boleh memanggil `submit_customer_form` (formulir QR: token, honeypot, batas 3/HP/hari & 300/hari). Tidak ada hak tabel sama sekali |
| Penjaga otomatis | `security_report()` + `supabase/tests/security.test.ts` (gagal bila migrasi baru membuka sesuatu) + cek kesehatan harian di GitHub |
| Aplikasi | Menu, halaman, tombol mengikuti `src/domain/permissions.ts`; keluar otomatis setelah 60 menit tidak aktif (tablet dipakai bergantian); kembali ke tautan setelah login hanya ke alamat di dalam aplikasi |
| HTTP (netlify.toml) | CSP ketat (tanpa skrip/objek luar, `frame-ancestors 'none'`), HSTS, COOP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy |
| Netlify Functions | `admin-users`: super admin; `sync-run`: admin ke atas; `linevu-save`: BA ke atas — memvalidasi ulang semua isian, memeriksa tiap foto (≤ 500 KB, tanda tangan & isi benar-benar WebP, ≤ 1000 px) lalu meng-encode ulang dengan sharp dan menyimpannya dengan nama acak; fungsi latar sync: HMAC per run (perbandingan waktu-konstan); fungsi terjadwal tidak bisa dipanggil lewat URL |
| Data pribadi | Developer melihat nomor HP tersamar; log error browser menyamarkan nomor; ekspor tercatat di Audit Log; PDF LineVu tidak pernah dikirim ke server (dibaca di browser); foto kulit di bucket privat — hanya server yang bisa menaruh foto, pengguna melihatnya lewat signed URL; persetujuan customer wajib dan dicatat waktunya (`consent_at`); tabel kulit hanya bisa diubah lewat fungsi database; hapus pemeriksaan hanya admin (`delete_skin_analysis` menghapus baris dalam satu transaksi, lalu fotonya dihapus; customer tetap) |
| Rahasia | Hanya di `.env` / Netlify env / GitHub secrets; backup terenkripsi AES-256-GCM; riwayat Git sudah dipindai bersih (Des 2026) |
| Dependensi | `npm audit`: 0 kerentanan (Des 2026); versi baru dipilih yang sudah beredar ≥ 2 minggu |

## Daftar periksa saat rilis ke production

1. Terapkan semua migrasi (`npm run sb:cloud -- db push --remote`), lalu jalankan workflow **Cek kesehatan**: baris
   "Keamanan database: bersih" harus muncul.
2. Supabase Dashboard → Authentication:
   - **Sign-ups dimatikan** ("Allow new users to sign up" = off) — akun hanya dibuat super admin.
   - Panjang password minimal **10** (sama dengan aplikasi).
   - Anonymous sign-ins mati.
3. Storage: bucket `skin-photos` tetap **private**.
4. Netlify: env `SUPABASE_SERVICE_ROLE_KEY` hanya di environment server (tidak berawalan `VITE_`).
5. Setelah deploy, cek header di https://securityheaders.com (target: A).
