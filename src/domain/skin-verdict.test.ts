import { describe, expect, it } from 'vitest';
import { byMeasured, verdict, verdictCounts } from './skin-verdict';
import { darkCircleLabel, fitzpatrickLabel } from './skin-labels';

const g = (grade: 'good' | 'normal' | 'bad' | null) => ({ grade, level: null });
const l = (level: number | null) => ({ grade: null, level });

describe('verdict (spec §8.2)', () => {
  it('same status is tetap', () => {
    expect(verdict('pores', g('normal'), g('normal'))).toBe('tetap');
    expect(verdict('pores', g(null), g(null))).toBe('tetap');
  });
  it('up the Buruk → Normal → Baik scale is membaik, down is memburuk', () => {
    expect(verdict('wrinkles', g('bad'), g('normal'))).toBe('membaik');
    expect(verdict('wrinkles', g('bad'), g('good'))).toBe('membaik');
    expect(verdict('wrinkles', g('good'), g('normal'))).toBe('memburuk');
    expect(verdict('wrinkles', g('normal'), g('bad'))).toBe('memburuk');
  });
  it('an unknown status that changes is berubah', () => {
    expect(verdict('red', g(null), g('good'))).toBe('berubah');
    expect(verdict('red', g('bad'), undefined)).toBe('berubah');
  });
  it('sebum is a level, never better or worse', () => {
    expect(verdict('sebum', l(2), l(2))).toBe('tetap');
    expect(verdict('sebum', l(1), l(3))).toBe('berubah');
    expect(verdict('sebum', l(3), l(1))).toBe('berubah');
    expect(verdict('sebum', l(null), l(4))).toBe('berubah');
  });
  it('counts every verdict', () => {
    expect(verdictCounts(['membaik', 'tetap', 'tetap', 'berubah'])).toEqual({ membaik: 1, memburuk: 0, tetap: 2, berubah: 1 });
  });
  it('orders by date, then by the time saved, then id', () => {
    const rows = [
      { id: 'b', measured_at: '2026-12-01', created_at: '2026-12-01T09:00:00Z' }, { id: 'c', measured_at: '2026-11-01', created_at: '2026-12-02T09:00:00Z' },
      { id: 'a', measured_at: '2026-12-01', created_at: '2026-12-01T10:00:00Z' }, { id: 'd', measured_at: '2026-12-01', created_at: '2026-12-01T10:00:00Z' },
    ];
    expect([...rows].sort(byMeasured).map((r) => r.id)).toEqual(['c', 'b', 'a', 'd']);
  });
});

describe('labels', () => {
  it('Fitzpatrick runs opposite to the page 3 scale', () => {
    expect(fitzpatrickLabel(1)).toBe('Tipe VI');
    expect(fitzpatrickLabel(3)).toBe('Tipe IV');
    expect(fitzpatrickLabel(6)).toBe('Tipe I');
    expect(fitzpatrickLabel(null)).toBe('—');
    expect(fitzpatrickLabel(7)).toBe('—');
  });
  it('dark circle names the colour', () => {
    expect(darkCircleLabel(1)).toBe('Level 1 · hijau (paling ringan)');
    expect(darkCircleLabel(4)).toBe('Level 4 · merah (paling berat)');
    expect(darkCircleLabel(0)).toBe('—');
  });
});
