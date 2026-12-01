// FR-A2: admin-only account management. Uses service_role; verifies the caller is an active admin from the JWT.
import type { SupabaseClient } from '@supabase/supabase-js';
import { usernameToEmail, validateUsername, validatePassword, normalizeUsername, ROLES, type Role } from '../../src/domain/username.ts';
import { caller, fail, json, serviceClient } from '../lib/server.ts';

type Action =
  | { action: 'create'; username: string; full_name?: string; role: Role; password: string }
  | { action: 'reset_password'; user_id: string; password: string }
  | { action: 'set_role'; user_id: string; role: Role }
  | { action: 'set_active'; user_id: string; is_active: boolean };

const audit = (sb: SupabaseClient, user_id: string, action: string, entity_id: string, meta: object = {}) =>
  sb.from('audit_logs').insert({ user_id, action, entity: 'profiles', entity_id, meta });

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return fail(405, 'Metode tidak didukung');
  const sb = serviceClient();
  const me = (await caller(sb, req, ['super_admin']))?.id; // accounts: super admin only
  if (!me) return fail(403, 'Hanya super admin yang boleh mengelola akun');

  let body: Action;
  try { body = await req.json(); } catch { return fail(400, 'Body bukan JSON'); }

  // an admin must not lock themselves out
  if ('user_id' in body && body.user_id === me && (body.action === 'set_role' || body.action === 'set_active'))
    return fail(400, 'Tidak bisa mengubah role atau menonaktifkan akun sendiri');

  switch (body.action) {
    case 'create': {
      const username = normalizeUsername(body.username ?? '');
      const err = validateUsername(username) ?? validatePassword(body.password ?? '');
      if (err) return fail(400, err);
      if (!ROLES.includes(body.role)) return fail(400, 'Role tidak dikenal');
      const { data, error } = await sb.auth.admin.createUser({
        email: usernameToEmail(username), password: body.password, email_confirm: true,
      });
      if (error) return fail(error.status === 422 ? 409 : 400, error.code === 'email_exists' ? 'Username sudah dipakai' : error.message);
      const { error: pErr } = await sb.from('profiles').insert({
        id: data.user.id, username, full_name: body.full_name?.trim() ?? '', role: body.role,
      });
      if (pErr) {
        await sb.auth.admin.deleteUser(data.user.id); // keep auth.users and profiles in step
        return fail(pErr.code === '23505' ? 409 : 400, pErr.code === '23505' ? 'Username sudah dipakai' : pErr.message);
      }
      await audit(sb, me, 'user_create', data.user.id, { username, role: body.role });
      return json(201, { id: data.user.id });
    }
    case 'reset_password': {
      const err = validatePassword(body.password ?? '');
      if (err) return fail(400, err);
      const { error } = await sb.auth.admin.updateUserById(body.user_id, { password: body.password });
      if (error) return fail(400, error.message);
      await audit(sb, me, 'user_reset_password', body.user_id);
      return json(200, { ok: true });
    }
    case 'set_role': {
      if (!ROLES.includes(body.role)) return fail(400, 'Role tidak dikenal');
      const { error } = await sb.from('profiles').update({ role: body.role }).eq('id', body.user_id);
      if (error) return fail(400, error.message);
      return json(200, { ok: true }); // audited by the profiles trigger
    }
    case 'set_active': {
      // deactivation also bans the auth user so existing refresh tokens stop working
      const { error: aErr } = await sb.auth.admin.updateUserById(body.user_id, { ban_duration: body.is_active ? 'none' : '876000h' });
      if (aErr) return fail(400, aErr.message);
      const { error } = await sb.from('profiles').update({ is_active: body.is_active }).eq('id', body.user_id);
      if (error) return fail(400, error.message);
      return json(200, { ok: true });
    }
    default:
      return fail(400, 'Aksi tidak dikenal');
  }
};
