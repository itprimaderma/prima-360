// F23: staging = a second Supabase project (office account) to try migrations and features on before production.
// Its keys live in .env.staging (git-ignored). Missing keys would silently fall back to production values from
// .env, so every staging entry point checks the file first and refuses to run when it is incomplete.
import { existsSync, readFileSync } from 'node:fs';

export const STAGING_FILE = '.env.staging';
export const STAGING_KEYS = ['STAGING_PROJECT_REF', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;

export function parseEnv(text: string): Record<string, string> {
  return Object.fromEntries([...text.matchAll(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\r\n]*)"?\s*$/gm)].map((m) => [m[1], m[2].trim()]));
}

/** Problems with the staging file (empty = fine). `prodUrl` is the production SUPABASE_URL from .env. */
export function checkStaging(staging: Record<string, string>, prodUrl?: string): string[] {
  const problems = STAGING_KEYS.filter((k) => !staging[k]).map((k) => `${k} belum diisi di ${STAGING_FILE}`);
  const ref = staging.STAGING_PROJECT_REF;
  for (const k of ['VITE_SUPABASE_URL', 'SUPABASE_URL'] as const) {
    const v = staging[k];
    if (!v || !ref) continue;
    if (!v.includes(ref)) problems.push(`${k} bukan milik project staging (${ref})`);
    if (prodUrl && v.replace(/\/$/, '') === prodUrl.replace(/\/$/, '')) problems.push(`${k} sama dengan production`);
  }
  return problems;
}

/** Loads .env.staging over .env for scripts (process.loadEnvFile never overrides keys already set). */
export function loadStagingEnv(): void {
  if (!existsSync(STAGING_FILE)) throw new Error(`${STAGING_FILE} belum ada. Lihat docs/staging.md`);
  const prod = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};
  const problems = checkStaging(parseEnv(readFileSync(STAGING_FILE, 'utf8')), prod.SUPABASE_URL);
  if (problems.length) throw new Error(`Staging belum siap:\n- ${problems.join('\n- ')}`);
  process.loadEnvFile(STAGING_FILE);
  if (existsSync('.env')) process.loadEnvFile('.env');
}
