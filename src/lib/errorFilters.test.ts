import { describe, it, expect } from 'vitest';
import { isChunkLoadError, isNoise, scrub } from './errorFilters.ts';

describe('errorReporter helpers', () => {
  it('masks phone-like numbers and trims', () => {
    expect(scrub('gagal untuk 0812-3456-7890 dan +6281234567890', 200)).toBe('gagal untuk [angka] dan [angka]');
    expect(scrub('order 12345 baris 7', 200)).toBe('order 12345 baris 7');
    expect(scrub('x'.repeat(50), 10)).toHaveLength(10);
    expect(scrub(null, 10)).toBeNull();
  });
  it('recognises noise and stale chunks', () => {
    expect(isNoise('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
    expect(isNoise('TypeError: x is undefined')).toBe(false);
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/x.js'))).toBe(true);
  });
});
