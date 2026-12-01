// Roles (Dec 2026): BA, Supervisor, Admin, Super Admin (+ Developer). The database enforces the same matrix as
// src/domain/permissions.ts, so a hidden button is never the only guard.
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
const SALES = [9_540_000 + (Date.now() % 100_000), 9_540_001 + (Date.now() % 100_000)];
const ORDER = 9_640_000_000 + (Date.now() % 1_000_000) * 10;
const PW = 'rahasia-uji-123';
const wib = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
let svc: SupabaseClient;
const u = {} as Record<Role, { id: string; c: SupabaseClient; token: string }>;
const cust: string[] = [];

async function makeUser(role: Role) {
  const username = `${role.replace('_', '')}_r_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  const { data: s } = await c.auth.signInWithPassword({ email: usernameToEmail(username), password: PW });
  u[role] = { id: data.user.id, c, token: s.session!.access_token };
}

describe.skipIf(!URL_)('roles: BA, Supervisor, Admin, Super Admin (local Supabase)', () => {
  beforeAll(async () => {
    process.env.SUPABASE_URL = URL_;
    process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
    svc = createClient(URL_!, SERVICE!, opts);
    for (const r of ['ba', 'supervisor', 'admin', 'super_admin', 'developer'] as Role[]) await makeUser(r);
    await svc.from('jubelio_salesmen').insert([
      { salesman_id: SALES[0], name: `BA Satu ${run}`, profile_id: u.ba.id }, { salesman_id: SALES[1], name: `BA Dua ${run}` }]);
    for (const n of ['a', 'b']) {
      const { data } = await svc.from('customers').insert({ display_name: `Roles ${n} ${run}`, phone_status: 'missing', has_jubelio: true }).select('id').single();
      cust.push(data!.id);
    }
    // this month's store sales by two BAs
    await svc.from('orders').insert(SALES.map((s, i) => ({
      jubelio_order_id: ORDER + i, customer_id: cust[i], channel: 'pos', order_no: `R-${run}-${i}`, ordered_at: new Date().toISOString(),
      status: 'COMPLETED', grand_total: 100_000, salesman_id: s, salesman_name: `BA ${i} ${run}`, payment_methods: ['QRIS'],
    })));
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER).lt('jubelio_order_id', ORDER + 5);
    await svc.from('customer_merges').delete().in('into_customer_id', cust);
    await svc.from('customers').delete().in('id', cust);
    await svc.from('jubelio_salesmen').delete().in('salesman_id', SALES);
    await svc.from('message_templates').delete().like('name', `%${run}%`);
    for (const x of Object.values(u)) {
      await svc.from('audit_logs').delete().eq('user_id', x.id);
      await svc.auth.admin.deleteUser(x.id);
    }
  });

  it('every role logs in with its own role', async () => {
    for (const r of Object.keys(u) as Role[]) expect((await u[r].c.rpc('my_role')).data).toBe(r);
  });

  it('BA sees only their own line in "Kinerja BA"; supervisors see every BA', async () => {
    const ids = async (r: Role) => ((await u[r].c.rpc('store_stats')).data.salesmen_month as any[]).map((x) => x.salesman_id).filter((id) => SALES.includes(id));
    expect(await ids('ba')).toEqual([SALES[0]]);
    expect((await ids('supervisor')).sort()).toEqual([...SALES].sort());
  });

  it('merging customers: supervisor and up', async () => {
    expect((await u.ba.c.rpc('merge_customers', { p_from: cust[1], p_into: cust[0] })).error?.code).toBe('42501');
    const { data, error } = await u.supervisor.c.rpc('merge_customers', { p_from: cust[1], p_into: cust[0] });
    expect(error).toBeNull();
    expect((await u.supervisor.c.rpc('unmerge_customers', { p_merge_id: data.merge_id })).error).toBeNull();
  });

  it('sales: supervisor sees them on screen, only admin and up may download', async () => {
    const view = (r: Role) => u[r].c.rpc('sales_export', { p_from: wib(-1), p_to: wib(0) });
    expect((await view('ba')).error?.code).toBe('42501');
    expect((await view('supervisor')).error).toBeNull();
    expect((await u.supervisor.c.rpc('log_sales_export', { p_from: wib(-1), p_to: wib(0), p_orders: 2 })).error?.code).toBe('42501');
    expect((await u.supervisor.c.rpc('log_export', { p_rows: 1, p_filters: {} })).error?.code).toBe('42501');
    expect((await u.admin.c.rpc('log_sales_export', { p_from: wib(-1), p_to: wib(0), p_orders: 2 })).error).toBeNull();
  });

  it('data quality: supervisor and up (and developer); not BA', async () => {
    expect((await u.ba.c.rpc('data_quality', { p_limit: 1 })).error?.code).toBe('42501');
    for (const r of ['supervisor', 'admin', 'super_admin', 'developer'] as Role[]) expect((await u[r].c.rpc('data_quality', { p_limit: 1 })).error).toBeNull();
  });

  it('templates and rules: admin and up', async () => {
    const add = (r: Role) => u[r].c.from('message_templates').insert({ name: `Uji ${r} ${run}`, body: 'Halo {nama}' }).select('id');
    expect((await add('supervisor')).error).not.toBeNull();
    expect((await add('admin')).error).toBeNull();
  });

  it('audit log: admin, super admin, developer', async () => {
    await u.admin.c.rpc('log_export', { p_rows: 1, p_filters: {} });
    const sees = async (r: Role) => ((await u[r].c.from('audit_logs').select('id').eq('user_id', u.admin.id)).data ?? []).length > 0;
    expect(await sees('supervisor')).toBe(false);
    expect(await sees('admin')).toBe(true);
    expect(await sees('developer')).toBe(true);
  });

  it('accounts, BA links and permanent deletion: super admin only', async () => {
    const fn = (await import('../../netlify/functions/admin-users.mts')).default;
    const call = (token: string, body: object) => fn(new Request('http://x/.netlify/functions/admin-users', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    expect((await call(u.admin.token, { action: 'set_role', user_id: u.ba.id, role: 'supervisor' })).status).toBe(403);
    const ok = await call(u.super_admin.token, { action: 'set_role', user_id: u.developer.id, role: 'supervisor' });
    expect(ok.status).toBe(200);
    expect((await svc.from('profiles').select('role').eq('id', u.developer.id).single()).data!.role).toBe('supervisor');

    await u.admin.c.from('jubelio_salesmen').update({ profile_id: u.supervisor.id }).eq('salesman_id', SALES[1]);
    expect((await svc.from('jubelio_salesmen').select('profile_id').eq('salesman_id', SALES[1]).single()).data!.profile_id).toBeNull();
    expect((await u.super_admin.c.from('jubelio_salesmen').update({ profile_id: u.supervisor.id }).eq('salesman_id', SALES[1])).error).toBeNull();

    expect((await u.admin.c.rpc('erase_customer', { p_id: cust[1] })).error?.code).toBe('42501');
  });
});
