// Pure part of the customer edit form (kept apart from the Supabase client so it can be unit-tested).
import { normalizePhone } from '../../lib/phone';

export type Field = 'display_name' | 'phone' | 'gender' | 'birth_date' | 'email' | 'address_text';
export type Values = Record<Field, string>;

/** Only the fields that changed, in the form the database expects (phone as 62…, empty = cleared). */
export function changedFields(before: Values, after: Values): { patch: Partial<Values>; errors: Partial<Record<Field, string>> } {
  const patch: Partial<Values> = {}, errors: Partial<Record<Field, string>> = {};
  for (const k of Object.keys(after) as Field[]) {
    const v = after[k].trim();
    if (v === before[k].trim()) continue;
    if (k === 'phone') {
      if (!v) { patch.phone = ''; continue; }
      const p = normalizePhone(v);
      if (p.status !== 'valid') { errors.phone = 'Nomor HP tidak valid (mis. 0812…)'; continue; }
      if (before.phone && normalizePhone(before.phone).normalized === p.normalized) continue; // same number, other spelling
      patch.phone = p.normalized!;
    } else patch[k] = v;
  }
  if (!after.display_name.trim()) errors.display_name = 'Nama wajib diisi';
  return { patch, errors };
}
