// Notifications (Dec 2026): who sees what, unread counting, and nothing without a login.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { usernameToEmail, type Role } from '../../src/domain/username.ts';

function localEnv(): Record<string, string> | null {
  try {
    const out = execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return Object.fromEntries(out.split(/\r?\n/).map((l) => l.match(/^(\w+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m![1], m![2]]));
  } catch { return null; }
}
const env = localEnv();
const URL_ = env?.API_URL, ANON = env?.ANON_KEY, SERVICE = env?.SERVICE_ROLE_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
vi.setConfig({ hookTimeout: 60_000, testTimeout: 60_000 });

const run = Date.now().toString(36).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]);
const tail = String(Date.now() % 10_000_000).padStart(7, '0');
const wib = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
let svc: SupabaseClient;
const u = {} as Record<'ba' | 'ba2' | 'supervisor' | 'developer', { id: string; c: SupabaseClient }>;
let cust = '', syncRun = '';
const f: Record<string, string> = {};

async function makeUser(key: keyof typeof u, role: Role) {
  const username = `${key}_n_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  u[key] = { id: data.user.id, c };
}
const mine = async (k: keyof typeof u) => (await u[k].c.rpc('my_notifications')).data as { unread: number; items: { id: string; kind: string }[] };
const ids = async (k: keyof typeof u) => (await mine(k)).items.map((i) => i.id).filter((id) => Object.values(f).some((x) => id.endsWith(x)) || id.startsWith('form:') || id === `sync:${syncRun}`);

describe.skipIf(!URL_)('notifications (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    await makeUser('ba', 'ba'); await makeUser('ba2', 'ba'); await makeUser('supervisor', 'supervisor'); await makeUser('developer', 'developer');
    cust = (await svc.from('customers').insert({ display_name: `Notif ${run}`, phone_normalized: `62813${tail}`, phone_status: 'valid', has_jubelio: true }).select('id').single()).data!.id;
    const add = async (key: string, row: Record<string, unknown>) => {
      const { data, error } = await svc.from('followups').insert({ customer_id: cust, status: 'planned', kind: 'manual', ...row }).select('id').single();
      if (error) throw error;
      f[key] = data!.id;
    };
    await add('mineOverdue', { planned_date: wib(-1), created_by: u.ba.id });
    await add('otherOverdue', { planned_date: wib(-2), created_by: u.ba2.id });
    await add('assignedOverdue', { planned_date: wib(-1), assigned_to: u.ba.id });
    await add('notYet', { planned_date: wib(0), created_by: u.ba.id });
    f.form = (await svc.from('customer_submissions').insert({ full_name: `Form ${run}`, phone_normalized: `62813${tail}`, wa_consent: true }).select('id').single()).data!.id;
    syncRun = (await svc.from('sync_runs').insert({ trigger: 'manual', status: 'failed', started_at: new Date().toISOString(), finished_at: new Date().toISOString(), error_text: 'Uji gagal' }).select('id').single()).data!.id;
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('followups').delete().eq('customer_id', cust);
    await svc.from('customer_submissions').delete().eq('id', f.form);
    await svc.from('sync_runs').delete().eq('id', syncRun);
    await svc.from('customers').delete().eq('id', cust);
    for (const x of Object.values(u)) await svc.auth.admin.deleteUser(x.id);
  });

  it('BA: own overdue follow-ups (created or assigned) and new forms; not others\', not sync', async () => {
    const got = await ids('ba');
    expect(got).toEqual(expect.arrayContaining([`followup:${f.mineOverdue}`, `followup:${f.assignedOverdue}`, `form:${f.form}`]));
    expect(got).not.toContain(`followup:${f.otherOverdue}`);
    expect(got).not.toContain(`followup:${f.notYet}`);
    expect(got).not.toContain(`sync:${syncRun}`);
  });

  it('supervisor: every BA\'s overdue follow-ups; developer: the failed sync only', async () => {
    expect(await ids('supervisor')).toEqual(expect.arrayContaining([`followup:${f.mineOverdue}`, `followup:${f.otherOverdue}`, `followup:${f.assignedOverdue}`]));
    const dev = await ids('developer');
    expect(dev).toContain(`sync:${syncRun}`);
    expect(dev.filter((id) => id.startsWith('followup:') || id.startsWith('form:'))).toEqual([]);
  });

  it('unread until the bell is opened; new items count again; a handled item disappears', async () => {
    expect((await mine('ba')).unread).toBeGreaterThanOrEqual(3);
    expect((await u.ba.c.rpc('mark_notifications_seen')).error).toBeNull();
    expect((await mine('ba')).unread).toBe(0);
    await new Promise((r) => setTimeout(r, 1100));
    const later = (await svc.from('customer_submissions').insert({ full_name: `Form2 ${run}`, phone_normalized: `62813${tail}` }).select('id').single()).data!.id;
    expect((await mine('ba')).unread).toBe(1);
    await svc.from('customer_submissions').delete().eq('id', later);
    await svc.from('followups').update({ status: 'sent' }).eq('id', f.mineOverdue);
    expect(await ids('ba')).not.toContain(`followup:${f.mineOverdue}`);
  });

  it('nothing without a login', async () => {
    const anon = createClient(URL_!, ANON!, opts);
    expect((await anon.rpc('my_notifications')).error).not.toBeNull();
    expect((await anon.rpc('mark_notifications_seen')).error).not.toBeNull();
  });
});
