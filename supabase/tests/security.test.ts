// Security gate (Dec 2026): without a login only the QR form may be called; no table rights for anon; RLS on every
// table; SECURITY DEFINER functions pin their search_path; storage stays private. Fails as soon as a migration
// slips (Supabase's default privileges grant new objects to anon/PUBLIC).
import { describe, it, expect, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

function localEnv(): Record<string, string> | null {
  try {
    const out = execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return Object.fromEntries(out.split(/\r?\n/).map((l) => l.match(/^(\w+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m![1], m![2]]));
  } catch { return null; }
}
const env = localEnv();
const URL_ = env?.API_URL, ANON = env?.ANON_KEY, SERVICE = env?.SERVICE_ROLE_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
vi.setConfig({ testTimeout: 60_000 });

describe.skipIf(!URL_)('security gate (local Supabase)', () => {
  it('security_report is clean', async () => {
    const { data, error } = await createClient(URL_!, SERVICE!, opts).rpc('security_report');
    expect(error).toBeNull();
    expect(data).toEqual({
      anon_functions: ['submit_customer_form'], anon_tables: [], authenticated_truncate: [],
      tables_without_rls: [], definer_without_search_path: [], public_buckets: [],
    });
  });

  it('without a login: data RPCs and tables are refused, the report is service-only', async () => {
    const anon = createClient(URL_!, ANON!, opts);
    for (const fn of ['customer_search', 'tasks_today', 'followup_activity', 'qr_form_token', 'rotate_qr_form_token', 'security_report']) {
      expect((await anon.rpc(fn)).error, fn).not.toBeNull();
    }
    for (const t of ['customers', 'orders', 'customer_submissions', 'app_settings', 'followups', 'profiles']) {
      const { data, error } = await anon.from(t).select('*').limit(1);
      expect(error ?? (data?.length ? 'rows!' : null), t).not.toBe('rows!');
      expect(data ?? [], t).toEqual([]);
    }
  });
});
