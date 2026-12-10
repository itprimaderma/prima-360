import { describe, it, expect } from 'vitest';
import { localPhone, lookupKey, sameDayChecks, type CustomerMatch } from './customerLookup.ts';

describe('lookupKey', () => {
  it.each([
    ['0812-3456-7890', '6281234567890'],
    ['+62 812 3456 7890', '6281234567890'],
    ['81234567890', '6281234567890'],
  ])('%s → %s', (raw, key) => expect(lookupKey(raw)).toBe(key));
  it.each(['', '0812', '0812****890', 'abc'])('no lookup for "%s" (incomplete or masked)', (raw) => expect(lookupKey(raw)).toBeNull());
});

describe('localPhone', () => {
  it('writes numbers the way BAs do', () => expect(localPhone('6281234567890')).toBe('081234567890'));
});

describe('sameDayChecks', () => {
  const m = { analyses: [{ id: 'a', measured_at: '2026-11-20' }, { id: 'b', measured_at: '2026-10-01' }] } as CustomerMatch;
  it('finds an earlier check on the same date', () => expect(sameDayChecks(m, '2026-11-20').map((a) => a.id)).toEqual(['a']));
  it('nothing for another date, an unknown customer or no date yet', () => {
    expect(sameDayChecks(m, '2026-11-21')).toEqual([]);
    expect(sameDayChecks(null, '2026-11-20')).toEqual([]);
    expect(sameDayChecks(m, null)).toEqual([]);
  });
});
