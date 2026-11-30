import { describe, it, expect } from 'vitest';
import { ageOn, badMetrics, compareMetric, groupBySubject, metricSeries, trendSeries, type AnalysisRow } from './skin.ts';

const a = (id: string, measured_at: string, name: string, birth: string | null, poresAvg: number, zones: [string, number][]): AnalysisRow => ({
  id, measured_at, linevu_name: name, linevu_birth_date: birth, linevu_gender: 'female', skin_age: 30, skin_type: 'oily',
  redness_level: 2, acne_level: 1, moisture_total: 30, moisture_t_zone: 25, moisture_u_zone: 35, skin_tone_level: 3, dark_circle_level: 2,
  skin_metrics: [
    { metric: 'pores', avg_value: poresAvg, age_group_avg: 40, grade: poresAvg > 50 ? 'bad' : 'normal', level: null, photo_path: `${id}/pores.webp`,
      skin_metric_zones: zones.map(([zone_code, value]) => ({ zone_code, value, age_group_value: 40, skin_tone_index: null })) },
  ],
});

// fictional people
const mom1 = a('m1', '2026-01-10', 'Sinta', '1980-03-01', 55, [['A', 60], ['B', 50]]);
const mom2 = a('m2', '2026-06-10', 'Sinta W.', '1980-03-01', 45, [['A', 48], ['B', 42]]);
const kid = a('k1', '2026-03-05', 'Rara', '2005-07-20', 30, [['A', 30]]);

describe('groupBySubject', () => {
  it('splits a shared number per person (birth date), oldest first, latest name as label', () => {
    const s = groupBySubject([mom2, kid, mom1]);
    expect(s.map((x) => [x.name, x.analyses.map((y) => y.id)])).toEqual([['Sinta W.', ['m1', 'm2']], ['Rara', ['k1']]]);
  });
  it('without a birth date falls back to the normalised name', () => {
    const s = groupBySubject([{ ...kid, linevu_birth_date: null }, { ...kid, id: 'k2', linevu_name: 'RARA ', linevu_birth_date: null }]);
    expect(s).toHaveLength(1);
  });
});

describe('series and comparison', () => {
  it('trend and metric series follow the analyses', () => {
    expect(trendSeries([mom1, mom2]).map((p) => p.date)).toEqual(['2026-01-10', '2026-06-10']);
    expect(metricSeries([mom1, mom2], 'pores')).toEqual([
      { date: '2026-01-10', value: 55, age: 40 }, { date: '2026-06-10', value: 45, age: 40 },
    ]);
  });
  it('compareMetric gives B − A per zone', () => {
    const c = compareMetric(mom1, mom2, 'pores');
    expect(c.avg).toEqual({ a: 55, b: 45, delta: -10 });
    expect(c.zones).toEqual([{ zone: 'A', a: 60, b: 48, delta: -12 }, { zone: 'B', a: 50, b: 42, delta: -8 }]);
    expect(compareMetric(mom1, mom2, 'sebum').avg).toEqual({ a: null, b: null, delta: null });
  });
  it('badMetrics and ageOn', () => {
    expect(badMetrics(mom1)).toEqual(['pores']);
    expect(badMetrics(mom2)).toEqual([]);
    expect(ageOn('1980-03-01', '2026-02-28')).toBe(45);
    expect(ageOn('1980-03-01', '2026-03-01')).toBe(46);
    expect(ageOn(null, '2026-03-01')).toBeNull();
  });
});
