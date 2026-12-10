// LineVu import (database side, spec docs/fitur-linevu-import §5–§7, §9): save with consent timestamp, phone-first
// customer linking, duplicate PDF → 409 with the old id, server-side validation, photos must already be stored,
// no direct table writes, admin delete returning photo paths, review queue for shared numbers, the list (one row per
// customer) and photo access (signed URLs only). Fictional data only.
// Runs against the local stack; skipped when it is not running.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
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

const run = Date.now().toString(36).replace(/\d/g, ''); // letters only (digits would look like a phone search)
const PW = 'rahasia-uji-123';
const tail = String(Date.now()).slice(-8);
const PHONE = `62812${tail}`; // fictional, unique per run: belongs to the Jubelio customer below
const NEW_PHONE = `62813${tail}`; // fictional: nobody has it yet
const METRICS = ['pores', 'wrinkles', 'hidden_wrinkles', 'pigmentation', 'melanin', 'red', 'brown', 'sebum', 'porphyrin', 'skin_tone', 'radiance'];
const WEBP_1PX = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64');

let svc: SupabaseClient, ba: SupabaseClient, admin: SupabaseClient, dev: SupabaseClient;
const userIds: string[] = [];
let jubelioCustomer: string;

async function makeUser(role: 'ba' | 'admin' | 'developer') {
  const username = `${role}_lv_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userIds.push(data.user.id);
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: PW });
  return c;
}

/** What the server function does before calling the RPC: 11 re-encoded photos stored as <id>/<uuid>.webp. */
async function storePhotos(id: string) {
  const paths = METRICS.map(() => `${id}/${randomUUID()}.webp`);
  for (const p of paths) {
    const { error } = await svc.storage.from('skin-photos').upload(p, WEBP_1PX, { contentType: 'image/webp' });
    if (error) throw error;
  }
  return paths;
}

async function analysis(over: Record<string, unknown> = {}, { photos = true } = {}) {
  const id = (over.id as string) ?? randomUUID();
  const paths = photos ? await storePhotos(id) : METRICS.map(() => `${id}/${randomUUID()}.webp`);
  return {
    id, file_hash: randomBytes(32).toString('hex'), consent_confirmed: true, phone_normalized: PHONE,
    customer_name: `Sinta Uji ${run}`, link_mode: 'auto', measured_at: '2026-11-20',
    linevu_name: `Sinta Uji ${run}`, linevu_gender: 'female', linevu_birth_date: '1990-01-15', skin_age: 31,
    redness_level: 2, acne_level: 1, skin_type: 'combination', moisture_total: 36, moisture_t_zone: 30, moisture_u_zone: 40,
    skin_tone_level: 3, dark_circle_level: 2,
    metrics: METRICS.map((metric, i) => ({
      metric, avg_value: 40, age_group_avg: 45, grade: metric === 'sebum' ? null : 'normal', level: metric === 'sebum' ? 3 : null,
      photo_path: paths[i],
    })),
    ...over,
  };
}
const withMetric = (a: any, metric: string, patch: Record<string, unknown>) =>
  ({ ...a, metrics: a.metrics.map((m: any) => (m.metric === metric ? { ...m, ...patch } : m)) });

describe.skipIf(!URL_)('LineVu import: database (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    ba = await makeUser('ba');
    admin = await makeUser('admin');
    dev = await makeUser('developer');
    // a Jubelio customer with a valid number and no birth date / gender
    const { data } = await svc.from('customers').insert({
      display_name: `Sinta Uji ${run}`, phone_normalized: PHONE, phone_status: 'valid', has_jubelio: true,
    }).select('id').single();
    jubelioCustomer = data!.id;
  });

  afterAll(async () => {
    if (!svc) return;
    const { data: rows } = await svc.from('skin_analyses').select('id').ilike('linevu_name', `%${run}%`);
    for (const { id } of rows ?? []) {
      const { data: objs } = await svc.storage.from('skin-photos').list(id);
      if (objs?.length) await svc.storage.from('skin-photos').remove(objs.map((o) => `${id}/${o.name}`));
    }
    await svc.from('skin_analyses').delete().ilike('linevu_name', `%${run}%`);
    await svc.from('customers').delete().ilike('display_name', `%${run}%`);
    for (const id of userIds) await svc.auth.admin.deleteUser(id);
  });

  it('candidates: same number + similar name is "strong"; a different name on that number is "check"', async () => {
    const { data, error } = await ba.rpc('skin_match_candidates', { p_name: `Sinta Uji ${run}`, p_phone: PHONE });
    expect(error).toBeNull();
    expect(data![0]).toMatchObject({ customer_id: jubelioCustomer, strength: 'strong', reason: 'phone_exact' });
    const other = await ba.rpc('skin_match_candidates', { p_name: 'Budi Santoso Zzz', p_phone: PHONE });
    expect(other.data![0]).toMatchObject({ customer_id: jubelioCustomer, strength: 'check' });
  });

  it('a known phone links to that customer; consent time and phone are stored; LineVu fills only empty fields', async () => {
    const a = await analysis();
    const { data, error } = await ba.rpc('save_skin_analysis', { p: a });
    expect(error).toBeNull();
    expect(data).toEqual({ id: a.id, customer_id: jubelioCustomer, customer_created: false });

    const { data: row } = await svc.from('skin_analyses')
      .select('status, link_status, consent_confirmed, consent_at, phone_normalized, verified_by, file_hash').eq('id', a.id).single();
    expect(row).toMatchObject({ status: 'verified', link_status: 'linked', consent_confirmed: true, phone_normalized: PHONE, file_hash: a.file_hash });
    expect(Date.now() - new Date(row!.consent_at!).getTime()).toBeLessThan(60_000);
    expect(row!.verified_by).toBe(userIds[0]);
    const { data: metrics } = await svc.from('skin_metrics').select('metric, photo_path').eq('analysis_id', a.id);
    expect(metrics).toHaveLength(11);
    expect((await svc.from('skin_metric_zones').select('zone_code').eq('analysis_id', a.id)).data).toEqual([]); // spec §7
    const { data: cust } = await svc.from('customers').select('has_linevu, gender, birth_date, display_name').eq('id', jubelioCustomer).single();
    expect(cust).toMatchObject({ has_linevu: true, gender: 'female', birth_date: '1990-01-15', display_name: `Sinta Uji ${run}` });
    const { data: audit } = await svc.from('audit_logs').select('action').eq('entity_id', a.id);
    expect(audit!.map((x) => x.action).sort()).toEqual(['skin_link', 'skin_upload']);
  });

  it('an unknown phone creates a new customer with that number and the typed name', async () => {
    const a = await analysis({ phone_normalized: NEW_PHONE, customer_name: `Rina Baru ${run}`, measured_at: '2026-11-24' });
    const { data, error } = await ba.rpc('save_skin_analysis', { p: a });
    expect(error).toBeNull();
    expect(data).toMatchObject({ id: a.id, customer_created: true });
    const { data: cust } = await svc.from('customers').select('display_name, phone_normalized, phone_status, has_linevu, has_jubelio')
      .eq('id', (data as any).customer_id).single();
    expect(cust).toEqual({ display_name: `Rina Baru ${run}`, phone_normalized: NEW_PHONE, phone_status: 'valid', has_linevu: true, has_jubelio: false });
  });

  it('a second check of the same customer on the same day is allowed (spec §8 only warns)', async () => {
    const { error } = await ba.rpc('save_skin_analysis', { p: await analysis() }); // 2026-11-20 again, another PDF
    expect(error).toBeNull();
  });

  it('the same PDF again is refused with 409 and the id of the stored analysis; nothing is left behind', async () => {
    const first = await analysis({ measured_at: '2026-11-21' });
    expect((await ba.rpc('save_skin_analysis', { p: first })).error).toBeNull();
    const again = await analysis({ file_hash: first.file_hash });
    const { error } = await ba.rpc('save_skin_analysis', { p: again });
    expect(error).toMatchObject({ code: 'PT409', message: 'Laporan PDF ini sudah pernah disimpan.', details: first.id });
    expect((await svc.from('skin_analyses').select('id').eq('id', again.id)).data).toEqual([]);
    expect((await svc.from('skin_metrics').select('metric').eq('analysis_id', again.id)).data).toEqual([]);
  });

  it.each([
    ['consent', (a: any) => ({ ...a, consent_confirmed: false }), 'Persetujuan'],
    ['file_hash', (a: any) => ({ ...a, file_hash: 'manual-123' }), 'SHA-256'],
    ['phone', (a: any) => ({ ...a, phone_normalized: '0812345' }), 'Nomor HP'],
    ['measured_at', (a: any) => ({ ...a, measured_at: '2014-12-31' }), '2015-01-01'],
    ['measured_at', (a: any) => ({ ...a, measured_at: '2099-01-01' }), 'hari ini'],
    ['linevu_gender', (a: any) => ({ ...a, linevu_gender: null }), 'Jenis kelamin'],
    ['metrics', (a: any) => ({ ...a, metrics: a.metrics.slice(1) }), '11 metrik'],
    ['metrics.pores', (a: any) => withMetric(a, 'pores', { avg_value: 1000 }), '0–999'],
    ['metrics.pores', (a: any) => withMetric(a, 'pores', { grade: null }), 'Status'],
    ['metrics.sebum', (a: any) => withMetric(a, 'sebum', { level: 6 }), 'sebum'],
    ['metrics.radiance', (a: any) => withMetric(a, 'radiance', { photo_path: 'lain/foto.webp' }), 'Foto'],
  ])('refuses an invalid %s (%s)', async (hint, change, message) => {
    const a = change(await analysis());
    const { error } = await ba.rpc('save_skin_analysis', { p: a });
    expect(error?.message).toContain(message);
    expect(error?.hint).toBe(hint);
    expect((await svc.from('skin_analyses').select('id').eq('id', a.id)).data).toEqual([]);
  });

  it('table ranges are enforced too (redness 1–5)', async () => {
    const { error } = await ba.rpc('save_skin_analysis', { p: await analysis({ redness_level: 6 }) });
    expect(error?.code).toBe('23514');
  });

  it('photos that the server did not store are refused (the browser cannot skip the server)', async () => {
    const { error } = await ba.rpc('save_skin_analysis', { p: await analysis({}, { photos: false }) });
    expect(error).toMatchObject({ hint: 'photos', message: 'Foto belum tersimpan di server' });
  });

  it('a shared family number goes to the review queue instead of linking; linking from review still works', async () => {
    const a = await analysis({ link_mode: 'review', measured_at: '2026-11-22' });
    const { data, error } = await ba.rpc('save_skin_analysis', { p: a });
    expect(error).toBeNull();
    expect(data).toMatchObject({ customer_id: null, customer_created: false });
    expect((await ba.from('skin_analyses').select('id').eq('link_status', 'unlinked').eq('id', a.id)).data).toHaveLength(1);

    const { data: cid, error: linkErr } = await ba.rpc('link_skin_analysis', {
      p_analysis_id: a.id, p_link: { mode: 'new', display_name: `Adik ${run}`, phone_normalized: null },
    });
    expect(linkErr).toBeNull();
    expect((await svc.from('customers').select('has_linevu').eq('id', cid).single()).data).toEqual({ has_linevu: true });
  });

  it('nobody writes the skin tables directly; only the functions do', async () => {
    const { data: one } = await svc.from('skin_analyses').select('id').ilike('linevu_name', `%${run}%`).limit(1).single();
    expect((await ba.from('skin_analyses').insert({ measured_at: '2026-11-20', linevu_name: `x ${run}`, file_hash: randomUUID() })).error).not.toBeNull();
    expect((await ba.from('skin_metrics').insert({ analysis_id: one!.id, metric: 'pores' })).error).not.toBeNull();
    await ba.from('skin_analyses').update({ skin_age: 99 }).eq('id', one!.id);
    await admin.from('skin_analyses').delete().eq('id', one!.id);
    expect((await svc.from('skin_analyses').select('skin_age').eq('id', one!.id).single()).data).toEqual({ skin_age: 31 });
  });

  it('delete: admin only; returns the 11 photo paths; the customer stays; has_linevu follows the remaining analyses', async () => {
    const a = await analysis({ phone_normalized: `62857${tail}`, customer_name: `Hapus ${run}`, measured_at: '2026-11-25' });
    const { data: saved } = await ba.rpc('save_skin_analysis', { p: a });
    const cid = (saved as any).customer_id;

    expect((await ba.rpc('delete_skin_analysis', { p_id: a.id })).error?.code).toBe('42501');
    const { data: paths, error } = await admin.rpc('delete_skin_analysis', { p_id: a.id });
    expect(error).toBeNull();
    expect([...(paths as string[])].sort()).toEqual(a.metrics.map((m: any) => m.photo_path).sort());
    expect((await svc.from('skin_analyses').select('id').eq('id', a.id)).data).toEqual([]);
    expect((await svc.from('skin_metrics').select('metric').eq('analysis_id', a.id)).data).toEqual([]);
    expect((await svc.from('customers').select('has_linevu').eq('id', cid).single()).data).toEqual({ has_linevu: false });
    const { data: audit } = await svc.from('audit_logs').select('action, meta').eq('entity_id', a.id).eq('action', 'skin_delete');
    expect(audit![0].meta).toMatchObject({ customer_id: cid, photos: 11 });
    expect((await admin.rpc('delete_skin_analysis', { p_id: a.id })).error?.code).toBe('P0002');
    // then the browser (as the admin) removes the returned photos: the files are gone, the customer stays
    expect((await admin.storage.from('skin-photos').remove(paths as string[])).error).toBeNull();
    expect((await svc.storage.from('skin-photos').list(a.id)).data).toEqual([]);
    expect((await svc.from('customers').select('id').eq('id', cid).single()).data).toEqual({ id: cid });
  });

  it('developers and anonymous visitors cannot save or delete', async () => {
    expect((await dev.rpc('save_skin_analysis', { p: await analysis() })).error?.code).toBe('42501');
    expect((await dev.rpc('delete_skin_analysis', { p_id: randomUUID() })).error?.code).toBe('42501');
    const anon = createClient(URL_!, ANON!, opts);
    expect((await anon.rpc('save_skin_analysis', { p: await analysis() })).error).not.toBeNull();
    expect((await anon.rpc('delete_skin_analysis', { p_id: randomUUID() })).error).not.toBeNull();
  });

  it('find_customer_by_phone: the customer with that exact number and the dates of earlier checks (staff only)', async () => {
    const { data, error } = await ba.rpc('find_customer_by_phone', { p_phone: PHONE });
    expect(error).toBeNull();
    const m = data as any;
    expect(m).toMatchObject({ id: jubelioCustomer, display_name: `Sinta Uji ${run}`, phone_normalized: PHONE, has_jubelio: true });
    expect(m.analyses.length).toBeGreaterThanOrEqual(2); // saved above, incl. two on 2026-11-20
    expect(m.analyses.filter((a: any) => a.measured_at === '2026-11-20')).toHaveLength(2);
    const dates = m.analyses.map((a: any) => a.measured_at);
    expect([...dates].sort().reverse()).toEqual(dates); // newest first

    expect((await ba.rpc('find_customer_by_phone', { p_phone: `62899${tail}` })).data).toBeNull(); // unknown number
    expect((await ba.rpc('find_customer_by_phone', { p_phone: PHONE.slice(0, 8) })).data).toBeNull(); // no partial matches
    expect((await dev.rpc('find_customer_by_phone', { p_phone: PHONE })).data).toBeNull(); // developers: nothing
    expect((await createClient(URL_!, ANON!, opts).rpc('find_customer_by_phone', { p_phone: PHONE })).error).not.toBeNull();
  });

  it('skin_analysis_list: one row per customer with the latest check and the count; search by name or phone; paged', async () => {
    const search = async (c: SupabaseClient, q: string, limit = 25, offset = 0) => {
      const { data, error } = await c.rpc('skin_analysis_list', { p_q: q, p_limit: limit, p_offset: offset });
      expect(error).toBeNull();
      return data as { total: number; rows: any[] };
    };
    const byName = await search(ba, `Sinta Uji ${run}`);
    expect(byName.total).toBe(1);
    const row = byName.rows[0];
    const { data: own } = await svc.from('skin_analyses').select('id, measured_at, created_at').eq('customer_id', jubelioCustomer)
      .order('measured_at', { ascending: false }).order('created_at', { ascending: false });
    expect(row).toMatchObject({ customer_id: jubelioCustomer, phone: PHONE, has_jubelio: true, checks: own!.length, latest_id: own![0].id });

    // phone: "0812…" and the stored "62812…" find the same customer; a few digits from the middle too
    expect((await search(ba, `0812${tail}`)).rows.map((r) => r.customer_id)).toEqual([jubelioCustomer]);
    expect((await search(ba, PHONE)).rows.map((r) => r.customer_id)).toEqual([jubelioCustomer]);
    expect((await search(ba, tail.slice(2))).rows.map((r) => r.customer_id)).toContain(jubelioCustomer);

    // paging over this run's customers (Sinta and Rina at least): total stays, pages differ
    const all = await search(ba, run);
    expect(all.total).toBeGreaterThanOrEqual(2);
    const [p1, p2] = [await search(ba, run, 1, 0), await search(ba, run, 1, 1)];
    expect([p1.total, p1.rows.length, p2.rows.length]).toEqual([all.total, 1, 1]);
    expect(p1.rows[0].customer_id).not.toBe(p2.rows[0].customer_id);

    // developers see masked phones; anonymous visitors nothing
    expect((await search(dev, `Sinta Uji ${run}`)).rows[0].phone).toMatch(/\*/);
    expect((await createClient(URL_!, ANON!, opts).rpc('skin_analysis_list', { p_q: run })).error).not.toBeNull();
  });

  it('photos: signed in users get short-lived signed URLs; anonymous visitors and tampered links get nothing', async () => {
    const { data: m } = await svc.from('skin_metrics').select('photo_path, skin_analyses!inner(customer_id)')
      .eq('skin_analyses.customer_id', jubelioCustomer).not('photo_path', 'is', null).limit(1).single();
    const path = m!.photo_path!;
    const { data: signed, error } = await ba.storage.from('skin-photos').createSignedUrl(path, 600);
    expect(error).toBeNull();
    const ok = await fetch(signed!.signedUrl);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/webp');

    const url = new URL(signed!.signedUrl);
    const token = url.searchParams.get('token')!;
    url.searchParams.set('token', token.slice(0, -4) + (token.endsWith('AAAA') ? 'BBBB' : 'AAAA')); // wrong signature
    expect((await fetch(url)).ok).toBe(false);
    const other = new URL(signed!.signedUrl.replace(path, `${path.split('/')[0]}/${randomUUID()}.webp`)); // token for another file
    expect((await fetch(other)).ok).toBe(false);
    const { data: brief } = await ba.storage.from('skin-photos').createSignedUrl(path, 1);
    await new Promise((r) => setTimeout(r, 2500));
    expect((await fetch(brief!.signedUrl)).ok).toBe(false); // expired

    const anon = createClient(URL_!, ANON!, opts);
    expect((await anon.storage.from('skin-photos').createSignedUrl(path, 600)).error).not.toBeNull();
    expect((await anon.storage.from('skin-photos').download(path)).error).not.toBeNull();
    expect((await anon.from('skin_analyses').select('id').eq('customer_id', jubelioCustomer)).data ?? []).toEqual([]); // refused or empty
    expect((await fetch(`${URL_}/storage/v1/object/public/skin-photos/${path}`)).ok).toBe(false); // private bucket
  });

  it('photo usage is readable by staff', async () => {
    const { data, error } = await ba.rpc('skin_photo_usage');
    expect(error).toBeNull();
    expect(typeof data).toBe('number');
  });
});
