// M3 acceptance (database side): saving a verified LineVu analysis, candidate labels (FR-M2), linking from the
// review queue (FR-M1, FR-L7), duplicates (FR-L4), consent (FR-L3) and role limits. Fictional data only.
// Runs against the local stack; skipped when it is not running.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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
const PW = 'rahasia-uji-123';
const PHONE = `62812${String(Date.now()).slice(-8)}`; // fictional, unique per run
let svc: SupabaseClient, ba: SupabaseClient, dev: SupabaseClient;
const userIds: string[] = [];
let jubelioCustomer: string;

async function makeUser(role: 'ba' | 'developer') {
  const username = `${role}_lv_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userIds.push(data.user.id);
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: PW });
  return c;
}

const analysis = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(), file_hash: `hash-${randomUUID()}`, consent_confirmed: true, measured_at: '2026-11-20',
  linevu_name: `Sinta Uji ${run}`, linevu_gender: 'female', linevu_birth_date: '1990-01-15', skin_age: 31,
  redness_level: 2, acne_level: 1, skin_type: 'combination', moisture_total: 36, moisture_t_zone: 30, moisture_u_zone: 40,
  skin_tone_level: 3, dark_circle_level: 2,
  metrics: [{ metric: 'pores', avg_value: 40, age_group_avg: 45, grade: 'normal', level: null, photo_path: null,
    zones: [{ zone_code: 'A', value: 38, age_group_value: 44 }, { zone_code: 'B', value: 42, age_group_value: 46 }] }],
  link: null,
  ...over,
});

describe.skipIf(!URL_)('LineVu save & linking (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    ba = await makeUser('ba');
    dev = await makeUser('developer');
    // a Jubelio customer with a valid number and no birth date / gender
    const { data } = await svc.from('customers').insert({
      display_name: `Sinta Uji ${run}`, phone_normalized: PHONE, phone_status: 'valid', has_jubelio: true,
    }).select('id').single();
    jubelioCustomer = data!.id;
  });

  afterAll(async () => {
    if (!svc) return;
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

    const byName = await ba.rpc('skin_match_candidates', { p_name: `Sinta Uji ${run}` });
    expect(byName.data!.find((c: any) => c.customer_id === jubelioCustomer)).toMatchObject({ strength: 'weak', reason: 'name_similar' });
  });

  it('BA saves a verified analysis linked to an existing customer; LineVu fills only empty fields', async () => {
    const a = analysis({ link: { mode: 'existing', customer_id: jubelioCustomer, score: 1, reason: 'phone_exact' } });
    const { data, error } = await ba.rpc('save_skin_analysis', { p: a });
    expect(error).toBeNull();
    expect(data).toEqual({ id: a.id, customer_id: jubelioCustomer });

    const { data: row } = await svc.from('skin_analyses').select('status, link_status, consent_confirmed, verified_by').eq('id', a.id).single();
    expect(row).toMatchObject({ status: 'verified', link_status: 'linked', consent_confirmed: true });
    expect(row!.verified_by).toBe(userIds[0]);
    const { data: zones } = await svc.from('skin_metric_zones').select('zone_code').eq('analysis_id', a.id);
    expect(zones).toHaveLength(2);
    const { data: cust } = await svc.from('customers').select('has_linevu, gender, birth_date, display_name').eq('id', jubelioCustomer).single();
    expect(cust).toMatchObject({ has_linevu: true, gender: 'female', birth_date: '1990-01-15', display_name: `Sinta Uji ${run}` });
    const { data: audit } = await svc.from('audit_logs').select('action').eq('entity_id', a.id);
    expect(audit!.map((x) => x.action).sort()).toEqual(['skin_link', 'skin_upload']);
  });

  it('duplicates are refused: same file, or same customer on the same day (FR-L4)', async () => {
    const first = analysis({ measured_at: '2026-11-21' });
    expect((await ba.rpc('save_skin_analysis', { p: first })).error).toBeNull();
    const again = await ba.rpc('save_skin_analysis', { p: analysis({ file_hash: first.file_hash }) });
    expect(again.error?.message).toContain('sudah pernah diunggah');

    const dup = analysis({ link: { mode: 'existing', customer_id: jubelioCustomer } }); // 2026-11-20 is already linked
    const sameDay = await ba.rpc('save_skin_analysis', { p: dup });
    expect(sameDay.error?.message).toContain('tanggal ukur yang sama');
    // the failed save left nothing behind (one transaction)
    expect((await svc.from('skin_analyses').select('id').eq('id', dup.id)).data).toHaveLength(0);
    expect((await svc.from('skin_metrics').select('metric').eq('analysis_id', dup.id)).data).toHaveLength(0);
  });

  it('consent is required (FR-L3)', async () => {
    const { error } = await ba.rpc('save_skin_analysis', { p: analysis({ consent_confirmed: false }) });
    expect(error?.message).toContain('Persetujuan');
  });

  it('unlinked analyses wait in the review queue; reject hides a candidate, link from review works', async () => {
    const a = analysis({ measured_at: '2026-11-22' });
    await ba.rpc('save_skin_analysis', { p: a });
    const { data: queue } = await ba.from('skin_analyses').select('id').eq('link_status', 'unlinked').eq('id', a.id);
    expect(queue).toHaveLength(1);

    expect((await ba.rpc('reject_skin_candidate', { p_analysis_id: a.id, p_customer_id: jubelioCustomer })).error).toBeNull();
    const cands = await ba.rpc('skin_match_candidates', { p_name: a.linevu_name, p_phone: PHONE, p_analysis_id: a.id });
    expect(cands.data!.some((c: any) => c.customer_id === jubelioCustomer)).toBe(false);

    const { data: cid, error } = await ba.rpc('link_skin_analysis', {
      p_analysis_id: a.id, p_link: { mode: 'new', display_name: `Baru ${run}`, phone_normalized: null },
    });
    expect(error).toBeNull();
    const { data: cust } = await svc.from('customers').select('has_linevu, has_jubelio, phone_status, birth_date').eq('id', cid).single();
    expect(cust).toEqual({ has_linevu: true, has_jubelio: false, phone_status: 'missing', birth_date: '1990-01-15' });
    const again = await ba.rpc('link_skin_analysis', { p_analysis_id: a.id, p_link: { mode: 'existing', customer_id: jubelioCustomer } });
    expect(again.error?.message).toContain('sudah tertaut');
  });

  it('a new customer cannot take a number that already belongs to someone', async () => {
    const { error } = await ba.rpc('save_skin_analysis', {
      p: analysis({ measured_at: '2026-11-23', link: { mode: 'new', display_name: `X ${run}`, phone_normalized: PHONE } }),
    });
    expect(error?.message).toContain('sudah dipakai');
  });

  it('developers cannot save, link or see candidates; BA still cannot edit customer names directly', async () => {
    expect((await dev.rpc('save_skin_analysis', { p: analysis() })).error?.code).toBe('42501');
    expect((await dev.rpc('skin_match_candidates', { p_name: `Sinta Uji ${run}`, p_phone: PHONE })).data).toEqual([]);
    const { error } = await ba.from('customers').update({ display_name: 'diubah' }).eq('id', jubelioCustomer);
    expect(error?.code).toBe('42501');
    expect((await createClient(URL_!, ANON!, opts).rpc('save_skin_analysis', { p: analysis() })).error).not.toBeNull();
  });

  it('photo usage is readable by staff', async () => {
    const { data, error } = await ba.rpc('skin_photo_usage');
    expect(error).toBeNull();
    expect(typeof data).toBe('number');
  });
});
