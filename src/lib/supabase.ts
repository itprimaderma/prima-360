import { createClient } from '@supabase/supabase-js';
import type { Database } from './database.types';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
if (!url || !anonKey) throw new Error('VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY belum diatur di .env');

// In dev, talk to Supabase through the Vite proxy (same origin as the app; see vite.config.ts), so the
// browser never makes cross-origin requests to 127.0.0.1:543xx, which some browsers/extensions block.
export const supabase = createClient<Database>(import.meta.env.DEV ? window.location.origin : url, anonKey);

/** POST multipart/form-data to a Netlify Function with the current user's JWT; the caller handles every status. */
export async function postForm<T = Record<string, unknown>>(name: string, form: FormData): Promise<{ status: number; body: T }> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(`/.netlify/functions/${name}`, {
    method: 'POST', headers: { authorization: `Bearer ${data.session?.access_token ?? ''}` }, body: form,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

/** Call a Netlify Function with the current user's JWT. */
export async function callFunction<T = unknown>(name: string, body: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(`/.netlify/functions/${name}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Gagal (${res.status})`);
  return json as T;
}
