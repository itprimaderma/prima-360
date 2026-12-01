// Restore a backup made by scripts/ops/backup.ts — REPLACES all app data and logins in the target database.
// Target = a Supabase project whose schema is already up to date (`npm run sb:cloud -- db push --remote`).
// See docs/backup-restore.md.
//
// Usage: tsx scripts/ops/restore.ts <prima360-db-….sql.enc> [prima360-photos-….bin.enc] --db-url <url> --yes
// Env:   BACKUP_PASSPHRASE; PSQL optional (default "psql"); SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY for photos
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { decrypt, unpack } from './backup-lib.ts';

const argv = process.argv.slice(2);
const dbUrl = argv[argv.indexOf('--db-url') + 1];
const files = argv.filter((a, i) => a.endsWith('.enc') && argv[i - 1] !== '--db-url');
const { BACKUP_PASSPHRASE, PSQL = 'psql', SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!argv.includes('--db-url') || !dbUrl || !files.length || !BACKUP_PASSPHRASE) {
  console.error('Usage: tsx scripts/ops/restore.ts <db.sql.enc> [photos.bin.enc] --db-url <url> --yes   (env BACKUP_PASSPHRASE)');
  process.exit(1);
}
if (!argv.includes('--yes')) {
  console.error('Restore MENGGANTI semua data aplikasi dan akun login di database tujuan. Tambahkan --yes jika yakin.');
  process.exit(1);
}

for (const file of files) {
  const payload = decrypt(readFileSync(file), BACKUP_PASSPHRASE);

  if (file.includes('-db-')) {
    // one transaction: empty every app table + logins, load the dump with triggers/FKs paused, commit
    const script = Buffer.concat([Buffer.from(`\\set ON_ERROR_STOP on
BEGIN;
SET session_replication_role = replica;
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT format('%I.%I', schemaname, tablename) FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE 'TRUNCATE ' || t || ' CASCADE';
  END LOOP;
END $$;
TRUNCATE auth.identities, auth.users CASCADE;
`), payload, Buffer.from('\nCOMMIT;\n')]);
    const [cmd, ...pre] = PSQL.split(' ');
    const r = spawnSync(cmd, [...pre, '-X', '-q', '-d', dbUrl], { input: script, maxBuffer: 2 ** 30 });
    if (r.status !== 0) throw new Error(`psql gagal: ${r.stderr?.toString().trim() || r.error?.message}`);
    console.log(`database dipulihkan dari ${file}`);
  } else {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY wajib untuk memulihkan foto');
    const bucket = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }).storage.from('skin-photos');
    const photos = unpack(payload);
    for (const p of photos) {
      const { error } = await bucket.upload(p.path, p.data, { contentType: 'image/webp', upsert: true });
      if (error) throw new Error(`upload ${p.path}: ${error.message}`);
    }
    console.log(`${photos.length} foto dipulihkan dari ${file}`);
  }
}
