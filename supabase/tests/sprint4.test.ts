// Sprint 4 (database side): POS focus (online orders kept but not counted), sales export (admin only, WIB dates,
// audit), follow up H+7 for every purchase naming all products, no double task for a new member, returning metric.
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

// letters only: digits in a search term make customer_search treat it as a phone number
const run = Date.now().toString(36).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]);
const SALESMAN = 9_530_000 + (Date.now() % 100_000);
const ORDER = 9_630_000_000 + (Date.now() % 1_000_000) * 10;
const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString();
const wib = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * DAY).toISOString().slice(0, 10);
let svc: SupabaseClient, admin: SupabaseClient, ba: SupabaseClient;
const users: Record<string, string> = {};
const cust: Record<string, string> = {};

async function makeUser(role: 'admin' | 'ba') {
  const username = `${role}_s4_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  users[role] = data.user.id;
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  return c;
}

describe.skipIf(!URL_)('Sprint 4: POS focus, sales export, follow up H+7 (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    admin = await makeUser('admin');
    ba = await makeUser('ba');
    await svc.from('jubelio_salesmen').insert({ salesman_id: SALESMAN, name: `BA S4 ${run}`, profile_id: users.ba });
    for (const key of ['mixed', 'online', 'fresh']) {
      const { data } = await svc.from('customers').insert({ display_name: `${key} S4 ${run}`, phone_status: 'missing', has_jubelio: true }).select('id').single();
      cust[key] = data!.id;
    }
    let n = 0;
    const order = (key: string, channel: string, daysAgo: number, total: number, status = 'COMPLETED') => ({
      jubelio_order_id: ORDER + n++, customer_id: cust[key], channel, order_no: `S4-${run}-${n}`, ordered_at: ago(daysAgo), status,
      grand_total: total, salesman_id: channel === 'pos' ? SALESMAN : null, salesman_name: channel === 'pos' ? `BA S4 ${run}` : null,
      payment_methods: channel === 'pos' ? ['QRIS'] : [],
    });
    const rows = [
      order('mixed', 'pos', 30, 200_000), order('mixed', 'shopee', 10, 999_000),  // store customer who also bought online
      order('online', 'shopee', 5, 500_000),                                      // online only
      order('fresh', 'pos', 7, 150_000), order('fresh', 'pos', 7.0001, 0, 'CANCELED'), // first store purchase 7 days ago (H+7 today)
    ];
    const { data: os, error } = await svc.from('orders').insert(rows).select('id, order_no');
    if (error) throw error;
    const byNo = Object.fromEntries(os!.map((o) => [o.order_no, o.id]));
    const { error: ie } = await svc.from('order_items').insert([
      { order_id: byNo[`S4-${run}-4`], product_name: 'Krim Malam', qty: 1, unit_price: 100_000, is_free_gift: false },
      { order_id: byNo[`S4-${run}-4`], product_name: 'Face Wash', qty: 2, unit_price: 25_000, is_free_gift: false },
      { order_id: byNo[`S4-${run}-4`], product_name: 'Sampel', qty: 1, unit_price: 0, is_free_gift: true },
      { order_id: byNo[`S4-${run}-1`], product_name: 'Serum', qty: 1, unit_price: 200_000, is_free_gift: false },
    ]);
    if (ie) throw ie;
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER).lt('jubelio_order_id', ORDER + 10);
    await svc.from('customers').delete().in('id', Object.values(cust));
    await svc.from('jubelio_salesmen').delete().eq('salesman_id', SALESMAN);
    await svc.from('audit_logs').delete().in('user_id', Object.values(users));
    for (const id of Object.values(users)) await svc.auth.admin.deleteUser(id);
  });

  it('online orders are kept but not counted: list, profile, timeline', async () => {
    const list = (await ba.rpc('customer_search', { p_q: `S4 ${run}`, p_segment: 'store' })).data as any[];
    expect(list.map((r) => r.display_name).sort()).toEqual([`fresh S4 ${run}`, `mixed S4 ${run}`]); // online-only buyer hidden
    expect(list.find((r) => r.id === cust.mixed)).toMatchObject({ order_count: 1, total_spend: 200_000 });
    const d = (await ba.rpc('customer_detail', { p_id: cust.mixed })).data;
    expect(d.stats).toMatchObject({ order_count: 1, all_orders: 1, total_spend: 200_000 });
    expect(d.channels.map((c: any) => c.channel)).toEqual(['pos']);
    const tl = (await ba.rpc('customer_timeline', { p_id: cust.mixed })).data as any[];
    expect(tl.filter((e) => e.type === 'order').map((e) => e.channel)).toEqual(['pos']);
    expect((await svc.from('orders').select('id').eq('customer_id', cust.mixed)).data).toHaveLength(2); // still stored
  });

  it('H+7 after every purchase lists all products; the new member gets one task only', async () => {
    expect((await svc.from('followup_rules').select('days_after').eq('name', 'Tanya kabar setelah belanja').single()).data!.days_after).toBe(7);
    await svc.from('followup_rules').update({ is_active: true }).eq('name', 'Tanya kabar setelah belanja');
    const t = (await ba.rpc('tasks_today', { p_mine: true })).data;
    const hit = t.rules.find((r: any) => r.customer_id === cust.fresh);
    expect(hit).toMatchObject({ rule_name: 'Tanya kabar setelah belanja', product: 'Krim Malam dan Face Wash' });
    expect(t.new_members.map((m: any) => m.customer_id)).not.toContain(cust.fresh);
  });

  it('returning new customers in store stats', async () => {
    const r = (await ba.rpc('store_stats')).data.returning;
    expect(r.returned).toBeLessThanOrEqual(r.cohort);
    expect(typeof r.cohort).toBe('number');
  });

  it('sales export: admin only, WIB dates, POS only, items, audit', async () => {
    expect((await ba.rpc('sales_export', { p_from: wib(-40), p_to: wib(0) })).error?.code).toBe('42501');
    expect((await admin.rpc('sales_export', { p_from: wib(0), p_to: wib(-1) })).error?.code).toBe('22023');
    const { data, error } = await admin.rpc('sales_export', { p_from: wib(-40), p_to: wib(0) });
    expect(error).toBeNull();
    const mine = data.orders.filter((o: any) => o.order_no.startsWith(`S4-${run}-`));
    expect(mine.map((o: any) => o.order_no)).toEqual([`S4-${run}-1`, `S4-${run}-5`, `S4-${run}-4`]); // no Shopee, oldest first
    expect(mine[2]).toMatchObject({ status: 'COMPLETED', salesman: `BA S4 ${run}`, payments: ['QRIS'], total: 150_000, items: 3 });
    const items = data.items.filter((i: any) => i.order_no === `S4-${run}-4`);
    expect(items.map((i: any) => [i.product, i.qty, i.subtotal, i.free_gift])).toEqual([['Krim Malam', 1, 100_000, false], ['Face Wash', 2, 50_000, false], ['Sampel', 1, 0, true]]);
    // a range that ends before the purchase does not include it
    const before = (await admin.rpc('sales_export', { p_from: wib(-40), p_to: wib(-8) })).data;
    expect(before.orders.map((o: any) => o.order_no)).not.toContain(`S4-${run}-4`);

    expect((await ba.rpc('log_sales_export', { p_from: wib(-40), p_to: wib(0), p_orders: 3 })).error?.code).toBe('42501');
    expect((await admin.rpc('log_sales_export', { p_from: wib(-40), p_to: wib(0), p_orders: 3 })).error).toBeNull();
    const audit = (await admin.from('audit_logs').select('action, entity, meta').eq('user_id', users.admin).eq('entity', 'orders')).data;
    expect(audit).toEqual([{ action: 'export', entity: 'orders', meta: { from: wib(-40), to: wib(0), orders: 3 } }]);
  });
});
