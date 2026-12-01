// Shared server-side helpers for Netlify Functions. Never imported by the frontend.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Role } from '../../src/domain/username.ts';
import { emptyStats } from './sync.ts';

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
export const fail = (status: number, error: string) => json(status, { error });

export function serviceClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diatur');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** The caller's id and role when the bearer token belongs to an active user with one of `roles`. */
export async function caller(sb: SupabaseClient, req: Request, roles: Role[]): Promise<{ id: string; role: Role } | null> {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: p } = await sb.from('profiles').select('role, is_active').eq('id', data.user.id).single();
  return p?.is_active && roles.includes(p.role) ? { id: data.user.id, role: p.role } : null;
}

// ---- sync runs -------------------------------------------------------------------------------

/** A run without a heartbeat for this long is treated as crashed (background functions stop at 15 min). */
const STALE_MS = 20 * 60_000;

/**
 * The background function is reachable by URL, so each invocation carries an HMAC of the run id keyed with the
 * service-role key: only our own functions can start or continue a run.
 */
export const syncKey = (runId: string) =>
  createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').update(runId).digest('hex');

export function validSyncKey(runId: unknown, key: unknown): boolean {
  if (typeof runId !== 'string' || typeof key !== 'string') return false;
  const a = Buffer.from(syncKey(runId)), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** FR-S2: creates a queued run unless one is already active (unique index sync_runs_one_active). */
export async function startRun(sb: SupabaseClient, trigger: 'manual' | 'scheduled' | 'hourly', requestedBy: string | null):
  Promise<{ id: string } | { conflict: true }> {
  const staleBefore = new Date(Date.now() - STALE_MS).toISOString();
  await sb.from('sync_runs')
    .update({ status: 'failed', finished_at: new Date().toISOString(), error_text: 'Terhenti: tidak ada aktivitas lebih dari 20 menit' })
    .in('status', ['queued', 'running'])
    .or(`heartbeat_at.lt.${staleBefore},and(heartbeat_at.is.null,started_at.lt.${staleBefore})`);

  const stats = trigger === 'hourly' ? emptyStats('light') : {};
  const { data, error } = await sb.from('sync_runs').insert({ trigger, status: 'queued', requested_by: requestedBy, stats }).select('id').single();
  if (error?.code === '23505') return { conflict: true };
  if (error) throw new Error(`sync_runs: ${error.message}`);
  return { id: data.id };
}

/** Invokes the background function for `runId` (it answers 202 at once). Marks the run failed if that fails. */
export async function kickRun(sb: SupabaseClient, origin: string, runId: string, hop = 0): Promise<void> {
  try {
    const res = await fetch(`${origin}/.netlify/functions/sync-jubelio-background`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ run_id: runId, key: syncKey(runId), hop }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    await sb.from('sync_runs').update({
      status: 'failed', finished_at: new Date().toISOString(),
      error_text: `Gagal memulai proses sync (${e instanceof Error ? e.message : e})`,
    }).eq('id', runId);
    throw e;
  }
}
