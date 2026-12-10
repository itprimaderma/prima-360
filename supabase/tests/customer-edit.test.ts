// Edit a customer on the profile (owner's decision, 10 Dec 2026): BA and up may change name, phone, gender, birth date,
// email and address through update_customer_profile. Fields edited in Prima 360 are not overwritten by the Jubelio sync,
// which still fills fields nobody edited. Fictional data only.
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
const P1 = `62817${tail}`, P2 = `62818${tail}`, P3 = `62819${tail}`;
const CONTACT = 9_870_000 + (Date.now() % 100_000);
let svc: SupabaseClient, ba: SupabaseClient, dev: SupabaseClient;
const users: string[] = [];
let cid = '', other = '';

async function login(role: string): Promise<SupabaseClient> {
  const username = `${role}_edit_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  await svc.from('profiles').insert({ id: data.user.id, username, role, full_name: `Uji ${role}` });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  return c;
}
const contact = (over: object = {}) => ({
  jubelio_contact_id: CONTACT, name: `Dewi Jubelio ${run}`, phone_raw: P1, phone_normalized: P1, phone_status: 'valid',
  email: 'dewi.jubelio@contoh.test', address_text: 'Alamat dari Jubelio', category: 'Primaderma Center', ...over,
});
const row = async () => (await svc.from('customers').select('display_name, phone_normalized, phone_status, gender, birth_date, email, address_text, edited_fields').eq('id', cid).single()).data!;

describe.skipIf(!URL_)('Customer edit on the profile (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    ba = await login('ba');
    dev = await login('developer');
    const { error } = await svc.rpc('sync_upsert_contacts', { rows: [contact({ email: null, address_text: null })] });
    if (error) throw error;
    cid = (await svc.from('jubelio_contacts').select('customer_id').eq('jubelio_contact_id', CONTACT).single()).data!.customer_id;
    other = (await svc.from('customers').insert({ display_name: `Lain ${run}`, phone_normalized: P3, phone_status: 'valid' }).select('id').single()).data!.id;
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('audit_logs').delete().in('user_id', users);
    await svc.from('jubelio_contacts').delete().eq('jubelio_contact_id', CONTACT);
    await svc.from('customers').delete().in('phone_normalized', [P1, P2, P3]);
    if (cid) await svc.from('customers').delete().eq('id', cid);
    for (const id of users) { await svc.from('profiles').delete().eq('id', id); await svc.auth.admin.deleteUser(id); }
  });

  it('a developer and anonymous visitors cannot edit', async () => {
    const d = await dev.rpc('update_customer_profile', { p_id: cid, p: { display_name: 'X' } });
    expect(d.error?.code).toBe('42501');
    const a = await createClient(URL_!, ANON!, opts).rpc('update_customer_profile', { p_id: cid, p: { display_name: 'X' } });
    expect(a.error).toBeTruthy();
    expect((await row()).display_name).toBe(`Dewi Jubelio ${run}`);
  });

  it('BA cannot change the table directly (only through the function)', async () => {
    await ba.from('customers').update({ display_name: 'Langsung' }).eq('id', cid);
    expect((await row()).display_name).toBe(`Dewi Jubelio ${run}`);
  });

  it('wrong values are refused with the field name as hint', async () => {
    const cases: [object, string][] = [
      [{ display_name: '  ' }, 'display_name'], [{ phone: '0812' }, 'phone'], [{ gender: 'x' }, 'gender'],
      [{ birth_date: '2999-01-01' }, 'birth_date'], [{ birth_date: 'kemarin' }, 'birth_date'], [{ email: 'bukan-email' }, 'email'],
      [{ address_text: 'a'.repeat(501) }, 'address_text'], [{ notes: 'x' }, 'notes'],
    ];
    for (const [p, hint] of cases) {
      const { error } = await ba.rpc('update_customer_profile', { p_id: cid, p });
      expect(error?.hint, JSON.stringify(p)).toBe(hint);
    }
  });

  it('a phone used by another customer is refused', async () => {
    const { error } = await ba.rpc('update_customer_profile', { p_id: cid, p: { phone: P3 } });
    expect(error?.code).toBe('23505');
    expect(error?.hint).toBe('phone');
    expect(error?.details).toBe(other);
  });

  it('BA edits every field; the change and an audit entry (field names only) are recorded', async () => {
    const p = { display_name: `Dewi Edit ${run}`, phone: P2, gender: 'female', birth_date: '1991-03-04', email: ' Dewi@Contoh.Test ', address_text: 'Jl. Melati 2' };
    const { data, error } = await ba.rpc('update_customer_profile', { p_id: cid, p });
    expect(error).toBeNull();
    expect((data as { changed: string[] }).changed.sort()).toEqual(['address_text', 'birth_date', 'display_name', 'email', 'gender', 'phone']);
    expect(await row()).toEqual({
      display_name: `Dewi Edit ${run}`, phone_normalized: P2, phone_status: 'valid', gender: 'female', birth_date: '1991-03-04',
      email: 'dewi@contoh.test', address_text: 'Jl. Melati 2', edited_fields: ['address_text', 'birth_date', 'display_name', 'email', 'gender', 'phone'],
    });
    const audit = (await svc.from('audit_logs').select('action, meta').eq('entity_id', cid).eq('action', 'customer_edit')).data!;
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0].meta)).not.toContain('Melati'); // names of fields, never the values
    const again = await ba.rpc('update_customer_profile', { p_id: cid, p });
    expect((again.data as { changed: string[] }).changed).toEqual([]);
  });

  it('the Jubelio sync keeps edited fields and creates no second customer for the old number', async () => {
    const before = await svc.from('customers').select('id', { count: 'exact', head: true }).eq('phone_normalized', P1);
    expect(before.count).toBe(0);
    const { error } = await svc.rpc('sync_upsert_contacts', { rows: [contact({ name: `Dewi Jubelio Baru ${run}` })] });
    expect(error).toBeNull();
    const d = await svc.rpc('sync_contact_details', { rows: [{ jubelio_contact_id: CONTACT, registered_at: null, birth_date: '1980-01-01', gender: 'male', is_loyalty_member: false, failed: false }] });
    expect(d.error).toBeNull();
    const r = await row();
    expect(r).toMatchObject({ display_name: `Dewi Edit ${run}`, phone_normalized: P2, gender: 'female', birth_date: '1991-03-04', email: 'dewi@contoh.test', address_text: 'Jl. Melati 2' });
    const after = await svc.from('customers').select('id', { count: 'exact', head: true }).eq('phone_normalized', P1);
    expect(after.count).toBe(0);
    expect((await svc.from('jubelio_contacts').select('customer_id').eq('jubelio_contact_id', CONTACT).single()).data!.customer_id).toBe(cid);
  });

  it('fields nobody edited are still filled by the sync', async () => {
    const fresh = (await svc.from('customers').insert({ display_name: `Kosong ${run}`, phone_normalized: P1, phone_status: 'valid' }).select('id').single()).data!.id;
    await ba.rpc('update_customer_profile', { p_id: fresh, p: { display_name: `Kosong Edit ${run}` } });
    await svc.rpc('sync_upsert_contacts', { rows: [contact({ jubelio_contact_id: CONTACT + 1, name: `Nama Jubelio ${run}` })] });
    await svc.rpc('sync_contact_details', { rows: [{ jubelio_contact_id: CONTACT + 1, registered_at: null, birth_date: '1985-05-05', gender: 'female', is_loyalty_member: false, failed: false }] });
    const r = (await svc.from('customers').select('display_name, email, address_text, birth_date, gender').eq('id', fresh).single()).data!;
    expect(r).toEqual({ display_name: `Kosong Edit ${run}`, email: 'dewi.jubelio@contoh.test', address_text: 'Alamat dari Jubelio', birth_date: '1985-05-05', gender: 'female' });
    await svc.from('jubelio_contacts').delete().eq('jubelio_contact_id', CONTACT + 1);
  });
});
