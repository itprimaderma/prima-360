// §6.6 "Analisis Kulit": grouping per subject, chart series and two-date comparison. Pure, unit-tested.
import type { Grade, Metric, SkinType } from '../../pdf/types';
import { byMeasured } from '../../domain/skin-verdict';

export interface ZoneRow { zone_code: string; value: number | null; age_group_value: number | null; skin_tone_index: number | null }
export interface MetricRow {
  metric: Metric; avg_value: number | null; age_group_avg: number | null; grade: Grade | null; level: number | null;
  photo_path: string | null; skin_metric_zones: ZoneRow[];
}
export interface AnalysisRow {
  id: string; measured_at: string; created_at?: string; customer_id?: string | null; linevu_name: string; linevu_birth_date: string | null; linevu_gender: string | null;
  skin_age: number | null; skin_type: SkinType | null; redness_level: number | null; acne_level: number | null;
  moisture_total: number | null; moisture_t_zone: number | null; moisture_u_zone: number | null;
  skin_tone_level: number | null; dark_circle_level: number | null; skin_metrics: MetricRow[];
}
export interface Subject { key: string; name: string; birthDate: string | null; analyses: AnalysisRow[] }

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '');

/**
 * One phone number can be shared by family members (R8). Analyses are grouped per subject: the LineVu birth date
 * (verified by the BA) identifies a person; without it, the normalised name does. Oldest first inside a subject.
 */
export function groupBySubject(rows: AnalysisRow[]): Subject[] {
  const groups = new Map<string, AnalysisRow[]>();
  for (const r of rows) {
    const key = r.linevu_birth_date ? `b:${r.linevu_birth_date}` : `n:${norm(r.linevu_name)}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([key, list]) => {
      const analyses = [...list].sort(byMeasured);
      const last = analyses[analyses.length - 1];
      return { key, name: last.linevu_name, birthDate: last.linevu_birth_date, analyses };
    })
    .sort((a, b) => b.analyses.length - a.analyses.length || a.name.localeCompare(b.name));
}

export const metricOf = (a: AnalysisRow, m: Metric) => a.skin_metrics.find((x) => x.metric === m);

/** Skin age and moisture over time. */
export const trendSeries = (analyses: AnalysisRow[]) => analyses.map((a) => ({
  date: a.measured_at, skin_age: a.skin_age, moisture_total: a.moisture_total,
  moisture_t_zone: a.moisture_t_zone, moisture_u_zone: a.moisture_u_zone,
}));

/** One metric: the customer's average versus the age-group average over time. */
export const metricSeries = (analyses: AnalysisRow[], m: Metric) => analyses.map((a) => {
  const x = metricOf(a, m);
  return { date: a.measured_at, value: x?.avg_value ?? null, age: x?.age_group_avg ?? null };
});

const delta = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null ? null : b - a);

/** Two-date comparison of one metric (B − A), zone by zone. */
export function compareMetric(a: AnalysisRow, b: AnalysisRow, m: Metric) {
  const ma = metricOf(a, m), mb = metricOf(b, m);
  const zones = [...new Set([...(ma?.skin_metric_zones ?? []), ...(mb?.skin_metric_zones ?? [])].map((z) => z.zone_code))].sort();
  const zoneOf = (x: MetricRow | undefined, z: string) => x?.skin_metric_zones.find((r) => r.zone_code === z)?.value ?? null;
  return {
    avg: { a: ma?.avg_value ?? null, b: mb?.avg_value ?? null, delta: delta(ma?.avg_value, mb?.avg_value) },
    grade: { a: ma?.grade ?? null, b: mb?.grade ?? null },
    level: { a: ma?.level ?? null, b: mb?.level ?? null },
    zones: zones.map((z) => ({ zone: z, a: zoneOf(ma, z), b: zoneOf(mb, z), delta: delta(zoneOf(ma, z), zoneOf(mb, z)) })),
  };
}

/** FR-D3 style "masalah kulit": metrics graded Bad in an analysis. */
export const badMetrics = (a: AnalysisRow) => a.skin_metrics.filter((m) => m.grade === 'bad').map((m) => m.metric);

/** Age in whole years on a date. */
export function ageOn(birth: string | null, on: string): number | null {
  if (!birth) return null;
  const [by, bm, bd] = birth.split('-').map(Number), [y, m, d] = on.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}
