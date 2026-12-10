// Spec §8.2: how one metric changed between two checks, judged on LineVu's own status only (never on the raw value,
// whose "better" direction differs per metric). Pure, unit-tested.
import type { Grade, Metric } from '../pdf/types';

export type Verdict = 'membaik' | 'memburuk' | 'tetap' | 'berubah';
export const VERDICTS: Verdict[] = ['membaik', 'memburuk', 'tetap', 'berubah'];

interface Status { grade: Grade | null; level: number | null }
const RANK: Record<Grade, number> = { bad: 0, normal: 1, good: 2 };

/**
 * Same status → tetap. The status scale (Buruk → Normal → Baik) going up → membaik, down → memburuk.
 * Sebum (a level, neither good nor bad) or an unknown status that changes → berubah.
 */
export function verdict(metric: Metric, before: Status | null | undefined, after: Status | null | undefined): Verdict {
  if (metric === 'sebum') return (before?.level ?? null) === (after?.level ?? null) ? 'tetap' : 'berubah';
  const a = before?.grade ?? null, b = after?.grade ?? null;
  if (a === b) return 'tetap';
  if (!a || !b) return 'berubah';
  return RANK[b] > RANK[a] ? 'membaik' : 'memburuk';
}

/** "2 membaik, 1 memburuk, 7 tetap, 1 berubah" counts. */
export function verdictCounts(list: Verdict[]): Record<Verdict, number> {
  const out: Record<Verdict, number> = { membaik: 0, memburuk: 0, tetap: 0, berubah: 0 };
  for (const v of list) out[v]++;
  return out;
}

/** Checks in time order: measurement date, then the order they were saved (ids are random UUIDs, the last resort). */
export const byMeasured = <T extends { measured_at: string; created_at?: string; id: string }>(a: T, b: T) =>
  a.measured_at.localeCompare(b.measured_at) || (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id);
