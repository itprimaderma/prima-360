// Server function linevu-save against the local stack (spec §6, §9): saves with re-encoded photos stored under random
// names, duplicate PDF → 409 + existing id, fake/oversized photos and invalid fields → 422 with per-field messages
// and nothing stored, roles, no orphan photos when two identical imports race, the browser cannot upload photos itself.
// Fictional data and generated images only. Skipped when the local stack is not running.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../../src/domain/username.ts';
import { METRICS } from '../../src/pdf/types.ts';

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

const run = Date.now().toString(36).replace(/\d/g, '');
const PW = 'rahasia-uji-123';
const tail = String(Date.now()).slice(-8);
let svc: SupabaseClient;
let fn: (req: Request) => Promise<Response>;
const users: Record<string, { id: string; token: string; c: SupabaseClient }> = {};
let photo: Buffer;

async function makeUser(role: 'ba' | 'developer') {
  const username = `${role}_lvs_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  const { data: s } = await c.auth.signInWithPassword({ email: usernameToEmail(username), password: PW });
  users[role] = { id: data.user.id, token: s.session!.access_token, c };
}

const importData = (over: Record<string, unknown> = {}) => ({
  file_hash: randomBytes(32).toString('hex'), consent: true, phone: `0858${tail}`, customer_name: `Uji Server ${run}`,
  link_mode: 'auto', measured_at: '2026-11-20', linevu_name: `Uji Server ${run}`, linevu_gender: 'female',
  linevu_birth_date: '1990-01-15', skin_age: 31, redness_level: 2, acne_level: 1, skin_type: 'dry',
  moisture_total: 18, moisture_t_zone: 15, moisture_u_zone: 21, skin_tone_level: 3, dark_circle_level: 1,
  metrics: Object.fromEntries(METRICS.map((m) => [m, m === 'sebum'
    ? { avg_value: 40, age_group_avg: 45, grade: null, level: 3 }
    : { avg_value: 40, age_group_avg: 45, grade: 'good', level: null }])),
  ...over,
});

function post(data: object, { token = users.ba.token, photos = {} as Record<string, Buffer> } = {}) {
  const form = new FormData();
  form.set('data', JSON.stringify(data));
  for (const m of METRICS) form.set(`foto[${m}]`, new Blob([photos[m] ?? photo], { type: 'image/webp' }), `${m}.webp`);
  return fn(new Request('http://x/.netlify/functions/linevu-save', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form }));
}
async function countObjects(): Promise<number> {
  const { data: folders } = await svc.storage.from('skin-photos').list('', { limit: 10_000 });
  let n = 0;
  for (const f of folders ?? []) n += ((await svc.storage.from('skin-photos').list(f.name, { limit: 100 })).data ?? []).length;
  return n;
}

describe.skipIf(!URL_)('linevu-save server function (local Supabase)', () => {
  beforeAll(async () => {
    process.env.SUPABASE_URL = URL_;
    process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
    svc = createClient(URL_!, SERVICE!, opts);
    fn = (await import('../../netlify/functions/linevu-save.mts')).default;
    await makeUser('ba');
    await makeUser('developer');
    photo = await sharp({ create: { width: 535, height: 720, channels: 3, background: { r: 214, g: 180, b: 138 } } })
      .withMetadata({ exif: { IFD0: { Copyright: 'rahasia' } } }).webp({ quality: 90 }).toBuffer();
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
    for (const u of Object.values(users)) await svc.auth.admin.deleteUser(u.id);
  });

  it('saves: 201, a new customer for an unknown phone, 11 re-encoded photos under random names', async () => {
    const res = await post(importData());
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ customer_created: true });
    const { data: metrics } = await svc.from('skin_metrics').select('metric, photo_path').eq('analysis_id', body.id);
    expect(metrics).toHaveLength(11);
    for (const m of metrics!) expect(m.photo_path).toMatch(new RegExp(`^${body.id}/[0-9a-f-]{36}\\.webp$`));
    const { data: blob } = await svc.storage.from('skin-photos').download(metrics![0].photo_path!);
    const stored = Buffer.from(await blob!.arrayBuffer());
    expect(stored.equals(photo)).toBe(false); // re-encoded, not the uploaded bytes
    expect((await sharp(stored).metadata())).toMatchObject({ format: 'webp', width: 535, height: 720 });
    expect((await sharp(stored).metadata()).exif).toBeUndefined();
    const { data: cust } = await svc.from('customers').select('phone_normalized, display_name').eq('id', body.customer_id).single();
    expect(cust).toEqual({ phone_normalized: `62858${tail}`, display_name: `Uji Server ${run}` });
  });

  it('the same PDF again: 409 with the id of the stored analysis, before any photo is stored', async () => {
    const d = importData({ measured_at: '2026-11-21' });
    const first = await (await post(d)).json();
    const before = await countObjects();
    const res = await post({ ...d, measured_at: '2026-11-22' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'Laporan PDF ini sudah pernah disimpan.', existing_id: first.id });
    expect(await countObjects()).toBe(before);
  });

  it('invalid fields: 422 with a message per field; nothing stored', async () => {
    const before = await countObjects();
    const res = await post(importData({ consent: false, phone: '0812', measured_at: '2099-01-01' }));
    expect(res.status).toBe(422);
    const { fields } = await res.json();
    expect(Object.keys(fields).sort()).toEqual(['consent', 'measured_at', 'phone']);
    expect(await countObjects()).toBe(before);
  });

  it('a PNG named .webp, an oversized photo or a missing photo: 422 on that photo; nothing stored', async () => {
    const before = await countObjects();
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).png().toBuffer();
    const huge = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#fff' } }).webp().toBuffer();
    const res = await post(importData(), { photos: { pores: png, wrinkles: huge } });
    expect(res.status).toBe(422);
    expect((await res.json()).fields).toEqual({ 'foto.pores': 'Foto bukan WebP', 'foto.wrinkles': 'Sisi foto maks. 1000 px' });

    const form = new FormData();
    form.set('data', JSON.stringify(importData()));
    const missing = await fn(new Request('http://x/', { method: 'POST', headers: { authorization: `Bearer ${users.ba.token}` }, body: form }));
    expect(missing.status).toBe(422);
    expect(Object.keys((await missing.json()).fields)).toHaveLength(11);
    expect(await countObjects()).toBe(before);
  });

  it('roles: developers and visitors without a login are refused', async () => {
    expect((await post(importData(), { token: users.developer.token })).status).toBe(403);
    expect((await post(importData(), { token: 'not-a-token' })).status).toBe(403);
    expect((await fn(new Request('http://x/', { method: 'GET' }))).status).toBe(405);
  });

  it('two identical imports at once: one is saved, the other gets 409, and no orphan photos remain', async () => {
    const d = importData({ phone: `0859${tail}`, measured_at: '2026-11-23' });
    const before = await countObjects();
    const statuses = (await Promise.all([post(d), post(d)])).map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect(await countObjects()).toBe(before + 11);
  });

  it('the browser cannot put photos into the bucket directly (only the server can)', async () => {
    const { error } = await users.ba.c.storage.from('skin-photos').upload(`${crypto.randomUUID()}/x.webp`, photo, { contentType: 'image/webp' });
    expect(error).not.toBeNull();
  });
});
