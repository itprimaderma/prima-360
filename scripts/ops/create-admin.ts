// Bootstrap the first admin account (the app itself only lets admins create accounts).
// Usage: npm run admin:create -- <username> ["Full Name"] [--env .env.development.local]
// Password: ADMIN_PASSWORD env var, or a random one printed once.
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { usernameToEmail, validateUsername, validatePassword, normalizeUsername } from '../../src/domain/username.ts';

const args = process.argv.slice(2);
const envIdx = args.indexOf('--env');
const envFile = envIdx >= 0 ? args.splice(envIdx, 2)[1] : '.env';
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [rawUser, fullName = ''] = args;
const username = normalizeUsername(rawUser ?? '');
const err = validateUsername(username);
if (err) { console.error(err); process.exit(1); }
const password = process.env.ADMIN_PASSWORD ?? randomBytes(12).toString('base64url');
const pwErr = validatePassword(password);
if (pwErr) { console.error(pwErr); process.exit(1); }

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error(`SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY tidak ada di ${envFile}`); process.exit(1); }
const sb = createClient(url, key, { auth: { persistSession: false } });

const { data, error } = await sb.auth.admin.createUser({ email: usernameToEmail(username), password, email_confirm: true });
if (error) { console.error('Gagal membuat user:', error.message, (error as any).cause ?? '', url); process.exit(1); }
const { error: pErr } = await sb.from('profiles').insert({ id: data.user.id, username, full_name: fullName, role: 'super_admin' }); // the first account manages the others (roles, Dec 2026)
if (pErr) { await sb.auth.admin.deleteUser(data.user.id); console.error('Gagal membuat profil:', pErr.message); process.exit(1); }
await sb.from('audit_logs').insert({ action: 'user_create', entity: 'profiles', entity_id: data.user.id, meta: { username, role: 'super_admin', via: 'create-admin script' } });

console.log(`Admin dibuat: ${username}`);
if (!process.env.ADMIN_PASSWORD) console.log(`Password (simpan sekarang, tidak ditampilkan lagi): ${password}`);
