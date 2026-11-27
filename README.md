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
| `npm test` | Semua test: unit, golden PDF (jika `fixtures-private/` ada), RLS (jika Supabase lokal berjalan) |
| `npm run typecheck` | Pemeriksaan TypeScript |
| `npm run db:reset` | Buat ulang DB lokal dari `supabase/migrations` (data lokal hilang) |
| `npm run eval:golden` | Akurasi parser PDF terhadap `fixtures/golden.json` |
| `npm run probe:jubelio` | Cek baca-saja API Jubelio (butuh `JUBELIO_*` di `.env`) |

## Struktur

```
src/features/   auth, admin (halaman per fitur)
src/lib/        supabase, username, phone (§7.2), photo (kompresi otomatis)
src/pdf/        parser LineVu: template.ts (koordinat), extract, digits, validate
netlify/functions/  admin-users (FR-A2); sync menyusul di M2
supabase/migrations/ skema + RLS + grant (wajib eksplisit, lihat PRD §13)
supabase/tests/      uji RLS per role
```

## Menyiapkan cloud (sekali)

1. **Supabase:** buat proyek, lalu `npx supabase link --project-ref <ref>` dan `npx supabase db push`.
   Di dashboard → Authentication: **matikan "Allow new users to sign up"**, panjang password minimal **10**, konfirmasi email **mati**.
   (Pengaturan di `supabase/config.jsonc` hanya berlaku untuk stack lokal.)
2. **Admin pertama:** isi `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` proyek cloud di `.env`, lalu `npm run admin:create -- <username> "Nama"`.
3. **Netlify:** hubungkan repo dengan **production branch = `production`** (bukan `main`) dan branch deploys = None.
   Env var: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (scope Builds), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (scope Functions, secret);
   di M2 menyusul `JUBELIO_EMAIL`, `JUBELIO_PASSWORD`, `BACKFILL_FROM`.

## Rilis ke production

Push ke `main` tidak men-deploy apa pun. Untuk rilis (≤ 2×/minggu; kuota gratis 300 kredit/bulan, 15 kredit per deploy production):

```bash
git push origin main:production
```

Uji dulu dengan `npm run dev:cloud` (http://localhost:5174, terhubung ke Supabase cloud) atau lewat Deploy Preview dari pull request (gratis).
