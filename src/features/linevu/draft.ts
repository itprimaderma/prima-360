// Verification-screen model (FR-L1/L2): parser output → editable draft with flagged fields → save payload.
// Pure functions, unit-tested.
import { METRIC_PAGES } from '../../pdf/template.ts';
import { validateExtraction } from '../../pdf/validate.ts';
import type { Field, Grade, LinevuExtraction, Metric, SkinType } from '../../pdf/types.ts';

export type Num = number | null;
export interface ZoneDraft { value: Num; age_group_value: Num; skin_tone_index: Num }
export interface MetricDraft { avg_value: Num; age_group_avg: Num; grade: Grade | null; level: Num; zones: Record<string, ZoneDraft> }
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
/** Draft path (e.g. "skin_age", "metrics.pores.zones.A.value") → reasons to double-check it. */
export type Flags = Record<string, string[]>;

const LOW_CONFIDENCE = 0.7;
export const hasToneIndex = (m: Metric) => METRIC_PAGES.find((p) => p.metric === m)?.indexRow !== undefined;
export const isSebum = (m: Metric) => m === 'sebum';

export function emptyDraft(): Draft {
  const metrics = {} as Record<Metric, MetricDraft>;
  for (const mp of METRIC_PAGES) {
    metrics[mp.metric] = {
      avg_value: null, age_group_avg: null, grade: null, level: null,
      zones: Object.fromEntries(mp.zones.map((z) => [z, { value: null, age_group_value: null, skin_tone_index: null }])),
    };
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
const SUB: Record<string, string> = {
  avg: 'avg_value', ageGroupAvg: 'age_group_avg', grade: 'grade', level: 'level',
  value: 'value', ageGroupValue: 'age_group_value', skinToneIndex: 'skin_tone_index',
};

/** "metrics.pores.zones.A.ageGroupValue" → "metrics.pores.zones.A.age_group_value"; "moistureTotal" → "moisture_total". */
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
    for (const z of m.zones) {
      const zp = `${base}.zones.${z.zone}`;
      md.zones[z.zone] = {
        value: take(`${zp}.value`, z.value),
        age_group_value: take(`${zp}.age_group_value`, z.ageGroupValue),
        skin_tone_index: take(`${zp}.skin_tone_index`, z.skinToneIndex),
      };
    }
  }
  for (const p of validateExtraction(ex, today)) flag(draftPath(p.path), p.message);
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
    for (const [z, zd] of Object.entries(md.zones)) {
      num(`${base}.zones.${z}.value`, zd.value);
      num(`${base}.zones.${z}.age_group_value`, zd.age_group_value);
      num(`${base}.zones.${z}.skin_tone_index`, zd.skin_tone_index);
    }
  }
  return e;
}

export type Link =
  | { mode: 'existing'; customer_id: string; score?: number | null; reason?: string }
  | { mode: 'new'; display_name: string; phone_normalized: string | null }
  | null;

export function toPayload(d: Draft, o: { id: string; file_hash: string; consent: boolean; photoPaths: Partial<Record<Metric, string>>; link: Link }) {
  const { metrics, ...top } = d;
  return {
    ...top,
    linevu_name: d.linevu_name.trim(),
    id: o.id,
    file_hash: o.file_hash,
    consent_confirmed: o.consent,
    link: o.link,
    metrics: METRIC_PAGES.map(({ metric }) => {
      const m = metrics[metric];
      return {
        metric,
        avg_value: m.avg_value, age_group_avg: m.age_group_avg,
        grade: isSebum(metric) ? null : m.grade,
        level: isSebum(metric) ? m.level : null,
        photo_path: o.photoPaths[metric] ?? null,
        zones: Object.entries(m.zones).map(([zone_code, z]) => ({
          zone_code, value: z.value, age_group_value: z.age_group_value,
          skin_tone_index: hasToneIndex(metric) ? z.skin_tone_index : null,
        })),
      };
    }),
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
