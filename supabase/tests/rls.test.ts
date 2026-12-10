// M1 acceptance: three roles can log in; RLS + grants behave per PRD §7.3; admin-users function (FR-A2).
// Runs against the local stack (`npm run db:start`); skipped when it is not running.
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
const URL = env?.API_URL, ANON = env?.ANON_KEY, SERVICE = env?.SERVICE_ROLE_KEY;

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
// DB round-trips get slow while the OCR golden tests run in parallel
vi.setConfig({ hookTimeout: 60_000, testTimeout: 60_000 });
const run = Date.now().toString(36);
const PW = 'rahasia-uji-123';
const created: string[] = [];

let svc: SupabaseClient;
let adminFn: (req: Request) => Promise<Response>;
const users: Record<'admin' | 'ba' | 'dev', { id: string; username: string; client: SupabaseClient; token: string }> = {} as any;
let customerId: string;

async function login(username: string) {
  const c = createClient(URL!, ANON!, opts);
  const { data, error } = await c.auth.signInWithPassword({ email: usernameToEmail(username), password: PW });
  if (error) throw error;
  return { client: c, token: data.session!.access_token };
}

const callAdmin = (token: string, body: object) =>
  adminFn(new Request('http://x/.netlify/functions/admin-users', {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));

describe.skipIf(!URL)('RLS & accounts (local Supabase)', () => {
  beforeAll(async () => {
    process.env.SUPABASE_URL = URL;
    process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
    adminFn = (await import('../../netlify/functions/admin-users.mts')).default;
    svc = createClient(URL!, SERVICE!, opts);

    // bootstrap the first super admin directly (the function itself requires a super admin)
    const username = `adm_${run}`;
    const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
    if (error) throw error;
    created.push(data.user.id);
    await svc.from('profiles').insert({ id: data.user.id, username, role: 'super_admin', full_name: 'Admin Uji' });
    users.admin = { id: data.user.id, username, ...(await login(username)) };

    // the other two through the admin-users function (FR-A2)
    for (const [key, role] of [['ba', 'ba'], ['dev', 'developer']] as const) {
      const u = `${key}_${run}`;
      const res = await callAdmin(users.admin.token, { action: 'create', username: u, role, password: PW, full_name: key });
      expect(res.status).toBe(201);
      const { id } = await res.json();
      created.push(id);
      users[key] = { id, username: u, ...(await login(u)) };
    }

    const { data: c } = await svc.from('customers').insert({
      display_name: `Pelanggan ${run}`, phone_normalized: `62812${String(Date.now()).slice(-8)}`, phone_status: 'valid', has_jubelio: true,
    }).select('id').single();
    customerId = c!.id;
    await svc.from('sync_cursors').upsert({ source: `test_${run}`, state: {} });
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('customers').delete().ilike('display_name', `%${run}%`);
    await svc.from('message_templates').delete().ilike('name', `%${run}%`);
    await svc.from('sync_cursors').delete().eq('source', `test_${run}`);
    await svc.storage.from('skin-photos').remove([`test-${run}/pores.webp`]);
    for (const id of created) await svc.auth.admin.deleteUser(id);
  });

  it('public sign-up is disabled (FR-A1)', async () => {
    const { error } = await createClient(URL!, ANON!, opts).auth.signUp({ email: usernameToEmail(`x_${run}`), password: PW });
    expect(error).not.toBeNull();
  });

  it('anon cannot read customers', async () => {
    const { data, error } = await createClient(URL!, ANON!, opts).from('customers').select('id');
    expect(error ?? (data?.length === 0 ? 'empty' : null)).toBeTruthy();
  });

  it('three roles can log in and see their own role', async () => {
    for (const [k, role] of [['admin', 'super_admin'], ['ba', 'ba'], ['dev', 'developer']] as const) {
      const { data } = await users[k].client.rpc('my_role');
      expect(data).toBe(role);
    }
  });

  describe('admin', () => {
    it('reads all profiles; full CRUD on customers and templates', async () => {
      const c = users.admin.client;
      const { data: p } = await c.from('profiles').select('id').in('id', created);
      expect(p).toHaveLength(3);
      const { error: up } = await c.from('customers').update({ display_name: `Pelanggan ${run} ✓` }).eq('id', customerId);
      expect(up).toBeNull();
      const { error: t } = await c.from('message_templates').insert({ name: `T ${run}`, body: 'Halo {nama}' });
      expect(t).toBeNull();
      const { data: a } = await c.from('audit_logs').select('id').limit(1);
      expect(a!.length).toBeGreaterThan(0);
    });
    it('cannot write Jubelio mirror tables (service_role only)', async () => {
      const { error } = await users.admin.client.from('orders').insert({ jubelio_order_id: 1, channel: 'pos', order_no: 'x', ordered_at: new Date().toISOString(), status: 'COMPLETED' });
      expect(error).not.toBeNull();
    });
  });

  describe('ba', () => {
    it('reads customers and may change notes / do_not_contact only', async () => {
      const c = users.ba.client;
      const { data } = await c.from('customers').select('id').eq('id', customerId);
      expect(data).toHaveLength(1);
      expect((await c.from('customers').update({ notes: 'suka serum', do_not_contact: true }).eq('id', customerId)).error).toBeNull();
      const { error } = await c.from('customers').update({ display_name: 'diubah ba' }).eq('id', customerId);
      expect(error?.code).toBe('42501');
    });
    it('may create a LineVu-only customer but not a Jubelio one', async () => {
      const c = users.ba.client;
      expect((await c.from('customers').insert({ display_name: `LineVu ${run}`, has_linevu: true })).error).toBeNull();
      expect((await c.from('customers').insert({ display_name: `Jub ${run}`, has_jubelio: true })).error).not.toBeNull();
    });
    it('cannot delete customers or manage templates', async () => {
      const c = users.ba.client;
      await c.from('customers').delete().eq('id', customerId);
      expect((await svc.from('customers').select('id').eq('id', customerId)).data).toHaveLength(1);
      expect((await c.from('message_templates').insert({ name: `B ${run}`, body: 'x' })).error).not.toBeNull();
    });
    it('can create follow-ups', async () => {
      const { error } = await users.ba.client.from('followups').insert({ customer_id: customerId, planned_date: '2026-12-01', product_text: 'Serum' });
      expect(error).toBeNull();
    });
    it('sees only its own profile, no audit log, no sync cursors', async () => {
      const c = users.ba.client;
      expect((await c.from('profiles').select('id')).data).toEqual([{ id: users.ba.id }]);
      expect((await c.from('audit_logs').select('id')).data).toEqual([]);
      expect((await c.from('sync_cursors').select('source')).data).toEqual([]);
      expect((await c.from('sync_runs').select('id')).error).toBeNull();
    });
    it('cannot use the admin-users function', async () => {
      const res = await callAdmin(users.ba.token, { action: 'create', username: `zz_${run}`, role: 'admin', password: PW });
      expect(res.status).toBe(403);
    });
  });

  describe('developer', () => {
    it('cannot read raw customers; sees masked phones in customer_directory (FR-C2)', async () => {
      const c = users.dev.client;
      expect((await c.from('customers').select('id')).data).toEqual([]);
      const { data } = await c.from('customer_directory').select('phone').eq('id', customerId).single();
      expect(data!.phone).toMatch(/^62812\*+\d{3}$/);
      const { data: full } = await users.ba.client.from('customer_directory').select('phone').eq('id', customerId).single();
      expect(full!.phone).toMatch(/^\d+$/);
    });
    it('reads orders, audit log and sync cursors but writes nothing', async () => {
      const c = users.dev.client;
      expect((await c.from('orders').select('id')).error).toBeNull();
      expect((await c.from('audit_logs').select('id').limit(1)).data!.length).toBe(1);
      expect((await c.from('sync_cursors').select('source').eq('source', `test_${run}`)).data).toHaveLength(1);
      expect((await c.from('followups').insert({ customer_id: customerId, planned_date: '2026-12-01' })).error).not.toBeNull();
      expect((await c.from('skin_analyses').insert({ measured_at: '2026-01-01', linevu_name: 'x', file_hash: run })).error).not.toBeNull();
    });
  });

  describe('storage skin-photos (private)', () => {
    const path = `test-${run}/pores.webp`;
    it('only the server stores photos (LineVu import §6.2); signed-in users get signed URLs; no public access', async () => {
      const blob = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'image/webp' });
      expect((await users.ba.client.storage.from('skin-photos').upload(`test-${run}/ba.webp`, blob)).error).not.toBeNull();
      expect((await users.dev.client.storage.from('skin-photos').upload(`test-${run}/x.webp`, blob)).error).not.toBeNull();
      expect((await svc.storage.from('skin-photos').upload(path, blob, { contentType: 'image/webp' })).error).toBeNull();
      try {
        const { data } = await users.dev.client.storage.from('skin-photos').createSignedUrl(path, 600);
        expect(data?.signedUrl).toBeTruthy();
        const { data: pub } = await createClient(URL!, ANON!, opts).storage.from('skin-photos').download(path);
        expect(pub).toBeNull();
      } finally {
        await svc.storage.from('skin-photos').remove([path]);
      }
    });
  });

  describe('sync-run function (FR-S2)', () => {
    const callSync = async (token: string) => (await import('../../netlify/functions/sync-run.mts')).default(
      new Request('http://x/.netlify/functions/sync-run', { method: 'POST', headers: { authorization: `Bearer ${token}` } }));
    it('developer and BA may not start a sync (admin and up only, roles Dec 2026)', async () => {
      expect((await callSync(users.dev.token)).status).toBe(403);
      expect((await callSync(users.ba.token)).status).toBe(403);
    });
    it('a second sync is refused while one is running', async () => {
      const { data, error } = await svc.from('sync_runs')
        .insert({ trigger: 'manual', status: 'running', heartbeat_at: new Date().toISOString() }).select('id').single();
      expect(error).toBeNull();
      try { expect((await callSync(users.admin.token)).status).toBe(409); }
      finally { await svc.from('sync_runs').delete().eq('id', data!.id); }
    });
  });

  describe('admin-users function', () => {
    it('rejects short passwords, duplicate usernames and self-lockout', async () => {
      const t = users.admin.token;
      expect((await callAdmin(t, { action: 'create', username: `s_${run}`, role: 'ba', password: 'pendek' })).status).toBe(400);
      expect((await callAdmin(t, { action: 'create', username: users.ba.username, role: 'ba', password: PW })).status).toBe(409);
      expect((await callAdmin(t, { action: 'set_active', user_id: users.admin.id, is_active: false })).status).toBe(400);
    });
    it('role change takes effect and is audited', async () => {
      expect((await callAdmin(users.admin.token, { action: 'set_role', user_id: users.dev.id, role: 'ba' })).status).toBe(200);
      expect((await users.dev.client.rpc('my_role')).data).toBe('ba');
      const { data } = await svc.from('audit_logs').select('id').eq('entity', 'profiles').eq('entity_id', users.dev.id).eq('action', 'update');
      expect(data!.length).toBeGreaterThan(0);
      await callAdmin(users.admin.token, { action: 'set_role', user_id: users.dev.id, role: 'developer' });
    });
    it('deactivated accounts cannot log in and lose access', async () => {
      expect((await callAdmin(users.admin.token, { action: 'set_active', user_id: users.ba.id, is_active: false })).status).toBe(200);
      await expect(login(users.ba.username)).rejects.toBeTruthy();
      expect((await users.ba.client.rpc('my_role')).data).toBeNull(); // old JWT: profile inactive → no role
      expect((await users.ba.client.from('customers').select('id')).data).toEqual([]);
    });
    it('password reset works', async () => {
      expect((await callAdmin(users.admin.token, { action: 'reset_password', user_id: users.dev.id, password: 'password-baru-456' })).status).toBe(200);
      const { error } = await createClient(URL!, ANON!, opts).auth.signInWithPassword({ email: usernameToEmail(users.dev.username), password: 'password-baru-456' });
      expect(error).toBeNull();
    });
  });
});
