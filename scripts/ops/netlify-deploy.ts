// Build locally and deploy to Netlify PRODUCTION with the office-account token from .env.
// Needed because the Free plan blocks Git-triggered builds of a private repo pushed by non-members.
// Costs ~15 Netlify credits per run (PRD §13 rule 8: release at most 2x/week).
// Usage: npm run deploy:prod
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

process.loadEnvFile('.env');
const { NETLIFY_AUTH_TOKEN, NETLIFY_SITE_ID } = process.env;
if (!NETLIFY_AUTH_TOKEN || !NETLIFY_SITE_ID) {
  console.error('NETLIFY_AUTH_TOKEN dan NETLIFY_SITE_ID belum ada di .env');
  process.exit(1);
}

// linevu-save ships sharp as an external module copied from this machine's node_modules. Built on Windows, that copy
// only has the win32 binary and the function crashes on Netlify's Linux (502, Dec 2026). Add the Linux x64 binaries
// next to it, at the exact versions sharp pins (--no-save: package.json and the lockfile stay unchanged).
const sharpPkg = JSON.parse(readFileSync('node_modules/sharp/package.json', 'utf8')) as { optionalDependencies: Record<string, string> };
const linux = ['@img/sharp-linux-x64', '@img/sharp-libvips-linux-x64'].map((n) => `${n}@${sharpPkg.optionalDependencies[n]}`);
if (!linux.every((spec) => existsSync(`node_modules/${spec.slice(0, spec.lastIndexOf('@'))}/package.json`))) {
  console.log(`sharp untuk Linux (Netlify): ${linux.join(' ')}`);
  const i = spawnSync('npm', ['install', '--no-save', '--force', '--no-audit', '--no-fund', ...linux], { stdio: 'inherit', shell: true });
  if (i.status !== 0) { console.error('Gagal memasang sharp untuk Linux; deploy dibatalkan.'); process.exit(1); }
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
