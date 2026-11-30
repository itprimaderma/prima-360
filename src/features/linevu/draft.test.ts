import { describe, it, expect } from 'vitest';
import { draftErrors, draftFromExtraction, draftPath, emptyDraft, getAt, setAt, toPayload } from './draft.ts';
import { METRIC_PAGES } from '../../pdf/template.ts';
import type { Field, LinevuExtraction, MetricResult } from '../../pdf/types.ts';

const f = <T>(value: T | null, confidence = 0.95, issues: string[] = []): Field<T> => ({ value, confidence, issues });

function extraction(): LinevuExtraction {
  const metrics: MetricResult[] = METRIC_PAGES.map((mp) => ({
    metric: mp.metric,
    avg: f(40), ageGroupAvg: f(45),
    grade: mp.metric === 'sebum' ? null : f('normal' as const),
    level: mp.metric === 'sebum' ? f(3) : null,
    zones: mp.zones.map((z) => ({ zone: z, value: f(40), ageGroupValue: f(45), ...(mp.indexRow ? { skinToneIndex: f(12) } : {}) })),
  }));
  return {
    measuredAt: f('2026-11-20'), name: f('Sinta'), gender: f('female' as const), birthDate: f('1990-01-15'),
    skinAge: f(31, 0.4), rednessLevel: f(2), acneLevel: f(1), skinType: f('combination' as const),
    moistureTotal: f(36), moistureTZone: f(30), moistureUZone: f(40), skinToneLevel: f(3), darkCircleLevel: f<number>(null, 0, ['tanda centang tidak jelas']),
    metrics,
  };
}

describe('draftPath', () => {
  it.each([
    ['moistureTotal', 'moisture_total'],
    ['metrics.pores.avg', 'metrics.pores.avg_value'],
    ['metrics.pores.zones.A.ageGroupValue', 'metrics.pores.zones.A.age_group_value'],
    ['metrics.skin_tone.zones.B.skinToneIndex', 'metrics.skin_tone.zones.B.skin_tone_index'],
  ])('%s → %s', (a, b) => expect(draftPath(a)).toBe(b));
});

describe('draftFromExtraction', () => {
  const { draft, flags } = draftFromExtraction(extraction(), new Date('2026-11-28'));
  it('copies values', () => {
    expect(draft).toMatchObject({ measured_at: '2026-11-20', linevu_name: 'Sinta', skin_age: 31, dark_circle_level: null });
    expect(draft.metrics.sebum).toMatchObject({ level: 3, grade: null });
    expect(draft.metrics.skin_tone.zones.A.skin_tone_index).toBe(12);
  });
  it('flags low confidence and unreadable fields', () => {
    expect(flags.skin_age).toEqual(['keyakinan rendah, cek dengan PDF']);
    expect(flags.dark_circle_level).toContain('tidak terbaca');
    expect(flags.measured_at).toBeUndefined();
  });
});

describe('draftErrors', () => {
  it('a manual (empty) draft needs date and name', () => {
    expect(draftErrors(emptyDraft())).toEqual({ measured_at: 'Tanggal ukur wajib diisi', linevu_name: 'Nama wajib diisi' });
  });
  it('rejects out-of-range values the database would refuse', () => {
    let d = setAt(emptyDraft(), 'measured_at', '2026-11-20');
    d = setAt(d, 'linevu_name', 'X');
    d = setAt(d, 'redness_level', 6);
    d = setAt(d, 'metrics.pores.zones.A.value', 12.5);
    expect(draftErrors(d, new Date('2026-11-28'))).toEqual({
      redness_level: 'Harus bilangan bulat 1–5',
      'metrics.pores.zones.A.value': 'Harus bilangan bulat 0–999',
    });
  });
});

describe('toPayload', () => {
  it('builds the save_skin_analysis payload', () => {
    const { draft } = draftFromExtraction(extraction(), new Date('2026-11-28'));
    const p = toPayload(draft, { id: 'id1', file_hash: 'h', consent: true, photoPaths: { pores: 'id1/pores.webp' }, link: null });
    expect(p).toMatchObject({ id: 'id1', file_hash: 'h', consent_confirmed: true, measured_at: '2026-11-20', link: null });
    expect(p.metrics).toHaveLength(11);
    expect(p.metrics[0]).toMatchObject({ metric: 'pores', photo_path: 'id1/pores.webp', grade: 'normal', level: null });
    expect(p.metrics.find((m) => m.metric === 'sebum')).toMatchObject({ grade: null, level: 3 });
    expect(p.metrics.find((m) => m.metric === 'pores')!.zones[0]).toEqual({ zone_code: 'A', value: 40, age_group_value: 45, skin_tone_index: null });
  });
});

describe('setAt / getAt', () => {
  it('updates nested paths immutably', () => {
    const d = emptyDraft();
    const d2 = setAt(d, 'metrics.pores.zones.A.value', 5);
    expect(getAt(d2, 'metrics.pores.zones.A.value')).toBe(5);
    expect(getAt(d, 'metrics.pores.zones.A.value')).toBeNull();
    expect(d2.metrics.wrinkles).toBe(d.metrics.wrinkles);
  });
});
