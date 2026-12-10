// M5 (database side): follow-up status flow with who/when (FR-F4), do-not-contact (FR-F6), templates (FR-F2),
// dashboard_stats (§6.7), storage_stats (FR-X2) and erasure (FR-X3) incl. "never re-imported by the sync".
// Fictional data; runs against the local stack.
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
const CONTACT = 9_800_000 + (Date.now() % 100_000);
const ORDER = 9_800_000_000 + (Date.now() % 1_000_000);
let svc: SupabaseClient, admin: SupabaseClient, ba: SupabaseClient, dev: SupabaseClient;
const users: Record<string, string> = {};
let cust = '', quiet = '';

async function makeUser(role: 'super_admin' | 'admin' | 'ba' | 'developer') {
  const username = `${role}_fu_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  users[role] = data.user.id;
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  return c;
}
const daysAgo = (n: number) => new Date(Date.now() + 7 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!URL_)('follow-ups, dashboard, storage, erasure (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    admin = await makeUser('super_admin'); // erasure is super admin only (roles, Dec 2026)
    ba = await makeUser('ba');
    dev = await makeUser('developer');
    const { data: c } = await svc.from('customers').insert({ display_name: `Fu Uji ${run}`, phone_normalized: `62857${String(Date.now()).slice(-8)}`, phone_status: 'valid', has_jubelio: true, has_linevu: true }).select('id').single();
    cust = c!.id;
    const { data: q } = await svc.from('customers').insert({ display_name: `Diam Uji ${run}`, phone_status: 'missing', has_linevu: true, do_not_contact: true }).select('id').single();
    quiet = q!.id;
    // skin check 30 days ago, no order since → sales opportunity (FR-D4)
    await svc.from('skin_analyses').insert({ customer_id: cust, link_status: 'linked', status: 'verified', consent_confirmed: true, consent_at: new Date().toISOString(), measured_at: daysAgo(30), linevu_name: `Fu Uji ${run}`, file_hash: `fu-${run}` });
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('orders').delete().eq('jubelio_order_id', ORDER);
    await svc.from('jubelio_contacts').delete().eq('jubelio_contact_id', CONTACT);
    await svc.from('erased_contacts').delete().eq('jubelio_contact_id', CONTACT);
    await svc.from('customers').delete().in('id', [cust, quiet]);
    for (const id of Object.values(users)) await svc.auth.admin.deleteUser(id);
  });

  it('starter templates exist', async () => {
    const { data } = await ba.from('message_templates').select('name').eq('is_active', true);
    expect(data!.length).toBeGreaterThanOrEqual(4);
  });

  it('status flow is stamped with who and when, and audited (FR-F4)', async () => {
    const { data: f, error } = await ba.from('followups').insert({ customer_id: cust, planned_date: daysAgo(0), product_text: 'Serum', message_text: 'Halo' }).select('id, created_by, status').single();
    expect(error).toBeNull();
    expect(f).toMatchObject({ created_by: users.ba, status: 'planned' });

    const skip = await ba.from('followups').update({ status: 'replied' }).eq('id', f!.id);
    expect(skip.error?.message).toContain('tidak bisa diubah');

    await ba.from('followups').update({ status: 'sent' }).eq('id', f!.id);
    await ba.from('followups').update({ status: 'replied' }).eq('id', f!.id);
    await ba.from('followups').update({ status: 'bought', outcome_note: 'beli 2' }).eq('id', f!.id);
    const { data: done } = await ba.from('followups').select('status, sent_at, replied_at, closed_at, updated_by').eq('id', f!.id).single();
    expect(done).toMatchObject({ status: 'bought', updated_by: users.ba });
    expect(done!.sent_at && done!.replied_at && done!.closed_at).toBeTruthy();
    const back = await ba.from('followups').update({ status: 'planned' }).eq('id', f!.id);
    expect(back.error).not.toBeNull();

    const { data: audit } = await svc.from('audit_logs').select('user_id, meta').eq('action', 'followup_status').eq('entity_id', f!.id).order('at');
    expect(audit!.map((a) => a.meta.to)).toEqual(['sent', 'replied', 'bought']);
    expect(audit![0].user_id).toBe(users.ba);
  });

  it('a "jangan dihubungi" customer cannot be marked sent (FR-F6); developers cannot write', async () => {
    const { data: f } = await ba.from('followups').insert({ customer_id: quiet, planned_date: daysAgo(-3) }).select('id').single();
    const sent = await ba.from('followups').update({ status: 'sent' }).eq('id', f!.id);
    expect(sent.error?.message).toContain('jangan dihubungi');
    const devInsert = await dev.from('followups').insert({ customer_id: cust, planned_date: daysAgo(0) });
    expect(devInsert.error).not.toBeNull();
  });

  it('dashboard_stats: follow-ups today, opportunities, masked phones for developers', async () => {
    await ba.from('followups').insert({ customer_id: cust, planned_date: daysAgo(0), product_text: 'Toner' });
    await ba.from('followups').insert({ customer_id: cust, planned_date: daysAgo(2), product_text: 'Krim' });
    const { data, error } = await ba.rpc('dashboard_stats', { p_months: 6, p_days: 14 });
    expect(error).toBeNull();
    expect(data.followups.today).toBeGreaterThanOrEqual(1);
    expect(data.followups.overdue).toBeGreaterThanOrEqual(1);
    const opp = data.opportunities.items.find((o: any) => o.customer_id === cust);
    expect(opp).toMatchObject({ measured_at: daysAgo(30) });
    expect(opp.phone).toMatch(/^62857/);
    expect(Object.keys(data)).toEqual(expect.arrayContaining(['customers', 'sales', 'repeat', 'skin_types', 'problems', 'review_queue']));

    const { data: d60 } = await ba.rpc('dashboard_stats', { p_days: 60 });
    expect(d60.opportunities.items.some((o: any) => o.customer_id === cust)).toBe(false);
    const { data: forDev } = await dev.rpc('dashboard_stats', {});
    expect(forDev.opportunities.items.find((o: any) => o.customer_id === cust)?.phone).toMatch(/\*/);
  });

  it('storage_stats is for admin/developer only', async () => {
    expect((await dev.rpc('storage_stats')).data).toMatchObject({ limit_bytes: 1073741824 });
    expect((await ba.rpc('storage_stats')).data).toBeNull();
  });

  it('erasure: super admin only; contacts are never re-imported, orders stay anonymous (FR-X3)', async () => {
    // give the customer a Jubelio contact and an order, as the sync would
    await svc.from('jubelio_contacts').insert({ jubelio_contact_id: CONTACT, customer_id: cust, name: `Fu Uji ${run}`, phone_status: 'missing' });
    await svc.from('orders').insert({ jubelio_order_id: ORDER, customer_id: cust, jubelio_contact_id: CONTACT, channel: 'pos', order_no: `FU-${run}`, ordered_at: new Date().toISOString(), status: 'COMPLETED', grand_total: 1000 });

    expect((await ba.rpc('erase_customer', { p_id: cust })).error?.code).toBe('42501');
    const { data, error } = await admin.rpc('erase_customer', { p_id: cust });
    expect(error).toBeNull();
    expect(data).toEqual({ contacts: 1, orders_anonymised: 1, analyses: 1 });

    expect((await svc.from('customers').select('id').eq('id', cust)).data).toEqual([]);
    expect((await svc.from('skin_analyses').select('id').eq('file_hash', `fu-${run}`)).data).toEqual([]);
    expect((await svc.from('followups').select('id').eq('customer_id', cust)).data).toEqual([]);
    expect((await svc.from('orders').select('customer_id').eq('jubelio_order_id', ORDER).single()).data).toEqual({ customer_id: null });
    const { data: audit } = await svc.from('audit_logs').select('action, meta').eq('entity_id', cust);
    expect(JSON.stringify(audit)).not.toContain(`Fu Uji ${run}`); // no personal data left in the audit trail

    // the next sync sees the same contact again → not imported, no customer re-created
    const { data: res } = await svc.rpc('sync_upsert_contacts', { rows: [{ jubelio_contact_id: CONTACT, name: `Fu Uji ${run}`, phone_raw: null, phone_normalized: null, phone_status: 'missing', email: null, address_text: null, category: null }] });
    expect(res).toMatchObject({ new: 0, customers_new: 0 });
    expect((await svc.from('jubelio_contacts').select('id').eq('jubelio_contact_id', CONTACT)).data).toEqual([]);
    expect((await svc.from('customers').select('id').ilike('display_name', `Fu Uji ${run}`)).data).toEqual([]);
  });
});
