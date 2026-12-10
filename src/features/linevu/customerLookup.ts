// Customer lookup while importing (spec docs/fitur-linevu-import §6.4 cari-customer, §8). Pure helpers, unit-tested.
import { normalizePhone } from '../../lib/phone.ts';

export interface CustomerMatch {
  id: string;
  display_name: string;
  phone_normalized: string;
  has_jubelio: boolean;
  has_linevu: boolean;
  gender: 'female' | 'male' | null;
  birth_date: string | null;
  analyses: { id: string; measured_at: string }[];
}

/** The number to look up: only once it is a complete, valid Indonesian number (≥ 10 digits). */
export function lookupKey(raw: string): string | null {
  const p = normalizePhone(raw);
  return p.status === 'valid' ? p.normalized : null;
}

/** "6281234567890" → "081234567890" (how BAs write numbers). */
export const localPhone = (n: string) => (n.startsWith('62') ? `0${n.slice(2)}` : n);

/** Earlier checks of this customer on the date being imported (spec §8: warn, do not block). */
export const sameDayChecks = (m: CustomerMatch | null | undefined, measuredAt: string | null) =>
  m && measuredAt ? m.analyses.filter((a) => a.measured_at === measuredAt) : [];
