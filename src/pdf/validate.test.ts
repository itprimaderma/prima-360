import { describe, it, expect } from 'vitest';
import { validateExtraction } from './validate.ts';
import { parseUsDate } from './extract.ts';
import type { Field, LinevuExtraction, MetricResult } from './types.ts';

const f = <T>(value: T | null): Field<T> => ({ value, confidence: 1, issues: [] });
const metric = (avg: number): MetricResult => ({ metric: 'pores', avg: f(avg), ageGroupAvg: f(28), grade: f('good'), level: null });
const base = (over: Partial<LinevuExtraction> = {}): LinevuExtraction => ({
  measuredAt: f('2025-05-16'), name: f('X'), gender: f('female'), birthDate: f('1990-01-15'),
  skinAge: f(26), rednessLevel: f(3), acneLevel: f(1), skinType: f('dry'),
  moistureTotal: f(18), moistureTZone: f(15), moistureUZone: f(21),
  skinToneLevel: f(3), darkCircleLevel: f(1), metrics: [metric(27)], ...over,
});
const today = new Date('2026-11-26');

describe('parseUsDate', () => {
  it('reads MM/DD/YYYY', () => expect(parseUsDate('05/16/2025')).toBe('2025-05-16'));
  it('tolerates spaces', () => expect(parseUsDate('29 (01 / 15 / 1990)')).toBe('1990-01-15'));
  it('rejects month > 12', () => expect(parseUsDate('16/05/2025')).toBeNull());
});

describe('validateExtraction', () => {
  it('accepts a clean extraction', () => expect(validateExtraction(base(), today)).toEqual([]));
  it('flags an Avg outside the metric range', () => {
    const p = validateExtraction(base({ metrics: [metric(5000)] }), today);
    expect(p.map((x) => x.path)).toContain('metrics.pores.avg');
  });
  it('accepts moisture above the printed /30% scale (seen: 36%, 60%)', () =>
    expect(validateExtraction(base({ moistureTZone: f(60) }), today)).toEqual([]));
  it('flags a future measurement date', () =>
    expect(validateExtraction(base({ measuredAt: f('2027-01-01') }), today)[0].path).toBe('measuredAt'));
  it('flags unread fields', () =>
    expect(validateExtraction(base({ skinAge: f<number>(null) }), today)[0]).toEqual({ path: 'skinAge', message: 'tidak terbaca' }));
});
