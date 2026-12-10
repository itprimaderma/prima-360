// HO customers (owner's decision, 10 Dec 2026): a customer with a Jubelio contact in "Pelanggan HO" gets no product
// follow-ups (no automatic follow-up after a sale, no rule suggestion, no "cek kulit, belum belanja"); planned automatic
// ones are cancelled when a contact becomes HO; birthdays and manual follow-ups stay. Fictional data only.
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
const HO_CONTACT = 9_770_000 + (Date.now() % 100_000), SHOP_CONTACT = HO_CONTACT + 1;
const ORDER = 9_670_000_000 + (Date.now() % 1_000_000) * 10;
const DAY = 86_400_000;
const HO_CATEGORY = 'EMJ-CTMR04 - Pelanggan HO', SHOP_CATEGORY = 'EMJ-CTMR01 - Pelanggan Primaderma Center';
const wib = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * DAY).toISOString().slice(0, 10);
let svc: SupabaseClient, ba: SupabaseClient;
let baId = '', ho = '', shop = '', ruleId = '';
let rule: { auto_create: boolean; days_after: number; is_active: boolean };

const sale = (n: number, contact: number, daysAgo: number, product: string) => ({
  jubelio_order_id: ORDER + n, jubelio_contact_id: contact, channel: 'pos', order_no: `HO-${run}-${n}`,
  ordered_at: new Date(Date.now() - daysAgo * DAY).toISOString(), status: 'COMPLETED', is_paid: true, grand_total: 100_000,
  last_modified_at: new Date().toISOString(), location_name: 'Pusat', salesman_id: null, salesman_name: null, cashier: 'kasir',
  payment_methods: ['QRIS'], points_gained: 0, is_shipped: false, discount_total: 0, detail_version: 3,
  items: [{ jubelio_detail_id: ORDER + n * 10, item_id: null, sku: null, product_name: product, qty: 1, unit_price: 100_000, is_free_gift: false, promotion_name: null }],
});
const sync = async (rows: object[]) => { const { error } = await svc.rpc('sync_upsert_orders', { rows }); if (error) throw error; };
const followupsOf = async (cid: string) => (await svc.from('followups').select('id, status, note, created_by, product_text')
  .eq('customer_id', cid).order('created_at')).data!;

describe.skipIf(!URL_)('HO customers: no product follow-ups (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    const username = `ba_ho_${run}`;
    const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
    if (error) throw error;
    baId = data.user.id;
    await svc.from('profiles').insert({ id: baId, username, role: 'ba', full_name: 'BA HO' });
    ba = createClient(URL_!, ANON!, opts);
    await ba.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });

    const birth = `1990-${wib(2).slice(5)}`; // birthday in two days → still a task for HO customers
    ho = (await svc.from('customers').insert({ display_name: `Hana HO ${run}`, phone_normalized: `62815${tail}`, phone_status: 'valid', has_jubelio: true, birth_date: birth }).select('id').single()).data!.id;
    shop = (await svc.from('customers').insert({ display_name: `Toko Biasa ${run}`, phone_normalized: `62816${tail}`, phone_status: 'valid', has_jubelio: true }).select('id').single()).data!.id;
    await svc.from('jubelio_contacts').insert([
      { jubelio_contact_id: HO_CONTACT, customer_id: ho, name: 'Hana', phone_status: 'valid', phone_normalized: `62815${tail}`, category: HO_CATEGORY },
      { jubelio_contact_id: SHOP_CONTACT, customer_id: shop, name: 'Toko', phone_status: 'valid', phone_normalized: `62816${tail}`, category: SHOP_CATEGORY },
    ]);
    const r = (await svc.from('followup_rules').select('id, auto_create, days_after, is_active').eq('name', 'Tanya kabar setelah belanja').single()).data!;
    ruleId = r.id; rule = r;
    await svc.from('followup_rules').update({ is_active: true, auto_create: true, days_after: 7 }).eq('id', ruleId);
  });

  afterAll(async () => {
    if (!svc) return;
    if (ruleId) await svc.from('followup_rules').update(rule).eq('id', ruleId);
    await svc.from('followups').delete().in('customer_id', [ho, shop]);
    await svc.from('skin_analyses').delete().in('customer_id', [ho, shop]);
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER).lt('jubelio_order_id', ORDER + 10);
    await svc.from('jubelio_contacts').delete().in('jubelio_contact_id', [HO_CONTACT, SHOP_CONTACT]);
    await svc.from('customers').delete().in('id', [ho, shop]);
    if (baId) await svc.auth.admin.deleteUser(baId);
  });

  it('ho_customer_ids: any contact in "Pelanggan HO", whatever its code prefix', async () => {
    const ids = (await svc.rpc('ho_customer_ids')).data as string[];
    expect(ids).toContain(ho);
    expect(ids).not.toContain(shop);
  });

  it('a new sale creates the automatic follow-up for a normal store customer, not for an HO customer', async () => {
    await sync([sale(0, HO_CONTACT, 0, 'Krim HO'), sale(1, SHOP_CONTACT, 0, 'Krim Toko')]);
    expect(await followupsOf(ho)).toEqual([]);
    expect((await followupsOf(shop)).map((f) => [f.status, f.product_text])).toEqual([['planned', 'Krim Toko']]);
  });

  it('a contact becoming HO cancels its planned automatic follow-ups; manual ones stay', async () => {
    const { error } = await ba.from('followups').insert({ customer_id: shop, product_text: 'Manual', planned_date: wib(3), kind: 'manual' });
    expect(error).toBeNull();
    await svc.from('jubelio_contacts').update({ category: HO_CATEGORY }).eq('jubelio_contact_id', SHOP_CONTACT);
    const rows = await followupsOf(shop);
    expect(rows.find((f) => f.product_text === 'Krim Toko')).toMatchObject({ status: 'cancelled', note: expect.stringContaining('Pelanggan HO') });
    expect(rows.find((f) => f.product_text === 'Manual')).toMatchObject({ status: 'planned', created_by: baId });
    await svc.from('jubelio_contacts').update({ category: SHOP_CATEGORY }).eq('jubelio_contact_id', SHOP_CONTACT);
  });

  it('BAs can still create a follow-up by hand for an HO customer', async () => {
    const { error } = await ba.from('followups').insert({ customer_id: ho, product_text: 'Manual HO', planned_date: wib(1), kind: 'manual' });
    expect(error).toBeNull();
  });

  it('Tugas Hari Ini: no rule suggestion and no "cek kulit, belum belanja" for HO; birthdays stay', async () => {
    // a sale whose H+7 day is today, from a rule that only suggests (not automatic)
    await svc.from('followup_rules').update({ auto_create: false }).eq('id', ruleId);
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER).lt('jubelio_order_id', ORDER + 2); // newer sales would supersede
    await sync([sale(2, HO_CONTACT, 7, 'Serum HO'), sale(3, SHOP_CONTACT, 7, 'Serum Toko')]);
    const t = (await ba.rpc('tasks_today')).data;
    const ruleFor = (cid: string) => t.rules.filter((r: any) => r.customer_id === cid && r.rule_id === ruleId);
    expect(ruleFor(shop)).toHaveLength(1);
    expect(ruleFor(ho)).toEqual([]);
    expect(t.birthdays.map((b: any) => b.customer_id)).toContain(ho);
  });

  it('"Cek kulit, belum belanja": a normal customer is listed, an HO customer is not', async () => {
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER).lt('jubelio_order_id', ORDER + 10); // no order since the check
    await svc.from('followups').delete().in('customer_id', [ho, shop]); // no follow-up since the check either
    for (const [cid, n] of [[ho, 'Hana'], [shop, 'Toko']]) { // a skin check 30 days ago → a sales opportunity
      await svc.from('skin_analyses').insert({ customer_id: cid, link_status: 'linked', status: 'verified', consent_confirmed: true,
        consent_at: new Date().toISOString(), measured_at: wib(-30), linevu_name: `${n} ${run}`, file_hash: `ho-${run}-${n}` });
    }
    const t = (await ba.rpc('tasks_today')).data;
    const opp = t.opportunities.map((o: any) => o.customer_id);
    expect(opp).toContain(shop);
    expect(opp).not.toContain(ho);
  });
});
