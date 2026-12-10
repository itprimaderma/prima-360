// Sprint 5 (database side): skin-check rules (A2), product usage notes (A3), follow-up activity per BA (B4),
// public QR customer form + consent (C5), "data lengkap" and the "Lengkapi data member" task (C6).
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
const PHONE = `62817${tail}`, NEWPHONE = `62816${tail}`;
const SALESMAN = 9_550_000 + (Date.now() % 100_000);
const ORDER = 9_650_000_000 + (Date.now() % 1_000_000) * 10;
const ITEM = 9_850_000_000 + (Date.now() % 1_000_000);
const DAY = 86_400_000;
const wib = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * DAY).toISOString().slice(0, 10);
let svc: SupabaseClient, anon: SupabaseClient;
const u = {} as Record<Role, { id: string; c: SupabaseClient }>;
let cust = '', product = '', analysis = '', token = '';

async function makeUser(role: Role) {
  const username = `${role.replace('_', '')}_f_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  await svc.from('profiles').insert({ id: data.user.id, username, role, full_name: `Uji ${role}` });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  u[role] = { id: data.user.id, c };
}

describe.skipIf(!URL_)('Sprint 5: skin rules, usage notes, activity, QR form, complete data (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    anon = createClient(URL_!, ANON!, opts);
    for (const r of ['ba', 'supervisor', 'admin'] as Role[]) await makeUser(r);
    await svc.from('jubelio_salesmen').insert({ salesman_id: SALESMAN, name: `BA F ${run}`, profile_id: u.ba.id });
    cust = (await svc.from('customers').insert({ display_name: `Form ${run}`, phone_normalized: PHONE, phone_status: 'valid', has_jubelio: true }).select('id').single()).data!.id;
    product = (await svc.from('products').insert({ jubelio_item_id: ITEM, name: `Krim F ${run}`, usage_note: 'oles tipis malam hari' }).select('id').single()).data!.id;
    // a store purchase 7 days ago (H+7 today) and a skin check 42 days ago (re-check rule today)
    const { data: o } = await svc.from('orders').insert({ jubelio_order_id: ORDER, customer_id: cust, channel: 'pos', order_no: `F-${run}`,
      ordered_at: new Date(Date.now() - 7 * DAY).toISOString(), status: 'COMPLETED', grand_total: 90_000, salesman_id: SALESMAN, payment_methods: ['QRIS'] }).select('id').single();
    await svc.from('order_items').insert({ order_id: o!.id, product_id: product, product_name: `Krim F ${run}`, qty: 1, unit_price: 90_000, is_free_gift: false });
    const { data: a, error } = await svc.from('skin_analyses').insert({ customer_id: cust, measured_at: wib(-42), status: 'verified', consent_confirmed: true, consent_at: new Date().toISOString(), file_hash: `f-${run}`,
      link_status: 'linked', linevu_name: `Form ${run}` }).select('id').single();
    if (error) throw error;
    analysis = a!.id;
    await svc.from('followup_rules').update({ is_active: true }).in('name', ['Tanya kabar setelah belanja', 'Ajakan cek kulit ulang']);
    token = (await u.ba.c.rpc('qr_form_token')).data;
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('customer_submissions').delete().in('phone_normalized', [PHONE, NEWPHONE]);
    await svc.from('followups').delete().eq('customer_id', cust);
    await svc.from('orders').delete().eq('jubelio_order_id', ORDER);
    await svc.from('skin_analyses').delete().eq('id', analysis);
    await svc.from('customers').delete().eq('id', cust);
    await svc.from('products').delete().eq('id', product);
    await svc.from('jubelio_salesmen').delete().eq('salesman_id', SALESMAN);
    for (const x of Object.values(u)) { await svc.from('audit_logs').delete().eq('user_id', x.id); await svc.auth.admin.deleteUser(x.id); }
  });

  it('A2/A3: H+7 brings the usage note, the skin re-check rule fires from the last check', async () => {
    const t = (await u.ba.c.rpc('tasks_today', { p_mine: true })).data;
    const mine = t.rules.filter((r: any) => r.customer_id === cust);
    const buy = mine.find((r: any) => r.trigger === 'purchase');
    expect(buy).toMatchObject({ product: `Krim F ${run}`, usage: `Krim F ${run}: oles tipis malam hari` });
    const skin = mine.find((r: any) => r.trigger === 'skin_check');
    expect(skin).toMatchObject({ rule_name: 'Ajakan cek kulit ulang', analysis_id: analysis, order_id: null });
    // acting on it removes it
    expect((await u.ba.c.from('followups').insert({ customer_id: cust, planned_date: wib(0), kind: 'rule', followup_rule_id: skin.rule_id, source_analysis_id: analysis })).error).toBeNull();
    const after = (await u.ba.c.rpc('tasks_today', { p_mine: true })).data.rules.filter((r: any) => r.customer_id === cust && r.trigger === 'skin_check');
    expect(after).toEqual([]);
  });

  it('A3: only admins edit usage notes, and the product sync keeps them', async () => {
    await u.ba.c.from('products').update({ usage_note: 'ubah BA' }).eq('id', product);
    expect((await svc.from('products').select('usage_note').eq('id', product).single()).data!.usage_note).toBe('oles tipis malam hari');
    expect((await u.admin.c.from('products').update({ usage_note: 'pagi dan malam' }).eq('id', product)).error).toBeNull();
    await svc.rpc('sync_upsert_products', { rows: [{ jubelio_item_id: ITEM, sku: 'KF1', name: `Krim F ${run} (baru)` }] });
    expect((await svc.from('products').select('name, usage_note').eq('id', product).single()).data).toEqual({ name: `Krim F ${run} (baru)`, usage_note: 'pagi dan malam' });
  });

  it('C5: public form — token, honeypot, phone check, rate limit, match to the customer', async () => {
    expect((await anon.rpc('submit_customer_form', { p_token: 'salah', p_name: 'Uji', p_phone: '0817' + tail })).error?.code).toBe('42501');
    expect((await anon.rpc('submit_customer_form', { p_token: token, p_name: 'Uji', p_phone: '12345' })).error?.code).toBe('22023');
    expect((await anon.rpc('submit_customer_form', { p_token: token, p_name: 'Bot', p_phone: '0817' + tail, p_website: 'spam' })).error).toBeNull();
    expect((await svc.from('customer_submissions').select('id').eq('full_name', 'Bot')).data).toEqual([]); // silently dropped
    const ok = await anon.rpc('submit_customer_form', { p_token: token, p_name: `Form ${run}`, p_phone: `0817${tail}`, p_birth_date: '1995-02-18', p_gender: 'female', p_consent: true });
    expect(ok.error).toBeNull();
    const s = (await svc.from('customer_submissions').select('id, customer_id, status, wa_consent').eq('phone_normalized', PHONE).single()).data!;
    expect(s).toMatchObject({ customer_id: cust, status: 'pending', wa_consent: true });
    await anon.rpc('submit_customer_form', { p_token: token, p_name: 'x2', p_phone: `0817${tail}` });
    await anon.rpc('submit_customer_form', { p_token: token, p_name: 'x3', p_phone: `0817${tail}` });
    expect((await anon.rpc('submit_customer_form', { p_token: token, p_name: 'x4', p_phone: `0817${tail}` })).error?.code).toBe('54000');
    // anyone outside staff sees nothing
    expect((await anon.from('customer_submissions').select('id')).data ?? []).toEqual([]);
  });

  it('C5: staff tick it off; consent lands on the customer; only admins issue a new QR code', async () => {
    const s = (await svc.from('customer_submissions').select('id').eq('phone_normalized', PHONE).eq('full_name', `Form ${run}`).single()).data!;
    expect((await anon.rpc('handle_submission', { p_id: s.id, p_status: 'done' })).error).not.toBeNull();
    expect((await u.ba.c.rpc('handle_submission', { p_id: s.id, p_status: 'done' })).error).toBeNull();
    expect((await svc.from('customers').select('wa_consent_at').eq('id', cust).single()).data!.wa_consent_at).not.toBeNull();
    expect((await u.ba.c.rpc('rotate_qr_form_token')).error?.code).toBe('42501');
    const fresh = (await u.admin.c.rpc('rotate_qr_form_token')).data;
    expect(fresh).not.toBe(token);
    expect((await anon.rpc('submit_customer_form', { p_token: token, p_name: 'lama', p_phone: `0816${tail}` })).error?.code).toBe('42501');
    token = fresh;
  });

  it('C5: staff may record consent in person, but not other fields', async () => {
    expect((await u.ba.c.from('customers').update({ wa_consent_at: null }).eq('id', cust)).error).toBeNull();
    expect((await u.ba.c.from('customers').update({ birth_date: '2000-01-01' }).eq('id', cust)).error?.code).toBe('42501');
  });

  it('C6: data lengkap, list filter and the "Lengkapi data member" task', async () => {
    const t = (await u.ba.c.rpc('tasks_today', { p_mine: true })).data;
    expect(t.incomplete.find((x: any) => x.customer_id === cust)).toBeUndefined(); // a form came in during the last 30 days
    await svc.from('customer_submissions').delete().eq('phone_normalized', PHONE);
    const t2 = (await u.ba.c.rpc('tasks_today', { p_mine: true })).data;
    expect(t2.incomplete.find((x: any) => x.customer_id === cust)).toMatchObject({ missing: ['birth_date', 'gender'] });
    const ids = async (complete: boolean) => ((await u.ba.c.rpc('customer_search', { p_q: `Form ${run}`, p_complete: complete })).data ?? []).map((r: any) => r.id);
    expect(await ids(false)).toEqual([cust]);
    await svc.from('customers').update({ birth_date: '1995-02-18', gender: 'female' }).eq('id', cust);
    expect(await ids(true)).toEqual([cust]);
    expect((await u.ba.c.rpc('customer_detail', { p_id: cust })).data.customer.data_complete).toBe(true);
    expect((await u.ba.c.rpc('tasks_today', { p_mine: true })).data.incomplete.find((x: any) => x.customer_id === cust)).toBeUndefined();
  });

  it('B4: follow-up activity per BA for supervisors, not BAs', async () => {
    expect((await u.ba.c.rpc('followup_activity', { p_from: wib(-1), p_to: wib(0) })).error?.code).toBe('42501');
    const { data, error } = await u.supervisor.c.rpc('followup_activity', { p_from: wib(-1), p_to: wib(0) });
    expect(error).toBeNull();
    expect(data.find((r: any) => r.user_id === u.ba.id)).toMatchObject({ name: 'Uji ba', created: 1, sent: 0 });
  });
});
