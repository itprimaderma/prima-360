import { describe, it, expect } from 'vitest';
import { looksLikePhone, matches, rank } from './match.ts';

describe('palette matching', () => {
  it('every word must match, any order, accents ignored', () => {
    expect(matches('fol wa', 'Follow Up', 'whatsapp wa pesan')).toBe(true);
    expect(matches('whats fol', 'Follow Up', 'whatsapp')).toBe(true);
    expect(matches('fol sync', 'Follow Up', 'whatsapp')).toBe(false);
    expect(matches('creme', 'Crème')).toBe(true);
    expect(matches('', 'apa saja')).toBe(true);
  });
  it('ranks label prefix over contains over keywords', () => {
    expect(rank('pel', 'Pelanggan')).toBe(0);
    expect(rank('gan', 'Pelanggan')).toBe(1);
    expect(rank('csv', 'Pelanggan')).toBe(2);
  });
  it('phone-like queries', () => {
    expect(looksLikePhone('0812 3456')).toBe(true);
    expect(looksLikePhone('+62812')).toBe(true);
    expect(looksLikePhone('Sinta 08')).toBe(false);
  });
});
