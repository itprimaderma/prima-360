import { describe, it, expect } from 'vitest';
import { normalizePhone } from './phone.ts';

describe('normalizePhone', () => {
  it.each([
    ['0812-3456-7890', '6281234567890'],
    ['+62 812 3456 7890', '6281234567890'],
    ['6281234567890', '6281234567890'],
    ['81234567890', '6281234567890'],
    ['(021) 555-1234', '62215551234'],
  ])('%s → %s', (raw, want) => expect(normalizePhone(raw)).toMatchObject({ normalized: want, status: 'valid' }));

  it.each(['******7890', '0812xxxx890', '62812•••7890'])('masked: %s', (raw) =>
    expect(normalizePhone(raw)).toEqual({ normalized: null, status: 'masked', raw }));

  it.each([null, undefined, '', '   ', '-'])('missing: %j', (raw) => expect(normalizePhone(raw).status).toBe('missing'));

  it('rejects too short / too long', () => {
    expect(normalizePhone('0812345').status).toBe('missing');
    expect(normalizePhone('0812345678901234').status).toBe('missing');
  });
  it('keeps raw for audit', () => expect(normalizePhone(' 0812 3456 7890 ').raw).toBe('0812 3456 7890'));
});
