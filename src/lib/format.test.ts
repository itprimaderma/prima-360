import { describe, it, expect } from 'vitest';
import { formatRelative } from './format.ts';

describe('formatRelative', () => {
  const now = Date.parse('2026-12-10T10:00:00Z');
  it.each([
    ['2026-12-10T09:59:30Z', 'baru saja'], ['2026-12-10T09:55:00Z', '5 mnt lalu'], ['2026-12-10T07:00:00Z', '3 jam lalu'],
    ['2026-12-09T08:00:00Z', 'kemarin'], ['2026-12-06T10:00:00Z', '4 hari lalu'], ['2026-11-20T10:00:00Z', '20 Nov 2026'],
  ])('%s → %s', (at, want) => expect(formatRelative(at, now)).toBe(want));
});
