// FR-L1 automatic checks. Every problem is shown on the verification screen; nothing here blocks saving.
import type { LinevuExtraction, Metric } from './types.ts';

export interface Problem {
  path: string; // e.g. "metrics.pores.avg", "moistureTotal"
  message: string;
}

/** Plausible value ranges per metric (zone values and averages). Generous; tighten as data accumulates. */
export const METRIC_RANGE: Record<Metric, [number, number]> = {
  pores: [0, 100],
  wrinkles: [0, 100],
  hidden_wrinkles: [0, 100],
  pigmentation: [0, 100],
  melanin: [0, 100],
  red: [0, 100],
  brown: [0, 100],
  sebum: [0, 100],
  porphyrin: [0, 100],
  skin_tone: [0, 100],
  radiance: [0, 100],
};

export function validateExtraction(d: LinevuExtraction, today = new Date()): Problem[] {
  const out: Problem[] = [];
  const add = (path: string, message: string) => out.push({ path, message });

  for (const [path, f] of Object.entries(d)) {
    if (path === 'metrics') continue;
    const fld = f as { value: unknown; issues: string[] };
    if (fld.value === null) add(path, 'tidak terbaca');
    for (const i of fld.issues) if (fld.value !== null) add(path, i);
  }

  if (d.measuredAt.value && d.measuredAt.value > today.toISOString().slice(0, 10)) add('measuredAt', 'tanggal ukur di masa depan');
  if (d.birthDate.value && d.measuredAt.value && d.birthDate.value >= d.measuredAt.value) add('birthDate', 'tanggal lahir setelah tanggal ukur');
  for (const k of ['moistureTotal', 'moistureTZone', 'moistureUZone'] as const) {
    const x = d[k].value;
    // the printed scale says "/ 30%" but real readings exceed it (36%, 60% seen in samples)
    if (x !== null && (x < 0 || x > 100)) add(k, `kelembapan ${x}% di luar 0–100`);
  }
  if (d.skinAge.value !== null && (d.skinAge.value < 5 || d.skinAge.value > 100)) add('skinAge', `usia kulit ${d.skinAge.value} tidak wajar`);

  for (const m of d.metrics) {
    const base = `metrics.${m.metric}`;
    const [lo, hi] = METRIC_RANGE[m.metric];
    const check = (path: string, f: { value: number | null; issues: string[] }) => {
      if (f.value === null) add(path, 'tidak terbaca');
      else if (f.value < lo || f.value > hi) add(path, `nilai ${f.value} di luar ${lo}–${hi}`);
      for (const i of f.issues) if (f.value !== null) add(path, i);
    };
    check(`${base}.avg`, m.avg);
    check(`${base}.ageGroupAvg`, m.ageGroupAvg);
    for (const z of m.zones) {
      check(`${base}.zones.${z.zone}.value`, z.value);
      check(`${base}.zones.${z.zone}.ageGroupValue`, z.ageGroupValue);
      if (z.skinToneIndex) check(`${base}.zones.${z.zone}.skinToneIndex`, z.skinToneIndex);
    }
    // Avg ≈ mean of zone values (±1)
    const vals = m.zones.map((z) => z.value.value);
    if (m.avg.value !== null && vals.every((x) => x !== null)) {
      const mean = (vals as number[]).reduce((a, b) => a + b, 0) / vals.length;
      if (Math.abs(mean - m.avg.value) > 1) add(`${base}.avg`, `Avg ${m.avg.value} ≠ rata-rata zona ${mean.toFixed(1)}`);
    }
    if (m.grade && m.grade.value === null) add(`${base}.grade`, 'grade tidak terbaca');
    if (m.level && m.level.value === null) add(`${base}.level`, 'level tidak terbaca');
  }
  return out;
}
