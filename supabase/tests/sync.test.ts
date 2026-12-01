// M2 acceptance: the sync engine against the local stack with a fake Jubelio API (no network, fictional data).
// Covers FR-S2 (one active run), FR-S3 (resume after deadline), FR-S4 (failed details retried), FR-S5 (one customer
// per valid number; marketplace buyers stay separate), idempotency (PRD §13 rule 5) and that users cannot call
// the sync database functions. Skipped when the local stack is not running.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { syncStep } from '../../netlify/lib/sync.ts';
import { startRun } from '../../netlify/lib/server.ts';
import type { JubelioApi } from '../../netlify/lib/jubelio.ts';
import { ORDER_DETAIL_VERSION } from '../../src/domain/jubelio-map.ts';

function localEnv(): Record<string, string> | null {
  try {
    const out = execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return Object.fromEntries(out.split(/\r?\n/).map((l) => l.match(/^(\w+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m![1], m![2]]));
  } catch { return null; }
}
const env = localEnv();
const URL_ = env?.API_URL, ANON = env?.ANON_KEY, SERVICE = env?.SERVICE_ROLE_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };

// fictional ids/numbers far away from anything real
const C = { a: 9_100_001, b: 9_100_002, mp: 9_100_003, placeholder: -9_100_004, counter: 9_100_005 };
const PHONE3_NORM = '6281200003333';
const ITEM = 9_300_001;
const SALESMAN = 9_400_001;
// the local DB also holds real data: keep the contact-details and POS-refresh phases inside the fictional ranges
const SCOPE = { contacts: [9_100_000, 9_199_999] as [number, number], orders: [9_200_000, 9_299_999] as [number, number] };
const PHONE = '081200001111', PHONE_NORM = '6281200001111', PHONE2_NORM = '6281200002222';
// timestamps relative to now: the backfill puts the cursor at its start time, later edits are newer than that
const BASE = Date.now();
const t = (minutes: number) => new Date(BASE + minutes * 60_000).toISOString();

class FakeJubelio implements JubelioApi {
  products = [{ item_name: 'Krim Uji', variants: [{ item_id: ITEM, item_code: `UJI-${ITEM}`, item_name: 'Krim Uji 10 g' }] }];
  contacts: any[] = [
    { contact_id: C.a, contact_name: 'Ani Uji', mobile: PHONE, phone: null, category_display: 'Pelanggan Primaderma Center' },
    { contact_id: C.b, contact_name: 'Ani U.', mobile: null, phone: '+62 812-0000-1111' }, // same person, other format
    { contact_id: C.mp, contact_name: 'b***r', phone: '******11 - 5550001', mobile: null, category_display: 'Pelanggan Umum' },
    { contact_id: C.placeholder, contact_name: 'Umum', phone: null, mobile: null },
  ];
  orders = new Map<number, { list: any; detail: any }>();
  failDetail = new Set<number>();

  addOrder(id: number, contact: number, modified: string, status = 'COMPLETED') {
    const list = { salesorder_id: id, salesorder_no: `SO-${id}`, transaction_date: t(-50_000), is_paid: true, grand_total: '50000.0000',
      internal_status: status, channel_name: 'JUBELIO-POS', last_modified: modified };
    this.orders.set(id, { list, detail: { ...list, contact_id: contact, location_name: 'Pusat', salesmen_id: SALESMAN,
      salesmen_name: 'BA Uji', username: 'kasir.uji', pos_payment: [{ payment_name: 'QRIS', payment_amount: '50000' }],
      items: [{ salesorder_detail_id: id + 1_000_000, item_id: ITEM, item_code: `UJI-${ITEM}`, item_name: 'Krim Uji 10 g', qty: '2', price: '25000' },
              { salesorder_detail_id: id + 2_000_000, item_id: ITEM, item_code: `UJI-${ITEM}`, item_name: 'Krim Uji 10 g', qty: '1', price: '0', is_free_gift: true, promotion_name: 'Buy2Get3' }] } });
  }

  async get<T>(path: string): Promise<T> {
    const u = new URL(`http://x${path}`), q = u.searchParams;
    const page = Number(q.get('page')), size = Number(q.get('pageSize'));
    const slice = (rows: any[]) => ({ data: rows.slice((page - 1) * size, page * size), totalCount: rows.length }) as T;
    if (u.pathname === '/inventory/items/') return slice(this.products);
    if (u.pathname === '/contacts/customers/') return slice([...this.contacts].sort((a, b) => a.contact_id - b.contact_id));
    const cd = u.pathname.match(/^\/contacts\/(\d+)$/);
    if (cd) {
      const c = this.contacts.find((x) => x.contact_id === Number(cd[1]));
      if (!c) throw new Error('HTTP 404');
      return { ...c, created_date: '2025-09-01T03:00:00.000Z', b_birthday: c.contact_id === C.a ? '1991-04-05' : null,
               b_sex: c.contact_id === C.a ? 'P' : null, is_loyalty_member: false } as T;
    }
    const m = u.pathname.match(/^\/sales\/orders\/(\d+)$/);
    if (m) {
      if (this.failDetail.has(Number(m[1]))) throw new Error('HTTP 503');
      return this.orders.get(Number(m[1]))!.detail as T;
    }
    const since = q.get('lastModifiedSince');
    const rows = [...this.orders.values()].map((o) => o.list);
    if (since) return slice(rows.filter((r) => Date.parse(r.last_modified) >= Date.parse(since)) // inclusive, like Jubelio
      .sort((a, b) => Date.parse(a.last_modified) - Date.parse(b.last_modified) || a.salesorder_id - b.salesorder_id));
    return slice(rows.sort((a, b) => a.salesorder_id - b.salesorder_id));
  }
}

// DB round-trips get slow while the OCR golden tests run in parallel
vi.setConfig({ hookTimeout: 60_000, testTimeout: 60_000 });

let svc: SupabaseClient;
const api = new FakeJubelio();
const run = async (deadline = Date.now() + 60_000, trigger: 'manual' | 'hourly' = 'manual') => {
  const r = await startRun(svc, trigger, null);
  if ('conflict' in r) throw new Error('unexpected conflict');
  let result = await syncStep(r.id, { db: svc, api, deadline, pageSize: 2, concurrency: 2, scope: SCOPE });
  while (result === 'continue') result = await syncStep(r.id, { db: svc, api, deadline: Date.now() + 60_000, pageSize: 2, scope: SCOPE });
  const { data } = await svc.from('sync_runs').select('*').eq('id', r.id).single();
  return data!;
};
const contactRow = async (id: number) =>
  (await svc.from('jubelio_contacts').select('customer_id, phone_status').eq('jubelio_contact_id', id).single()).data!;
const orderRow = async (id: number) =>
  (await svc.from('orders').select('customer_id, status, channel, grand_total, order_items(qty, unit_price, product_id)').eq('jubelio_order_id', id).single()).data!;

async function cleanup() {
  const ids = Object.values(C);
  const { data: cs } = await svc.from('jubelio_contacts').select('customer_id').in('jubelio_contact_id', ids);
  await svc.from('orders').delete().gte('jubelio_order_id', 9_200_000).lt('jubelio_order_id', 9_300_000);
  await svc.from('jubelio_contacts').delete().in('jubelio_contact_id', ids);
  await svc.from('customers').delete().in('id', (cs ?? []).map((c) => c.customer_id).filter(Boolean));
  await svc.from('customers').delete().in('phone_normalized', [PHONE_NORM, PHONE2_NORM, PHONE3_NORM]);
  await svc.from('products').delete().eq('jubelio_item_id', ITEM);
  await svc.from('jubelio_salesmen').delete().eq('salesman_id', SALESMAN);
  await svc.from('sync_cursors').delete().eq('source', 'orders');
  await svc.from('sync_runs').delete().in('status', ['queued', 'running']);
}

describe.skipIf(!URL_)('Jubelio sync engine (local Supabase, fake API)', () => {
  // the local DB may hold a real sync cursor (npm run sync:local); the tests need a fresh one, then put it back
  let savedCursor: Record<string, unknown> | null = null;
  beforeAll(async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
    svc = createClient(URL_!, SERVICE!, opts);
    savedCursor = (await svc.from('sync_cursors').select('*').eq('source', 'orders').maybeSingle()).data;
    await cleanup();
    for (let i = 1; i <= 5; i++) api.addOrder(9_200_000 + i, i === 5 ? C.mp : C.a, t(-40_000 + i));
  });
  afterAll(async () => {
    if (!svc) return;
    await cleanup();
    if (savedCursor) await svc.from('sync_cursors').upsert(savedCursor);
  });

  it('first run backfills and groups contacts by valid number (FR-S5)', async () => {
    const r = await run();
    expect(r.status).toBe('succeeded');
    expect(r.stats.orders).toMatchObject({ new: 5, failed: 0, mode: 'incremental' });

    const a = await contactRow(C.a), b = await contactRow(C.b), mp = await contactRow(C.mp), ph = await contactRow(C.placeholder);
    expect(a.customer_id).toBeTruthy();
    expect(b.customer_id).toBe(a.customer_id); // "0812…" and "+62 812…" are one customer
    expect(mp).toMatchObject({ phone_status: 'masked' });
    expect(mp.customer_id).not.toBe(a.customer_id); // marketplace buyer: own customer, no auto-merge
    expect(ph.customer_id).toBeNull(); // Jubelio placeholder contacts are not people

    const { data: cust } = await svc.from('customers').select('phone_normalized, phone_status, has_jubelio').eq('id', a.customer_id).single();
    expect(cust).toEqual({ phone_normalized: PHONE_NORM, phone_status: 'valid', has_jubelio: true });

    const o = await orderRow(9_200_001);
    expect(o).toMatchObject({ customer_id: a.customer_id, status: 'COMPLETED', channel: 'pos', grand_total: 50000 });
    expect(o.order_items).toHaveLength(2);
    expect(o.order_items.find((i: any) => i.qty === 2)).toMatchObject({ qty: 2, unit_price: 25000 });
    expect(o.order_items[0].product_id).toBeTruthy();
    expect((await orderRow(9_200_005)).customer_id).toBe(mp.customer_id);
  });

  it('stores POS details (salesman = BA, cashier, payment, free gifts) and store contacts\' details', async () => {
    const { data: o } = await svc.from('orders')
      .select('location_name, salesman_id, salesman_name, cashier, payment_methods, detail_version, order_items(is_free_gift, promotion_name)')
      .eq('jubelio_order_id', 9_200_001).single();
    expect(o).toMatchObject({ location_name: 'Pusat', salesman_id: SALESMAN, salesman_name: 'BA Uji', cashier: 'kasir.uji', payment_methods: ['QRIS'], detail_version: ORDER_DETAIL_VERSION });
    expect(o!.order_items.filter((i: any) => i.is_free_gift)).toEqual([{ is_free_gift: true, promotion_name: 'Buy2Get3' }]);
    expect((await svc.from('jubelio_salesmen').select('name, profile_id').eq('salesman_id', SALESMAN).single()).data).toEqual({ name: 'BA Uji', profile_id: null });

    // contact a is a "Primaderma Center" customer → its details are read; birthday/gender fill the customer
    const { data: jc } = await svc.from('jubelio_contacts').select('registered_at, birth_date, gender, customer_id').eq('jubelio_contact_id', C.a).single();
    expect(jc).toMatchObject({ birth_date: '1991-04-05', gender: 'female' });
    expect(jc!.registered_at).toBeTruthy();
    const { data: cust } = await svc.from('customers').select('birth_date, gender').eq('id', jc!.customer_id).single();
    expect(cust).toEqual({ birth_date: '1991-04-05', gender: 'female' });
  });

  it('re-reads POS orders stored by an older mapping, once', async () => {
    await svc.from('orders').update({ detail_version: 1, salesman_id: null, salesman_name: null }).eq('jubelio_order_id', 9_200_003);
    const r = await run();
    expect(r.status).toBe('succeeded');
    const { data } = await svc.from('orders').select('detail_version, salesman_name').eq('jubelio_order_id', 9_200_003).single();
    expect(data).toEqual({ detail_version: ORDER_DETAIL_VERSION, salesman_name: 'BA Uji' });
  });

  it('a second run changes nothing (idempotent)', async () => {
    const links = async () => (await svc.from('jubelio_contacts').select('jubelio_contact_id, customer_id').in('jubelio_contact_id', Object.values(C)).order('jubelio_contact_id')).data;
    const before = await links();
    const r = await run();
    expect(r.status).toBe('succeeded');
    expect(r.stats.contacts).toMatchObject({ new: 0, changed: 0, customers_new: 0 });
    expect(r.stats.orders).toMatchObject({ new: 0, changed: 0 });
    expect(await links()).toEqual(before); // no customer re-created or re-linked
    expect((await orderRow(9_200_001)).order_items).toHaveLength(2);
  });

  it('incremental run picks up modified orders and new contacts move orders along', async () => {
    api.orders.get(9_200_002)!.list.internal_status = 'CANCELED';
    api.orders.get(9_200_002)!.detail.internal_status = 'CANCELED';
    api.orders.get(9_200_002)!.list.last_modified = api.orders.get(9_200_002)!.detail.last_modified = t(20);
    api.addOrder(9_200_006, C.a, t(21));
    const oldCustomer = (await contactRow(C.b)).customer_id;
    api.contacts[1].phone = '0812-0000-2222'; // contact b gets its own number

    const r = await run();
    expect(r.status).toBe('succeeded');
    expect(r.stats.orders).toMatchObject({ new: 1, changed: 1 });
    expect((await orderRow(9_200_002)).status).toBe('CANCELED');

    const b = await contactRow(C.b);
    expect(b.customer_id).not.toBe(oldCustomer);
    const { data: cust } = await svc.from('customers').select('phone_normalized').eq('id', b.customer_id).single();
    expect(cust!.phone_normalized).toBe(PHONE2_NORM);

    const { data: cur } = await svc.from('sync_cursors').select('last_modified_at').eq('source', 'orders').single();
    expect(Date.parse(cur!.last_modified_at)).toBe(Date.parse(t(21)));
  });

  it('failed order details are retried on the next run (FR-S4)', async () => {
    api.addOrder(9_200_007, C.a, t(22));
    api.failDetail.add(9_200_007);
    const r1 = await run();
    expect(r1.status).toBe('succeeded');
    expect(r1.stats.orders.failed).toBe(1);
    expect(r1.stats.errors[0]).toContain('9200007');
    expect((await svc.from('orders').select('id').eq('jubelio_order_id', 9_200_007)).data).toHaveLength(0);

    api.failDetail.clear();
    const r2 = await run();
    expect(r2.stats.orders.failed).toBe(0);
    expect((await orderRow(9_200_007)).order_items).toHaveLength(2);
  });

  it('hourly light run: only changed orders, and a customer created at the counter today is read and linked', async () => {
    api.contacts.push({ contact_id: C.counter, contact_name: 'Baru Kasir', mobile: '081200003333', phone: null, category_display: 'Pelanggan Primaderma Center' });
    api.addOrder(9_200_009, C.counter, t(30));
    const r = await run(Date.now() + 60_000, 'hourly');
    expect(r).toMatchObject({ status: 'succeeded', trigger: 'hourly' });
    expect(r.stats).toMatchObject({ mode: 'light', products: { new: 0, changed: 0 }, new_contacts: { read: 1 } });
    expect(r.stats.contacts.page).toBe(1); // the full contact list was not read
    const { data: jc } = await svc.from('jubelio_contacts').select('customer_id, phone_normalized, registered_at').eq('jubelio_contact_id', C.counter).single();
    expect(jc).toMatchObject({ phone_normalized: PHONE3_NORM });
    expect(jc!.registered_at).toBeTruthy();
    expect((await orderRow(9_200_009)).customer_id).toBe(jc!.customer_id);
  });

  it('stops at the deadline and resumes from the saved position (FR-S3)', async () => {
    const r = await startRun(svc, 'manual', null);
    if ('conflict' in r) throw new Error('conflict');
    expect(await syncStep(r.id, { db: svc, api, deadline: Date.now() - 1, pageSize: 2, scope: SCOPE })).toBe('continue');
    const { data: mid } = await svc.from('sync_runs').select('status, heartbeat_at').eq('id', r.id).single();
    expect(mid).toMatchObject({ status: 'running' });
    expect(mid!.heartbeat_at).toBeTruthy();
    expect(await syncStep(r.id, { db: svc, api, deadline: Date.now() + 60_000, pageSize: 2, scope: SCOPE })).toBe('done');
    expect((await svc.from('sync_runs').select('status').eq('id', r.id).single()).data!.status).toBe('succeeded');
  });

  it('only one active run; stale runs are failed (FR-S2)', async () => {
    const first = await startRun(svc, 'manual', null);
    expect('id' in first).toBe(true);
    expect(await startRun(svc, 'scheduled', null)).toEqual({ conflict: true });

    const old = new Date(Date.now() - 30 * 60_000).toISOString();
    await svc.from('sync_runs').update({ status: 'running', heartbeat_at: old }).eq('id', (first as { id: string }).id);
    const second = await startRun(svc, 'scheduled', null);
    expect('id' in second).toBe(true);
    const { data } = await svc.from('sync_runs').select('status, error_text').eq('id', (first as { id: string }).id).single();
    expect(data!.status).toBe('failed');
    await svc.from('sync_runs').delete().eq('id', (second as { id: string }).id);
  });

  it('users cannot call the sync database functions', async () => {
    const anon = createClient(URL_!, ANON!, opts);
    for (const fn of ['sync_upsert_contacts', 'sync_upsert_orders', 'sync_upsert_products']) {
      const { error } = await anon.rpc(fn, { rows: [] });
      expect(error?.code).toBe('42501');
    }
  });
});
