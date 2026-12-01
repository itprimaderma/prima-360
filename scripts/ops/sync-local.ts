// Runs the real Jubelio sync (read-only on Jubelio) from this machine, without Netlify.
// Usage: npm run sync:local               → LOCAL Supabase stack (needs `npm run db:start`)
//        npm run sync:local -- --cloud    → the cloud project in .env (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY);
//                                           used for the one-off backfill so it costs no Netlify credits
// Needs JUBELIO_EMAIL / JUBELIO_PASSWORD in .env.
import { loadStagingEnv } from './staging-env.ts';
import { execSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { Jubelio } from '../../netlify/lib/jubelio.ts';
import { syncStep } from '../../netlify/lib/sync.ts';
import { startRun } from '../../netlify/lib/server.ts';

const staging = process.argv.includes('--staging'); // F23: .env.staging over .env, checked first
if (staging) loadStagingEnv();
else process.loadEnvFile('.env');
const cloud = staging || process.argv.includes('--cloud');
let url: string, key: string;
if (cloud) {
  url = process.env.SUPABASE_URL ?? '';
  key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!url.startsWith('https://') || !key) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (cloud) belum ada di .env');
} else {
  const status = execSync('npx supabase status -o env', { encoding: 'utf8' });
  const env = Object.fromEntries(status.split(/\r?\n/).map((l) => l.match(/^(\w+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m![1], m![2]]));
  if (!env.API_URL?.includes('127.0.0.1')) throw new Error('Supabase lokal tidak berjalan');
  url = env.API_URL; key = env.SERVICE_ROLE_KEY;
}
console.log(`target: ${staging ? 'STAGING' : cloud ? 'CLOUD' : 'lokal'} ${new URL(url).host}`);
process.env.SUPABASE_SERVICE_ROLE_KEY = key;
const db = createClient(url, key, { auth: { persistSession: false } });

const run = await startRun(db, 'manual', null);
if ('conflict' in run) throw new Error('Ada sync yang sedang berjalan');
const t0 = Date.now();
const timer = setInterval(async () => {
  const { data } = await db.from('sync_runs').select('stats').eq('id', run.id).single();
  const s = data?.stats ?? {};
  console.log(`${Math.round((Date.now() - t0) / 1000)}s phase=${s.phase} contacts p${s.contacts?.page}/${s.contacts?.pages} orders ${s.orders?.mode} p${s.orders?.page}/${s.orders?.pages} new=${s.orders?.new} failed=${s.orders?.failed}`);
}, 15_000);

let result: 'done' | 'continue' = 'continue';
for (let step = 0; result === 'continue'; step++) {
  result = await syncStep(run.id, { db, api: Jubelio.fromEnv(), deadline: Date.now() + 12 * 60_000, backfillFrom: process.env.BACKFILL_FROM || undefined });
  if (result === 'continue') console.log(`-- step ${step + 1} hit the 12-minute budget, continuing (as the background function would)`);
}
clearInterval(timer);
const { data } = await db.from('sync_runs').select('status, error_text, stats').eq('id', run.id).single();
console.log(JSON.stringify({ seconds: Math.round((Date.now() - t0) / 1000), status: data?.status, error: data?.error_text,
  products: data?.stats.products, contacts: data?.stats.contacts, orders: data?.stats.orders, errors: data?.stats.errors }, null, 1));
