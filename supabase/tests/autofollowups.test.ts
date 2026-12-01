// Auto follow-ups (Dec 2026): a new store sale arriving through the real sync function (sync_upsert_orders, one
// transaction with its items) creates a planned follow-up for every active "otomatis" after-purchase rule.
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

const run = Date.now().toString(36).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]);
const tail = String(Date.now() % 10_000_000).padStart(7, '0');
const CONTACT = 9_760_000 + (Date.now() % 100_000);
const SALESMAN = 9_560_000 + (Date.now() % 100_000);
const ORDER = 9_660_000_000 + (Date.now() % 1_000_000) * 10;
const DAY = 86_400_000;
const wib = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * DAY).toISOString().slice(0, 10);
let svc: SupabaseClient, ba: SupabaseClient, sup: SupabaseClient;
let baId = '', supId = '', cust = '', ruleId = '';

const sale = (n: number, daysAgo: number, items: [string, number][], status = 'COMPLETED') => ({
  jubelio_order_id: ORDER + n, jubelio_contact_id: CONTACT, channel: 'pos', order_no: `AF-${run}-${n}`,
  ordered_at: new Date(Date.now() - daysAgo * DAY).toISOString(), status, is_paid: true, grand_total: items.reduce((s, [, p]) => s + p, 0),
  last_modified_at: new Date().toISOString(), location_name: 'Pusat', salesman_id: SALESMAN, salesman_name: `BA AF ${run}`, cashier: 'kasir',
  payment_methods: ['QRIS'], points_gained: 0, is_shipped: false, discount_total: 0, detail_version: 3,
  items: items.map(([name, price], i) => ({ jubelio_detail_id: ORDER + n * 10 + i, item_id: null, sku: null, product_name: name, qty: 1, unit_price: price, is_free_gift: false, promotion_name: null })),
});
const sync = async (rows: object[]) => { const { error } = await svc.rpc('sync_upsert_orders', { rows }); if (error) throw error; };
const autos = async () => (await svc.from('followups').select('id, status, planned_date, product_text, message_text, assigned_to, created_by, kind, source_order_id')
  .eq('customer_id', cust).is('created_by', null).order('created_at')).data!;

async function makeUser(role: string, name: string) {
  const username = `${role}_af_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  await svc.from('profiles').insert({ id: data.user.id, username, role, full_name: name });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  return { id: data.user.id, c };
}

describe.skipIf(!URL_)('auto follow-ups from new store sales (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    ({ id: baId, c: ba } = await makeUser('ba', 'Rina AF'));
    ({ id: supId, c: sup } = await makeUser('supervisor', 'Sup AF'));
    await svc.from('jubelio_salesmen').insert({ salesman_id: SALESMAN, name: `BA AF ${run}`, profile_id: baId });
    cust = (await svc.from('customers').insert({ display_name: `SINTA AF ${run.toUpperCase()}`, phone_normalized: `62814${tail}`, phone_status: 'valid', has_jubelio: true }).select('id').single()).data!.id;
    await svc.from('jubelio_contacts').insert({ jubelio_contact_id: CONTACT, customer_id: cust, name: 'Sinta', phone_status: 'valid', phone_normalized: `62814${tail}` });
    const r = (await svc.from('followup_rules').select('id').eq('name', 'Tanya kabar setelah belanja').single()).data!;
    ruleId = r.id;
    await svc.from('followup_rules').update({ is_active: true, auto_create: true, days_after: 7 }).eq('id', ruleId);
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('followups').delete().eq('customer_id', cust);
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER).lt('jubelio_order_id', ORDER + 10);
    await svc.from('jubelio_contacts').delete().eq('jubelio_contact_id', CONTACT);
    await svc.from('customers').delete().eq('id', cust);
    await svc.from('jubelio_salesmen').delete().eq('salesman_id', SALESMAN);
    for (const id of [baId, supId]) if (id) await svc.auth.admin.deleteUser(id);
  });

  it('a new sale creates a planned H+7 follow-up with the products and a ready message, for the BA who served', async () => {
    await sync([sale(0, 0, [['Krim Malam', 120_000], ['Face Wash', 45_000]])]);
    const [f] = await autos();
    expect(f).toMatchObject({ status: 'planned', planned_date: wib(7), product_text: 'Krim Malam dan Face Wash', assigned_to: baId, created_by: null, kind: 'rule' });
    expect(f.message_text).toMatch(new RegExp(`^Halo Kak Sinta Af ${run}, bagaimana kondisi kulitnya setelah memakai Krim Malam dan Face Wash\\?`, 'i'));
  });

  it('the sync seeing the same sale again creates nothing new', async () => {
    await sync([sale(0, 0, [['Krim Malam', 120_000], ['Face Wash', 45_000]])]);
    expect(await autos()).toHaveLength(1);
  });

  it('a newer sale replaces the planned follow-up of the older one', async () => {
    await sync([sale(1, -0.0001, [['Serum', 90_000]])]); // a moment later
    const rows = await autos();
    expect(rows.map((r) => [r.status, r.product_text])).toEqual([['cancelled', 'Krim Malam dan Face Wash'], ['planned', 'Serum']]);
  });

  it('old sales (history, backfill) and rules without "otomatis" create nothing', async () => {
    await sync([sale(2, 30, [['Lama', 10_000]])]);
    expect((await autos()).filter((r) => r.product_text === 'Lama')).toEqual([]);
    await svc.from('followup_rules').update({ auto_create: false }).eq('id', ruleId);
    await sync([sale(3, -0.0002, [['Toner', 70_000]])]);
    expect((await autos()).filter((r) => r.product_text === 'Toner')).toEqual([]);
    await svc.from('followup_rules').update({ auto_create: true }).eq('id', ruleId);
  });

  it('customers marked "jangan dihubungi" get no automatic follow-up', async () => {
    await svc.from('customers').update({ do_not_contact: true }).eq('id', cust);
    await sync([sale(4, -0.0003, [['Masker', 60_000]])]);
    expect((await autos()).filter((r) => r.product_text === 'Masker')).toEqual([]);
    await svc.from('customers').update({ do_not_contact: false }).eq('id', cust);
  });

  it('on the planned day it is in the BA\'s own tasks and counts in their activity', async () => {
    const planned = (await autos()).find((r) => r.status === 'planned')!;
    await svc.from('followups').update({ planned_date: wib(0) }).eq('id', planned.id);
    const t = (await ba.rpc('tasks_today', { p_mine: true })).data;
    expect(t.due.map((d: any) => d.id)).toContain(planned.id);
    // the rule suggestion for that sale is gone (the follow-up already exists)
    expect(t.rules.filter((r: any) => r.customer_id === cust && r.rule_id === ruleId)).toEqual([]);
    const act = (await sup.rpc('followup_activity', { p_from: wib(-1), p_to: wib(0) })).data;
    expect(act.find((r: any) => r.user_id === baId)?.created).toBeGreaterThanOrEqual(1);
  });
});
