// Verification-screen model (FR-L1/L2): parser output → editable draft with flagged fields → save payload.
// Pure functions, unit-tested.
import { METRIC_PAGES } from '../../pdf/template.ts';
import { validateExtraction } from '../../pdf/validate.ts';
import type { Field, Grade, LinevuExtraction, Metric, SkinType } from '../../pdf/types.ts';

export type Num = number | null;
export interface MetricDraft { avg_value: Num; age_group_avg: Num; grade: Grade | null; level: Num }
export interface Draft {
  measured_at: string | null;
  linevu_name: string;
  linevu_gender: 'female' | 'male' | null;
  linevu_birth_date: string | null;
  skin_age: Num;
  redness_level: Num;
  acne_level: Num;
  skin_type: SkinType | null;
  moisture_total: Num;
  moisture_t_zone: Num;
  moisture_u_zone: Num;
  skin_tone_level: Num;
  dark_circle_level: Num;
  metrics: Record<Metric, MetricDraft>;
}
/** Draft path (e.g. "skin_age", "metrics.pores.avg_value") → reasons to double-check it. */
export type Flags = Record<string, string[]>;

const LOW_CONFIDENCE = 0.7;
export const isSebum = (m: Metric) => m === 'sebum';

export function emptyDraft(): Draft {
  const metrics = {} as Record<Metric, MetricDraft>;
  for (const mp of METRIC_PAGES) {
    metrics[mp.metric] = { avg_value: null, age_group_avg: null, grade: null, level: null };
  }
  return {
    measured_at: null, linevu_name: '', linevu_gender: null, linevu_birth_date: null, skin_age: null,
    redness_level: null, acne_level: null, skin_type: null, moisture_total: null, moisture_t_zone: null,
    moisture_u_zone: null, skin_tone_level: null, dark_circle_level: null, metrics,
  };
}

// parser field names → draft keys
const TOP: Record<string, keyof Draft> = {
  measuredAt: 'measured_at', name: 'linevu_name', gender: 'linevu_gender', birthDate: 'linevu_birth_date',
  skinAge: 'skin_age', rednessLevel: 'redness_level', acneLevel: 'acne_level', skinType: 'skin_type',
  moistureTotal: 'moisture_total', moistureTZone: 'moisture_t_zone', moistureUZone: 'moisture_u_zone',
  skinToneLevel: 'skin_tone_level', darkCircleLevel: 'dark_circle_level',
};
const SUB: Record<string, string> = { avg: 'avg_value', ageGroupAvg: 'age_group_avg', grade: 'grade', level: 'level' };

/** "metrics.pores.ageGroupAvg" → "metrics.pores.age_group_avg"; "moistureTotal" → "moisture_total". */
export function draftPath(parserPath: string): string {
  const parts = parserPath.split('.');
  if (parts[0] !== 'metrics') return TOP[parts[0]] ?? parserPath;
  return parts.map((p, i) => (i >= 2 && SUB[p] ? SUB[p] : p)).join('.');
}

export function draftFromExtraction(ex: LinevuExtraction, today = new Date()): { draft: Draft; flags: Flags } {
  const draft = emptyDraft();
  const flags: Flags = {};
  const flag = (path: string, msg: string) => { (flags[path] ??= []).includes(msg) || flags[path].push(msg); };
  const take = <T>(path: string, f: Field<T> | null | undefined): T | null => {
    if (!f) return null;
    if (f.value !== null && f.confidence < LOW_CONFIDENCE) flag(path, 'keyakinan rendah, cek dengan PDF');
    return f.value;
  };

  for (const [k, key] of Object.entries(TOP)) {
    const v = take(key, (ex as any)[k] as Field<any>);
    (draft as any)[key] = key === 'linevu_name' ? (v ?? '') : v;
  }
  for (const m of ex.metrics) {
    const md = draft.metrics[m.metric];
    const base = `metrics.${m.metric}`;
    md.avg_value = take(`${base}.avg_value`, m.avg);
    md.age_group_avg = take(`${base}.age_group_avg`, m.ageGroupAvg);
    md.grade = take(`${base}.grade`, m.grade);
    md.level = take(`${base}.level`, m.level);
  }
  for (const p of validateExtraction(ex, today)) flag(draftPath(p.path), p.message);
  // spec §8.1: a name read by OCR is always checked by the BA (letters are easy to misread, and it names a person)
  flag('linevu_name', 'nama hasil baca teks: selalu cocokkan dengan PDF');
  return { draft, flags };
}

const RANGES: [string, number, number][] = [
  ['redness_level', 1, 5], ['acne_level', 1, 5], ['skin_tone_level', 1, 6], ['dark_circle_level', 1, 4],
  ['moisture_total', 0, 100], ['moisture_t_zone', 0, 100], ['moisture_u_zone', 0, 100], ['skin_age', 1, 120],
];

/** Problems that block saving (database constraints and required fields). Path → message. */
export function draftErrors(d: Draft, today = new Date()): Record<string, string> {
  const e: Record<string, string> = {};
  if (!d.measured_at) e.measured_at = 'Tanggal ukur wajib diisi';
  else if (d.measured_at > today.toISOString().slice(0, 10)) e.measured_at = 'Tanggal ukur tidak boleh di masa depan';
  if (!d.linevu_name.trim()) e.linevu_name = 'Nama wajib diisi';
  if (d.linevu_birth_date && d.measured_at && d.linevu_birth_date >= d.measured_at) e.linevu_birth_date = 'Tanggal lahir harus sebelum tanggal ukur';
  for (const [k, lo, hi] of RANGES) {
    const v = (d as any)[k] as Num;
    if (v !== null && (!Number.isInteger(v) || v < lo || v > hi)) e[k] = `Harus bilangan bulat ${lo}–${hi}`;
  }
  for (const [metric, md] of Object.entries(d.metrics)) {
    const base = `metrics.${metric}`;
    const num = (path: string, v: Num) => {
      if (v !== null && (!Number.isInteger(v) || v < 0 || v > 999)) e[path] = 'Harus bilangan bulat 0–999';
    };
    num(`${base}.avg_value`, md.avg_value);
    num(`${base}.age_group_avg`, md.age_group_avg);
    if (md.level !== null && (md.level < 1 || md.level > 5)) e[`${base}.level`] = 'Level 1–5';
  }
  return e;
}

export type Link =
  | { mode: 'existing'; customer_id: string; score?: number | null; reason?: string }
  | { mode: 'new'; display_name: string; phone_normalized: string | null }
  | null;

export interface ImportMeta { file_hash: string; consent: boolean; phone: string; customer_name: string; link_mode: 'auto' | 'review' }

/** The `data` part sent to the server function linevu-save (validated again there: netlify/lib/linevu.ts). */
export function toImportData(d: Draft, o: ImportMeta) {
  const { metrics, ...top } = d;
  return {
    ...top,
    ...o,
    linevu_name: d.linevu_name.trim(),
    customer_name: o.customer_name.trim(),
    metrics: Object.fromEntries(METRIC_PAGES.map(({ metric }) => {
      const m = metrics[metric];
      return [metric, {
        avg_value: m.avg_value, age_group_avg: m.age_group_avg,
        grade: isSebum(metric) ? null : m.grade,
        level: isSebum(metric) ? m.level : null,
      }];
    })),
  };
}

/** Immutable update of a draft at a dotted path. */
export function setAt(d: Draft, path: string, value: unknown): Draft {
  const parts = path.split('.');
  const clone = (o: any, i: number): any => {
    if (i === parts.length - 1) return { ...o, [parts[i]]: value };
    return { ...o, [parts[i]]: clone(o[parts[i]], i + 1) };
  };
  return clone(d, 0);
}

export const getAt = (d: Draft, path: string): any => path.split('.').reduce((o: any, k) => o?.[k], d);
