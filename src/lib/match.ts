// E18: forgiving text match for the command palette: every word of the query must appear somewhere
// (case- and accent-insensitive), so "fol wa" finds "Follow Up · whatsapp".
export const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function matches(query: string, ...texts: (string | undefined)[]): boolean {
  const hay = normalize(texts.filter(Boolean).join(' '));
  return normalize(query).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/** Rank: label starting with the query first, then label containing it, then keyword-only matches. */
export function rank(query: string, label: string): number {
  const q = normalize(query.trim()), l = normalize(label);
  return l.startsWith(q) ? 0 : l.includes(q) ? 1 : 2;
}

/** Looks like a phone number search (then customers go first). */
export const looksLikePhone = (q: string) => /^\+?[\d\s-]{4,}$/.test(q.trim());
