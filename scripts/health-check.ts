// F20: daily health check (GitHub Actions, .github/workflows/health.yml). Exits 1 when something needs an admin,
// so GitHub emails the repository owner. Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (never printed).
import { appendFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { evaluateHealth, type RunRow } from './health-lib.ts';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GITHUB_STEP_SUMMARY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib diisi');
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const runs = await sb.from('sync_runs').select('trigger, status, started_at, finished_at, heartbeat_at, error_text').order('started_at', { ascending: false }).limit(30);
if (runs.error) throw new Error(`sync_runs: ${runs.error.message}`);
const errs = await sb.from('client_errors').select('id', { count: 'exact', head: true }).gte('at', new Date(Date.now() - 24 * 3600_000).toISOString());
// before the Sprint 3 migration is released the table does not exist yet: check the sync only
const noTable = errs.error && /client_errors|PGRST205|42P01/.test(`${errs.error.code} ${errs.error.message}`);
if (errs.error && !noTable) throw new Error(`client_errors: ${errs.error.message}`);

const h = evaluateHealth(runs.data as RunRow[], errs.count ?? 0);
if (noTable) h.notes = h.notes.filter((n) => !n.includes('error aplikasi')).concat('Log error aplikasi belum aktif (migrasi Sprint 3 belum dirilis).');
const report = [`## Cek kesehatan Prima 360: ${h.ok ? 'sehat' : 'PERLU DICEK'}`, '', ...h.problems.map((p) => `- ❌ ${p}`), ...h.notes.map((n) => `- ✅ ${n}`)].join('\n');
console.log(report);
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${report}\n`);
if (!h.ok) process.exit(1);
