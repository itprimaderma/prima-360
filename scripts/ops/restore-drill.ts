// Restore drill on the LOCAL stack (PRD §8: "prosedur restore yang pernah diuji"):
// count rows → backup (db + photos) → wipe the database (supabase db reset) → restore → compare counts and photo bytes.
// Usage: npm run backup:drill        (local stack only; never touches the cloud)
import { execSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../../src/domain/username.ts';

const status = execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const s = Object.fromEntries(status.split(/\r?\n/).map((l) => l.match(/^(\w+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!s.API_URL?.includes('127.0.0.1')) throw new Error('Supabase lokal tidak berjalan');
const CONTAINER = 'supabase_db_prima-360';
const INNER_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/postgres'; // as seen from inside the db container
const env = {
  ...process.env,
  BACKUP_DB_URL: INNER_URL, BACKUP_PASSPHRASE: randomBytes(24).toString('base64url'),
  PG_DUMP: `docker exec -i ${CONTAINER} pg_dump`, PSQL: `docker exec -i ${CONTAINER} psql`,
  SUPABASE_URL: s.API_URL, SUPABASE_SERVICE_ROLE_KEY: s.SERVICE_ROLE_KEY,
};
const sh = (cmd: string) => execSync(cmd, { env, stdio: 'inherit' });

function counts(): Record<string, number> {
  const q = `select string_agg(t || '=' || n, ',' order by t) from (
    select tablename as t, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', tablename), false, true, '')))[1]::text::int as n
    from pg_tables where schemaname = 'public'
    union all select 'auth.users', (select count(*)::int from auth.users)
    union all select 'storage.skin-photos', (select count(*)::int from storage.objects where bucket_id = 'skin-photos')) x`;
  const out = execSync(`docker exec -i ${CONTAINER} psql -U postgres -tA`, { input: q, encoding: 'utf8' }).trim();
  return Object.fromEntries(out.split(',').map((kv) => { const [k, v] = kv.split('='); return [k, Number(v)]; }));
}

const svc = createClient(s.API_URL, s.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const bucket = svc.storage.from('skin-photos');
const drill = `drill-${Date.now().toString(36)}`;
const photos = ['pores', 'sebum', 'radiance'].map((m) => ({ path: `${drill}/${m}.webp`, data: randomBytes(2048) }));
for (const p of photos) {
  const { error } = await bucket.upload(p.path, p.data, { contentType: 'image/webp' });
  if (error) throw error;
}

// a login that must still work after the restore
const username = `${drill}_ba`, password = randomBytes(12).toString('base64url');
const { data: u, error: uErr } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password, email_confirm: true });
if (uErr) throw uErr;
await svc.from('profiles').insert({ id: u.user.id, username, role: 'ba', full_name: 'Drill' });

const before = counts();
console.log('sebelum:', JSON.stringify(before));
const dir = mkdtempSync(join(tmpdir(), 'prima360-drill-'));
sh(`npx tsx scripts/ops/backup.ts --out "${dir}" --photos yes`);
const files = readdirSync(dir).map((f) => join(dir, f)).sort(); // db first, then photos

console.log('menghapus database lokal (supabase db reset)…');
execSync('npx supabase db reset', { stdio: 'ignore' });
const wiped = counts();
console.log('setelah reset: auth.users =', wiped['auth.users'], ', customers =', wiped.customers);

sh(`npx tsx scripts/ops/restore.ts ${files.map((f) => `"${f}"`).join(' ')} --db-url ${INNER_URL} --yes`);
const after = counts();

const diff = Object.keys({ ...before, ...after }).filter((k) => before[k] !== after[k]).map((k) => `${k}: ${before[k]} → ${after[k]}`);
const photoBad: string[] = [];
for (const p of photos) {
  let got: Buffer | null = null, err = '';
  for (let i = 0; i < 5 && !got; i++) { // storage restarts with `db reset`; give it a moment
    const { data, error } = await bucket.download(p.path);
    if (data) got = Buffer.from(await data.arrayBuffer()); else { err = error?.message ?? '?'; await new Promise((r) => setTimeout(r, 2000)); }
  }
  if (!got) photoBad.push(`${p.path}: ${err}`);
  else if (!got.equals(p.data)) photoBad.push(`${p.path}: isi berbeda (${got.length} vs ${p.data.length} byte)`);
}
await bucket.remove(photos.map((p) => p.path));

const login = await createClient(s.API_URL, s.ANON_KEY, { auth: { persistSession: false } })
  .auth.signInWithPassword({ email: usernameToEmail(username), password });
const loginOk = !login.error && login.data.user?.id === u.user.id;
await svc.auth.admin.deleteUser(u.user.id);
rmSync(dir, { recursive: true, force: true });

if (diff.length || photoBad.length || !loginOk) {
  console.error('RESTORE DRILL GAGAL', { diff, photoBad, loginOk, loginError: login.error?.message });
  process.exit(1);
}
console.log(`RESTORE DRILL LULUS: ${Object.keys(after).length} tabel identik (${after.customers} pelanggan, ${after.orders} order, ${after['auth.users']} akun), login akun lama berhasil, foto byte-identik.`);
