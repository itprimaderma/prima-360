// Run the Supabase CLI against the cloud project with the office-account token from .env,
// without touching the CLI's own login (which may belong to a personal account).
// Usage: npm run sb:cloud -- <supabase args...>     e.g. npm run sb:cloud -- db push --dry-run
import { spawnSync } from 'node:child_process';

process.loadEnvFile('.env');
const { SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD } = process.env;
if (!SUPABASE_ACCESS_TOKEN) { console.error('SUPABASE_ACCESS_TOKEN belum ada di .env'); process.exit(1); }

const r = spawnSync('npx', ['supabase', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD },
});
process.exit(r.status ?? 1);
