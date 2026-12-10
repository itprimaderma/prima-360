import { describe, it, expect } from 'vitest';
import { formatPhone, formatRelative } from './format.ts';

describe('formatRelative', () => {
  const now = Date.parse('2026-12-10T10:00:00Z');
  it.each([
    ['2026-12-10T09:59:30Z', 'baru saja'], ['2026-12-10T09:55:00Z', '5 mnt lalu'], ['2026-12-10T07:00:00Z', '3 jam lalu'],
    ['2026-12-09T08:00:00Z', 'kemarin'], ['2026-12-06T10:00:00Z', '4 hari lalu'], ['2026-11-20T10:00:00Z', '20 Nov 2026'],
  ])('%s → %s', (at, want) => expect(formatRelative(at, now)).toBe(want));
});

describe('formatPhone', () => {
  it.each([
    ['6282230482273', '0822-3048-2273'],
    ['6281234567', '0812-3456-7'],
    ['62822*****273', '0822-****-*273'], // masked for the developer role
    ['HP tersamar', 'HP tersamar'],
    ['12345', '12345'],
  ])('%s → %s', (raw, out) => expect(formatPhone(raw)).toBe(out));
  it('keeps empty values', () => { expect(formatPhone(null)).toBeNull(); expect(formatPhone(undefined)).toBeNull(); });
});
