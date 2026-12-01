import { describe, it, expect } from 'vitest';
import { IDLE_MINUTES, isIdle } from './useIdleLogout.ts';

describe('idle logout', () => {
  it('signs out only after the limit', () => {
    const t = Date.parse('2026-12-01T10:00:00Z');
    expect(IDLE_MINUTES).toBe(60);
    expect(isIdle(t, t + 59 * 60_000)).toBe(false);
    expect(isIdle(t, t + 61 * 60_000)).toBe(true);
    expect(isIdle(t, t + 6 * 60_000, 5)).toBe(true);
  });
});
