// F20: send browser errors to public.client_errors so admins see what users run into (Audit Log → Error aplikasi).
// Signed-in users only (RLS). Personal data is stripped: long digit runs (phone numbers) are masked and only the
// URL path is kept (query strings may hold a search term). The same error is sent at most once per 10 minutes,
// and at most 20 per page load, so a render loop cannot flood the table.

import { supabase } from './supabase';
import { isNoise, scrub } from './errorFilters';

export { isChunkLoadError } from './errorFilters';

const seen = new Map<string, number>();
let sent = 0;
const WINDOW_MS = 10 * 60_000, MAX_PER_LOAD = 20;

export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION ?? 'dev';

export async function reportError(error: unknown, extra?: string): Promise<void> {
  try {
    const err = error instanceof Error ? error : new Error(typeof error === 'string' ? error : JSON.stringify(error));
    const message = scrub(`${err.name && err.name !== 'Error' ? `${err.name}: ` : ''}${err.message}`, 2000) ?? 'Error tanpa pesan';
    if (isNoise(message)) return;
    const key = `${message}|${location.pathname}`;
    const now = Date.now();
    if ((seen.get(key) ?? 0) > now - WINDOW_MS || sent >= MAX_PER_LOAD) return;
    seen.set(key, now);
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    sent++;
    await supabase.from('client_errors').insert({
      message,
      stack: scrub([err.stack, extra].filter(Boolean).join('\n--\n'), 8000),
      url: location.pathname.slice(0, 1000),
      user_agent: navigator.userAgent.slice(0, 500),
      app_version: APP_VERSION,
    });
  } catch {
    // reporting must never throw or report itself
  }
}

export function installErrorReporter(): void {
  window.addEventListener('error', (e) => { void reportError(e.error ?? e.message); });
  window.addEventListener('unhandledrejection', (e) => { void reportError(e.reason); });
}
