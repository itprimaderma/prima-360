// Sprint 1 (database side): store segment and automatic membership, BA (salesman) filter and linking,
// store_stats, salesman_summary and data_quality permissions. Fictional data; runs against the local stack.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../../src/domain/username.ts';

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

const run = Date.now().toString(36);
const NAME = `Wulandari Toko ${run}`;
const SALESMAN = 9_500_000 + (Date.now() % 100_000);
const ORDER = 9_600_000_000 + (Date.now() % 1_000_000) * 10;
let svc: SupabaseClient, admin: SupabaseClient, ba: SupabaseClient, dev: SupabaseClient;
const users: Record<string, string> = {};
let member = '', marketplace = '';

async function makeUser(role: 'super_admin' | 'admin' | 'ba' | 'developer') {
  const username = `${role}_st_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  users[role] = data.user.id;
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  return c;
}

describe.skipIf(!URL_)('store focus, members, BAs, data quality (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    admin = await makeUser('super_admin'); // linking BAs is super admin only (roles, Dec 2026)
    ba = await makeUser('ba');
    dev = await makeUser('developer');
    const { data: a } = await svc.from('customers').insert({ display_name: `${NAME} A`, phone_normalized: `62819${String(Date.now()).slice(-8)}`, phone_status: 'valid', has_jubelio: true }).select('id').single();
    const { data: b } = await svc.from('customers').insert({ display_name: `${NAME} B`, phone_status: 'masked', has_jubelio: true }).select('id').single();
    member = a!.id; marketplace = b!.id;
    await svc.from('jubelio_salesmen').insert({ salesman_id: SALESMAN, name: `BA Uji ${run}` });
    const order = (n: number, customer_id: string, channel: string, day: string, salesman: number | null) => ({
      jubelio_order_id: ORDER + n, customer_id, channel, order_no: `ST-${run}-${n}`, ordered_at: `${day}T04:00:00Z`, status: 'COMPLETED',
      grand_total: 100_000, salesman_id: salesman, salesman_name: salesman ? `BA Uji ${run}` : null,
    });
    await svc.from('orders').insert([
      order(1, member, 'pos', '2026-03-02', SALESMAN), order(2, member, 'pos', '2026-09-10', SALESMAN), order(3, marketplace, 'shopee', '2026-09-11', null),
    ]);
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER).lt('jubelio_order_id', ORDER + 10);
    await svc.from('jubelio_salesmen').delete().eq('salesman_id', SALESMAN);
    await svc.from('customers').delete().in('id', [member, marketplace]);
    for (const id of Object.values(users)) await svc.auth.admin.deleteUser(id);
  });

  it('segments: a POS buyer is a store customer and a member (since the first POS purchase); a marketplace buyer is not', async () => {
    const store = await ba.rpc('customer_search', { p_q: NAME });
    expect(store.error).toBeNull();
    expect(store.data.map((r: any) => r.id)).toEqual([member]);
    expect(store.data[0]).toMatchObject({ is_store: true, last_salesman: `BA Uji ${run}` });
    expect(store.data[0].member_since.slice(0, 10)).toBe('2026-03-02');
    const mp = await ba.rpc('customer_search', { p_q: NAME, p_segment: 'marketplace' });
    expect(mp.data.map((r: any) => r.id)).toEqual([marketplace]);
    expect((await ba.rpc('customer_search', { p_q: NAME, p_segment: 'all' })).data).toHaveLength(2);
    expect((await ba.rpc('customer_search', { p_q: NAME, p_segment: 'all', p_member: true })).data.map((r: any) => r.id)).toEqual([member]);
  });

  it('BA filter ("Pelanggan saya") and the profile show who served the customer', async () => {
    expect((await ba.rpc('customer_search', { p_q: NAME, p_segment: 'all', p_salesman: SALESMAN })).data.map((r: any) => r.id)).toEqual([member]);
    const { data } = await ba.rpc('customer_detail', { p_id: member });
    expect(data.customer.is_store).toBe(true);
    expect(data.stats).toMatchObject({ pos_orders: 2, pos_spend: 200_000 });
    expect(data.salesmen).toEqual([expect.objectContaining({ name: `BA Uji ${run}`, orders: 2 })]);
  });

  it('only super admins link a salesman to an account; one account per salesman', async () => {
    await ba.from('jubelio_salesmen').update({ profile_id: users.ba }).eq('salesman_id', SALESMAN);
    expect((await svc.from('jubelio_salesmen').select('profile_id').eq('salesman_id', SALESMAN).single()).data!.profile_id).toBeNull();
    const { error } = await admin.from('jubelio_salesmen').update({ profile_id: users.ba }).eq('salesman_id', SALESMAN);
    expect(error).toBeNull();
    expect((await ba.from('jubelio_salesmen').select('profile_id').eq('salesman_id', SALESMAN).single()).data!.profile_id).toBe(users.ba);
    const summary = await ba.rpc('salesman_summary');
    expect(summary.data.find((s: any) => s.salesman_id === SALESMAN)).toMatchObject({ orders: 2 });
  });

  it('store_stats for everyone; data_quality for admin/developer only, with masked phones for developers', async () => {
    const { data: st } = await ba.rpc('store_stats');
    expect(st).toEqual(expect.objectContaining({ members: expect.any(Number), month: expect.any(Object), salesmen_month: expect.any(Array) }));
    expect((await ba.rpc('data_quality')).error?.code).toBe('42501');
    const { data: dq, error } = await admin.rpc('data_quality', { p_limit: 500 });
    expect(error).toBeNull();
    expect(dq.counts.no_birth_date).toBeGreaterThanOrEqual(1);
    expect(dq.items.no_birth_date.some((p: any) => p.id === member)).toBe(true);
    const { data: dqDev } = await dev.rpc('data_quality', { p_limit: 500 });
    expect(dqDev.items.no_birth_date.find((p: any) => p.id === member).phone).toMatch(/\*/);
  });
});
