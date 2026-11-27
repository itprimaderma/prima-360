// Auto-compression for LineVu face photos: smallest acceptable WebP within a byte budget.
// Spike (Nov 2026): 800 px @ q≈0.6 keeps the pore/wrinkle annotation dots readable at ~25–40 KB,
// vs ~45–80 KB at the PRD's 1000 px @ 0.8. Below 640 px the annotations start to blur.

export interface PhotoPolicy {
  /** Target size per photo in bytes. */
  budgetBytes: number;
  /** Longest-side sizes to try, largest first. */
  sides: number[];
  /** WebP qualities to try per side, highest first. */
  qualities: number[];
}

export const PHOTO_POLICY: PhotoPolicy = {
  budgetBytes: 40_000,
  sides: [800, 640],
  qualities: [0.75, 0.65, 0.55],
};

/** Tighten the budget as Storage fills up (free plan: 1 GB). */
export function policyForUsage(usedBytes: number, limitBytes = 1024 ** 3): PhotoPolicy {
  const used = usedBytes / limitBytes;
  if (used >= 0.85) return { ...PHOTO_POLICY, budgetBytes: 22_000, sides: [640] };
  if (used >= 0.7) return { ...PHOTO_POLICY, budgetBytes: 30_000 };
  return PHOTO_POLICY;
}

export interface Encoded<T> {
  data: T;
  bytes: number;
  side: number;
  quality: number;
  /** false when even the smallest setting is over budget (the smallest result is returned). */
  withinBudget: boolean;
}

/**
 * Try settings from best to smallest and return the first that fits the budget.
 * `encode` does the actual resize + WebP encode (canvas.toBlob in the browser, @napi-rs/canvas in Node).
 */
export async function compressToBudget<T>(
  encode: (maxSide: number, quality: number) => Promise<{ data: T; bytes: number }>,
  policy: PhotoPolicy = PHOTO_POLICY,
): Promise<Encoded<T>> {
  let smallest: Encoded<T> | null = null;
  for (const side of policy.sides)
    for (const quality of policy.qualities) {
      const r = await encode(side, quality);
      const e = { ...r, side, quality, withinBudget: r.bytes <= policy.budgetBytes };
      if (e.withinBudget) return e;
      if (!smallest || e.bytes < smallest.bytes) smallest = e;
    }
  return smallest!;
}
