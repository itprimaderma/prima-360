// Run the Supabase CLI against the cloud project with the office-account token from .env,
// without touching the CLI's own login (which may belong to a personal account).
// Usage: npm run sb:cloud -- <supabase args...>     e.g. npm run sb:cloud -- db push --dry-run --remote
//        npm run sb:staging -- db push --remote     → the staging project from .env.staging (F23, docs/staging.md):
//        a bare --remote is pointed at STAGING_PROJECT_REF and the staging DB password is used.
import { spawnSync } from 'node:child_process';
import { loadStagingEnv } from './staging-env.ts';

const staging = process.argv.includes('--staging');
if (staging) loadStagingEnv();
else process.loadEnvFile('.env');
const { SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD, STAGING_DB_PASSWORD, STAGING_PROJECT_REF } = process.env;
if (!SUPABASE_ACCESS_TOKEN) { console.error('SUPABASE_ACCESS_TOKEN belum ada di .env'); process.exit(1); }
if (staging && !STAGING_DB_PASSWORD) { console.error('STAGING_DB_PASSWORD belum ada di .env.staging'); process.exit(1); }

let args = process.argv.slice(2).filter((a) => a !== '--staging');
if (staging) {
  if (args.some((a) => a.startsWith('--remote=') && a !== `--remote=${STAGING_PROJECT_REF}`)) {
    console.error('Mode staging: pakai --remote saja (otomatis ke project staging).'); process.exit(1);
  }
  args = args.map((a) => (a === '--remote' ? `--remote=${STAGING_PROJECT_REF}` : a));
  console.log(`target: STAGING ${STAGING_PROJECT_REF}`);
}

const r = spawnSync('npx', ['supabase', ...args], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD: staging ? STAGING_DB_PASSWORD : SUPABASE_DB_PASSWORD },
});
process.exit(r.status ?? 1);
