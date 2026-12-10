// M4 (database side): customer_search filters/search/paging and customer_detail, incl. FR-C2 phone masking for
// developers and "belanja = COMPLETED orders only". Fictional data; runs against the local stack.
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
const NAME = `Zulaikha Uji ${run}`; // unusual name: unique search hits
const PHONE = `62813${String(Date.now()).slice(-8)}`;
const ORDER_BASE = 9_700_000_000 + (Date.now() % 1_000_000) * 10;
let svc: SupabaseClient, ba: SupabaseClient, dev: SupabaseClient;
const userIds: string[] = [];
let cid = '', linevuOnly = '';

async function makeUser(role: 'ba' | 'developer') {
  const username = `${role}_cu_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  userIds.push(data.user.id);
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  return c;
}

describe.skipIf(!URL_)('customer list & 360° detail (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    ba = await makeUser('ba');
    dev = await makeUser('developer');
    const { data } = await svc.from('customers').insert({ display_name: NAME, phone_normalized: PHONE, phone_status: 'valid', has_jubelio: true, has_linevu: true, address_text: 'Jl. Uji 1' }).select('id').single();
    cid = data!.id;
    const { data: lv } = await svc.from('customers').insert({ display_name: `${NAME} LV`, phone_status: 'missing', has_linevu: true }).select('id').single();
    linevuOnly = lv!.id;
    const order = (n: number, status: string, total: number, channel: string, day: string) => ({
      jubelio_order_id: ORDER_BASE + n, customer_id: cid, channel, order_no: `UJI-${run}-${n}`, ordered_at: `${day}T03:00:00Z`, status, grand_total: total,
    });
    await svc.from('orders').insert([
      order(1, 'COMPLETED', 100_000, 'pos', '2026-09-01'),
      order(2, 'COMPLETED', 250_000, 'pos', '2026-10-15'),
      order(3, 'CANCELED', 999_000, 'shopee', '2026-11-01'),
    ]);
    await svc.from('skin_analyses').insert({ customer_id: cid, link_status: 'linked', measured_at: '2026-10-01', linevu_name: NAME, skin_type: 'oily', file_hash: `h-${run}`, consent_confirmed: true, consent_at: new Date().toISOString(), status: 'verified' });
    await svc.from('followups').insert({ customer_id: cid, planned_date: '2026-01-02', product_text: 'Serum' }); // overdue
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER_BASE).lt('jubelio_order_id', ORDER_BASE + 10);
    await svc.from('customers').delete().in('id', [cid, linevuOnly]);
    for (const id of userIds) await svc.auth.admin.deleteUser(id);
  });

  it('searches by name and by phone (0… or 62… form)', async () => {
    const byName = await ba.rpc('customer_search', { p_q: `zulaikha uji ${run}` });
    expect(byName.error).toBeNull();
    expect(byName.data.map((r: any) => r.id).sort()).toEqual([cid, linevuOnly].sort());
    const byPhone = await ba.rpc('customer_search', { p_q: `0${PHONE.slice(2, 12)}` });
    expect(byPhone.data.map((r: any) => r.id)).toEqual([cid]);
  });

  it('spend and order count use COMPLETED orders only; last transaction, channels, skin, follow-up', async () => {
    const { data } = await ba.rpc('customer_search', { p_q: NAME, p_source: 'both' });
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      id: cid, phone: PHONE, order_count: 2, total_spend: 350_000, last_skin_at: '2026-10-01', skin_type: 'oily',
      next_followup: '2026-01-02', followup_overdue: true, total_count: 1,
    });
    expect(data[0].last_order_at.slice(0, 10)).toBe('2026-10-15');
    expect(data[0].channels).toEqual(['pos']); // Sprint 4: POS focus, the Shopee order is kept but not counted
  });

  it('filters: source, channel, skin, spend range, last-transaction dates', async () => {
    const ids = async (f: Record<string, unknown>) => ((await ba.rpc('customer_search', { p_q: NAME, ...f })).data ?? []).map((r: any) => r.id);
    expect(await ids({ p_source: 'linevu' })).toEqual([linevuOnly]);
    expect(await ids({ p_channel: 'pos' })).toEqual([cid]);
    expect(await ids({ p_has_skin: false })).toEqual([linevuOnly]);
    expect(await ids({ p_skin_type: 'dry' })).toEqual([]);
    expect(await ids({ p_min_spend: 300_000, p_max_spend: 400_000 })).toEqual([cid]);
    expect(await ids({ p_min_spend: 400_000 })).toEqual([]);
    expect(await ids({ p_last_from: '2026-10-15', p_last_to: '2026-10-15' })).toEqual([cid]);
    expect(await ids({ p_last_from: '2026-10-16' })).toEqual([]);
  });

  it('paging returns the total count', async () => {
    const { data } = await ba.rpc('customer_search', { p_q: NAME, p_sort: 'name', p_limit: 1, p_offset: 1 });
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ id: linevuOnly, total_count: 2 });
  });

  it('customer_detail: stats and channel breakdown', async () => {
    const { data } = await ba.rpc('customer_detail', { p_id: cid });
    expect(data.customer).toMatchObject({ display_name: NAME, phone: PHONE, address_text: 'Jl. Uji 1' });
    expect(data.stats).toMatchObject({ order_count: 2, all_orders: 2, total_spend: 350_000 }); // Sprint 4: POS only
    expect(data.channels).toEqual([{ channel: 'pos', orders: 2, spend: 350_000 }]);
  });

  it('developers see masked phones and no address (FR-C2); anon gets nothing', async () => {
    const list = await dev.rpc('customer_search', { p_q: NAME, p_source: 'both' });
    expect(list.data[0].phone).not.toBe(PHONE);
    expect(list.data[0].phone).toMatch(/\*/);
    const d = await dev.rpc('customer_detail', { p_id: cid });
    expect(d.data.customer.phone).toMatch(/\*/);
    expect(d.data.customer.address_text).toBeNull();
    const anon = await createClient(URL_!, ANON!, opts).rpc('customer_search', {});
    expect(anon.error).not.toBeNull();
  });
});
