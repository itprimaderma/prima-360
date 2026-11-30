// Build locally and deploy to Netlify PRODUCTION with the office-account token from .env.
// Needed because the Free plan blocks Git-triggered builds of a private repo pushed by non-members.
// Costs ~15 Netlify credits per run (PRD §13 rule 8: release at most 2x/week).
// Usage: npm run deploy:prod
import { spawnSync } from 'node:child_process';

process.loadEnvFile('.env');
const { NETLIFY_AUTH_TOKEN, NETLIFY_SITE_ID } = process.env;
if (!NETLIFY_AUTH_TOKEN || !NETLIFY_SITE_ID) {
  console.error('NETLIFY_AUTH_TOKEN dan NETLIFY_SITE_ID belum ada di .env');
  process.exit(1);
}

// Pass only what the CLI needs; Vite reads the VITE_* values from .env itself.
const env: NodeJS.ProcessEnv = { ...process.env };
for (const k of Object.keys(env)) if (/^(SUPABASE_|JUBELIO_|BACKFILL_)/.test(k)) delete env[k];

const r = spawnSync('npx', ['-y', 'netlify-cli', 'deploy', '--prod', '--build', ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: true,
  env,
});
process.exit(r.status ?? 1);
