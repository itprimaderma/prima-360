import { describe, it, expect } from 'vitest';
import { compressToBudget, policyForUsage, PHOTO_POLICY } from './photo.ts';

// fake encoder: size grows with side² × quality
const fake = (k: number) => async (side: number, q: number) => ({ data: `${side}@${q}`, bytes: Math.round(k * side * side * q) });

describe('compressToBudget', () => {
  it('keeps the best setting when it already fits', async () => {
    const r = await compressToBudget(fake(0.01));
    expect(r).toMatchObject({ side: 800, quality: 0.75, withinBudget: true });
  });
  it('lowers quality before shrinking', async () => {
    const r = await compressToBudget(fake(0.09)); // 800@0.75 = 43 200 > 40 000; 800@0.65 = 37 440
    expect(r).toMatchObject({ side: 800, quality: 0.65, withinBudget: true });
  });
  it('shrinks when no quality fits at the larger side', async () => {
    const r = await compressToBudget(fake(0.12)); // 800@0.55 = 42 240; 640@0.75 = 36 864
    expect(r).toMatchObject({ side: 640, quality: 0.75, withinBudget: true });
  });
  it('returns the smallest result when nothing fits', async () => {
    const r = await compressToBudget(fake(1));
    expect(r).toMatchObject({ side: 640, quality: 0.55, withinBudget: false });
  });
});

describe('policyForUsage', () => {
  it('uses the default under 70%', () => expect(policyForUsage(0.5 * 1024 ** 3)).toBe(PHOTO_POLICY));
  it('tightens at 70%', () => expect(policyForUsage(0.75 * 1024 ** 3).budgetBytes).toBe(30_000));
  it('tightens further at 85%', () => expect(policyForUsage(0.9 * 1024 ** 3)).toMatchObject({ budgetBytes: 22_000, sides: [640] }));
});
