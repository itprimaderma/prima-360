// FR-A1: users log in with a username; Supabase Auth needs an email, so we map to a synthetic one.
export const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const DOMAIN = 'users.internal.invalid';

export function normalizeUsername(u: string): string {
  return u.trim().toLowerCase();
}

export function usernameToEmail(u: string): string {
  return `${normalizeUsername(u)}@${DOMAIN}`;
}

export function validateUsername(u: string): string | null {
  return USERNAME_RE.test(normalizeUsername(u))
    ? null
    : 'Username 3–32 karakter: huruf kecil, angka, titik, garis bawah, atau tanda hubung.';
}

export const MIN_PASSWORD = 10; // FR-A3, mirrors supabase/config.jsonc

export function validatePassword(p: string): string | null {
  return p.length >= MIN_PASSWORD ? null : `Password minimal ${MIN_PASSWORD} karakter.`;
}

// order = from least to most access; developer is the hidden technical, read-only role
export const ROLES = ['ba', 'supervisor', 'admin', 'super_admin', 'developer'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = {
  ba: 'Beauty Advisor', supervisor: 'Supervisor', admin: 'Admin', super_admin: 'Super Admin', developer: 'Developer',
};
