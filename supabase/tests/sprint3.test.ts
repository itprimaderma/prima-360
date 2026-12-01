// Sprint 3 (database side): merge / undo merge (FR-M3) incl. the sync not re-creating a merged customer,
// CSV export audit (admin only), client error log (RLS), possible duplicates in data quality.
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
const tail = String(Date.now() % 10_000_000).padStart(7, '0');
const P1 = `62819${tail}`, P2 = `62818${tail}`;
const CONTACT = 9_710_000 + (Date.now() % 100_000);
const ORDER = 9_720_000_000 + (Date.now() % 1_000_000) * 10;
let svc: SupabaseClient, admin: SupabaseClient, ba: SupabaseClient, dev: SupabaseClient;
const users: Record<string, string> = {};
let A = '', B = '', mergeId = '';
const extra: string[] = [];

async function makeUser(role: 'admin' | 'ba' | 'developer') {
  const username = `${role.slice(0, 3)}_s3_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  users[role] = data.user.id;
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  return c;
}
const contactRow = (id: number, name: string, phone: string) => ({
  jubelio_contact_id: id, name, phone_raw: phone, phone_normalized: phone, phone_status: 'valid', email: null, address_text: null, category: 'Primaderma Center',
});

describe.skipIf(!URL_)('Sprint 3: merge, export audit, client errors (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    admin = await makeUser('admin');
    ba = await makeUser('ba');
    dev = await makeUser('developer');
    // two Jubelio contacts of the same person with different numbers → two customers via the real sync function
    const { error } = await svc.rpc('sync_upsert_contacts', { rows: [contactRow(CONTACT, `Rina Uji ${run}`, P1), contactRow(CONTACT + 1, `Rina U ${run}`, P2)] });
    if (error) throw error;
    A = (await svc.from('customers').select('id').eq('phone_normalized', P1).single()).data!.id;
    B = (await svc.from('customers').select('id').eq('phone_normalized', P2).single()).data!.id;
    await svc.from('customers').update({ birth_date: '1991-02-03', notes: 'catatan B' }).eq('id', B);
    const { error: e2 } = await svc.from('orders').insert([
      { jubelio_order_id: ORDER, customer_id: A, channel: 'pos', order_no: `S3-${run}-1`, ordered_at: new Date().toISOString(), status: 'COMPLETED', grand_total: 50_000 },
      { jubelio_order_id: ORDER + 1, customer_id: B, channel: 'pos', order_no: `S3-${run}-2`, ordered_at: new Date().toISOString(), status: 'COMPLETED', grand_total: 70_000 },
    ]);
    if (e2) throw e2;
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER).lt('jubelio_order_id', ORDER + 10);
    await svc.from('jubelio_contacts').delete().in('jubelio_contact_id', [CONTACT, CONTACT + 1]);
    await svc.from('customer_merges').delete().in('into_customer_id', [A, B]);
    await svc.from('customers').delete().in('id', [A, B, ...extra]);
    await svc.from('client_errors').delete().in('user_id', Object.values(users));
    await svc.from('audit_logs').delete().in('user_id', Object.values(users));
    for (const id of Object.values(users)) await svc.auth.admin.deleteUser(id);
  });

  it('only supervisors and up may merge, and not a customer with itself', async () => {
    expect((await dev.rpc('merge_customers', { p_from: B, p_into: A })).error?.code).toBe('42501');
    expect((await ba.rpc('merge_customers', { p_from: B, p_into: A })).error?.code).toBe('42501'); // roles, Dec 2026
    expect((await admin.rpc('merge_customers', { p_from: A, p_into: A })).error?.code).toBe('22023');
  });

  it('merge moves orders and contacts, fills empty fields, keeps the keeper\'s number', async () => {
    const { data, error } = await admin.rpc('merge_customers', { p_from: B, p_into: A });
    expect(error).toBeNull();
    mergeId = data.merge_id;
    expect(data).toMatchObject({ into: A, orders: 1, contacts: 1 });
    expect((await svc.from('customers').select('id').eq('id', B)).data).toEqual([]);
    const a = (await svc.from('customers').select('phone_normalized, birth_date, notes').eq('id', A).single()).data!;
    expect(a).toEqual({ phone_normalized: P1, birth_date: '1991-02-03', notes: 'catatan B' });
    expect((await svc.from('orders').select('customer_id').eq('jubelio_order_id', ORDER + 1).single()).data!.customer_id).toBe(A);
    expect((await svc.from('jubelio_contacts').select('customer_id').eq('jubelio_contact_id', CONTACT + 1).single()).data!.customer_id).toBe(A);
    const audit = await svc.from('audit_logs').select('action').eq('entity', 'customer_merges').eq('entity_id', mergeId);
    expect(audit.data!.map((r) => r.action)).toContain('insert');
  });

  it('the next sync keeps the merge: no new customer for the merged contact\'s number', async () => {
    const { error } = await svc.rpc('sync_upsert_contacts', { rows: [contactRow(CONTACT + 1, `Rina U ${run} (ubah)`, P2)] });
    expect(error).toBeNull();
    expect((await svc.from('customers').select('id').eq('phone_normalized', P2)).data).toEqual([]);
    expect((await svc.from('jubelio_contacts').select('customer_id').eq('jubelio_contact_id', CONTACT + 1).single()).data!.customer_id).toBe(A);
  });

  it('undo restores the second customer with its id, data and orders', async () => {
    expect((await ba.rpc('unmerge_customers', { p_merge_id: mergeId })).error?.code).toBe('42501');
    const { data, error } = await admin.rpc('unmerge_customers', { p_merge_id: mergeId });
    expect(error).toBeNull();
    expect(data).toBe(B);
    const b = (await svc.from('customers').select('phone_normalized, birth_date').eq('id', B).single()).data!;
    expect(b).toEqual({ phone_normalized: P2, birth_date: '1991-02-03' });
    const a = (await svc.from('customers').select('birth_date, notes').eq('id', A).single()).data!;
    expect(a).toEqual({ birth_date: null, notes: null });
    expect((await svc.from('orders').select('customer_id').eq('jubelio_order_id', ORDER + 1).single()).data!.customer_id).toBe(B);
    expect((await svc.from('jubelio_contacts').select('customer_id').eq('jubelio_contact_id', CONTACT + 1).single()).data!.customer_id).toBe(B);
    expect((await svc.from('customer_merges').select('undone_at').eq('id', mergeId).single()).data!.undone_at).not.toBeNull();
    expect((await admin.rpc('unmerge_customers', { p_merge_id: mergeId })).error?.code).toBe('P0002');
  });

  it('a missing-number customer takes the number when merged into', async () => {
    const { data: c } = await svc.from('customers').insert({ display_name: `LineVu Uji ${run}`, phone_status: 'missing', has_linevu: true }).select('id').single();
    extra.push(c!.id);
    const { error } = await admin.rpc('merge_customers', { p_from: B, p_into: c!.id });
    expect(error).toBeNull();
    const x = (await svc.from('customers').select('phone_normalized, phone_status, has_jubelio, has_linevu').eq('id', c!.id).single()).data!;
    expect(x).toEqual({ phone_normalized: P2, phone_status: 'valid', has_jubelio: true, has_linevu: true });
  });

  it('CSV export is admin only and audited', async () => {
    expect((await ba.rpc('log_export', { p_rows: 5, p_filters: {} })).error?.code).toBe('42501');
    expect((await admin.rpc('log_export', { p_rows: 12, p_filters: { segmen: 'store' } })).error).toBeNull();
    const { data } = await admin.from('audit_logs').select('action, meta').eq('user_id', users.admin).eq('action', 'export');
    expect(data).toEqual([{ action: 'export', meta: { rows: 12, filters: { segmen: 'store' } } }]);
  });

  it('client errors: anyone signed in writes their own; only admin/developer read', async () => {
    expect((await ba.from('client_errors').insert({ message: `Uji error ${run}`, url: '/tugas', app_version: 'uji' })).error).toBeNull();
    expect((await ba.from('client_errors').insert({ message: 'palsu', user_id: users.admin })).error).not.toBeNull();
    const anon = createClient(URL_!, ANON!, opts);
    expect((await anon.from('client_errors').insert({ message: 'anon' })).error).not.toBeNull();
    expect((await ba.from('client_errors').select('id')).data).toEqual([]);
    for (const reader of [admin, dev]) {
      const { data } = await reader.from('client_errors').select('user_id, message').eq('message', `Uji error ${run}`);
      expect(data).toEqual([{ user_id: users.ba, message: `Uji error ${run}` }]);
    }
  });

  it('data quality lists possible duplicates for admins', async () => {
    const { data, error } = await admin.rpc('data_quality', { p_limit: 5 });
    expect(error).toBeNull();
    expect(typeof data.counts.possible_duplicates).toBe('number');
    for (const d of data.items.possible_duplicates ?? []) {
      expect(d.a.id).not.toBe(d.b.id);
      expect(d.similarity).toBeGreaterThanOrEqual(0.8);
    }
  });
});
