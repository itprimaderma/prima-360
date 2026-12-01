// Weekly backup (PRD §8, R3, R7): database data incl. logins, and (monthly) the skin photos, each encrypted.
// Runs in GitHub Actions (.github/workflows/backup.yml); restore with scripts/ops/restore.ts (docs/backup-restore.md).
//
// Usage: tsx scripts/ops/backup.ts [--out backup-out] [--photos yes|no|auto]   (auto = first week of the month)
// Env:   BACKUP_DB_URL        postgres connection string (Supabase "Session pooler" URL incl. password)
//        BACKUP_PASSPHRASE    ≥ 16 chars; without it the backup cannot be opened — keep it in a password manager
//        PG_DUMP              optional command, default "pg_dump" (must match the server's major version, 17)
//        SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   for the photos
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { encrypt, pack } from './backup-lib.ts';

const arg = (name: string, def: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const out = arg('out', 'backup-out');
const photosMode = arg('photos', 'auto');
const { BACKUP_DB_URL, BACKUP_PASSPHRASE, PG_DUMP = 'pg_dump', SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!BACKUP_DB_URL || !BACKUP_PASSPHRASE) throw new Error('BACKUP_DB_URL dan BACKUP_PASSPHRASE wajib diisi');
const stamp = new Date().toISOString().slice(0, 10);
mkdirSync(out, { recursive: true });

function pgDump(args: string[]): Buffer {
  const [cmd, ...pre] = PG_DUMP.split(' ');
  const r = spawnSync(cmd, [...pre, '--data-only', '--no-owner', '--no-privileges', ...args, BACKUP_DB_URL!], { maxBuffer: 2 ** 31 - 1 });
  if (r.status !== 0) throw new Error(`pg_dump gagal: ${r.stderr?.toString().trim() || r.error?.message}`);
  return r.stdout;
}

// logins first (profiles reference auth.users), then all app data; storage.objects is rebuilt by uploading the photos
const sql = Buffer.concat([
  Buffer.from(`-- Prima 360 backup ${new Date().toISOString()} (data only; schema = supabase/migrations)\n`),
  pgDump(['--table=auth.users', '--table=auth.identities']),
  pgDump(['--schema=public']),
]);
const dbFile = join(out, `prima360-db-${stamp}.sql.enc`);
writeFileSync(dbFile, encrypt(sql, BACKUP_PASSPHRASE));
console.log(`database: ${dbFile} (${(sql.length / 1024 / 1024).toFixed(1)} MB sql)`);

const wantPhotos = photosMode === 'yes' || (photosMode === 'auto' && new Date().getUTCDate() <= 7);
if (wantPhotos) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY wajib untuk backup foto');
  const bucket = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } }).storage.from('skin-photos');
  const list = async (prefix: string) => {
    const names: { name: string; id: string | null }[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await bucket.list(prefix, { limit: 1000, offset });
      if (error) throw new Error(`list ${prefix}: ${error.message}`);
      names.push(...data);
      if (data.length < 1000) return names;
    }
  };
  const files: { path: string; data: Buffer }[] = [];
  for (const folder of await list('')) {
    if (folder.id) continue; // folders have no id
    for (const f of await list(folder.name)) {
      const path = `${folder.name}/${f.name}`;
      const { data, error } = await bucket.download(path);
      if (error) throw new Error(`download ${path}: ${error.message}`);
      files.push({ path, data: Buffer.from(await data.arrayBuffer()) });
    }
  }
  const photoFile = join(out, `prima360-photos-${stamp}.bin.enc`);
  writeFileSync(photoFile, encrypt(pack(files), BACKUP_PASSPHRASE));
  console.log(`photos: ${photoFile} (${files.length} files, ${(files.reduce((t, f) => t + f.data.length, 0) / 1024 / 1024).toFixed(1)} MB)`);
}
