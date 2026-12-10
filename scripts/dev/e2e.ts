// Browser E2E (PRD §8): builds the production bundle against the LOCAL Supabase stack, serves it with the exact
// netlify.toml security headers (CSP!) via `vite preview`, and drives the system Chrome with Playwright.
// Usage: npm run test:e2e        (needs `npm run db:start`; the LineVu test also needs fixtures-private/1.pdf, 2.pdf)
import { execSync } from 'node:child_process';

const status = execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const s = Object.fromEntries(status.split(/\r?\n/).map((l) => l.match(/^(\w+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!s.API_URL) throw new Error('Supabase lokal tidak berjalan (npm run db:start)');

const env = {
  ...process.env,
  // the app talks to its own origin (allowed by CSP 'self'); vite preview proxies to the local stack
  VITE_SUPABASE_URL: 'http://localhost:4173',
  VITE_SUPABASE_ANON_KEY: s.ANON_KEY,
  SUPABASE_PROXY_TARGET: s.API_URL,
  // server functions served by `vite preview` (e.g. linevu-save) must use the local stack, never .env's project
  SUPABASE_URL: s.API_URL,
  SUPABASE_SERVICE_ROLE_KEY: s.SERVICE_ROLE_KEY,
  E2E_SUPABASE_URL: s.API_URL,
  E2E_SERVICE_KEY: s.SERVICE_ROLE_KEY,
};
const run = (cmd: string) => execSync(cmd, { stdio: 'inherit', env });
run('npx tsx scripts/dev/copy-ocr-assets.ts');
run('npx vite build --logLevel warn');
run(`npx playwright test ${process.argv.slice(2).join(' ')}`);
