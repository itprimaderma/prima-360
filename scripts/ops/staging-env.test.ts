import { describe, it, expect } from 'vitest';
import { checkStaging, parseEnv } from './staging-env.ts';

const ok = parseEnv(`# staging
STAGING_PROJECT_REF=abcstaging
VITE_SUPABASE_URL=https://abcstaging.supabase.co
VITE_SUPABASE_ANON_KEY="anon"
SUPABASE_URL=https://abcstaging.supabase.co
SUPABASE_SERVICE_ROLE_KEY=svc
`);

describe('staging env check', () => {
  it('accepts a complete staging file', () => {
    expect(checkStaging(ok, 'https://prodref.supabase.co')).toEqual([]);
  });
  it('refuses missing keys (they would fall back to production)', () => {
    const { SUPABASE_SERVICE_ROLE_KEY: _drop, ...rest } = ok;
    expect(checkStaging(rest)).toEqual(['SUPABASE_SERVICE_ROLE_KEY belum diisi di .env.staging']);
  });
  it('refuses production URLs', () => {
    const bad = { ...ok, SUPABASE_URL: 'https://prodref.supabase.co' };
    expect(checkStaging(bad, 'https://prodref.supabase.co/')).toEqual(['SUPABASE_URL bukan milik project staging (abcstaging)', 'SUPABASE_URL sama dengan production']);
  });
});
