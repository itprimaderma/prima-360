// Phone normalisation (PRD §7.2). The normalised number is the customer merge key.

export type PhoneStatus = 'valid' | 'masked' | 'missing';

export interface NormalizedPhone {
  /** 62… digits, or null when the number cannot be used for matching */
  normalized: string | null;
  status: PhoneStatus;
  /** original value, kept for audit */
  raw: string | null;
}

// Marketplaces mask numbers like "******7890" or "0812xxxx890"; "•" seen in some UIs.
const MASK = /[*xX•]/;

export function normalizePhone(raw: string | null | undefined): NormalizedPhone {
  const r = raw?.trim() || null;
  if (!r) return { normalized: null, status: 'missing', raw: null };
  if (MASK.test(r)) return { normalized: null, status: 'masked', raw: r };
  let d = r.replace(/\D/g, '');
  if (!d) return { normalized: null, status: 'missing', raw: r };
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  // 62 + 8xx… mobile/landline: 10–14 digits in total
  const valid = d.startsWith('62') && d.length >= 10 && d.length <= 14;
  return valid ? { normalized: d, status: 'valid', raw: r } : { normalized: null, status: 'missing', raw: r };
}
