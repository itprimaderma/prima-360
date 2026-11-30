// F20: pure helpers of the error reporter (kept apart so they are testable without the Supabase client).
/** Masks phone-like numbers and trims to the column limits. Exported for tests. */
export function scrub(s: string | undefined | null, max: number): string | null {
  if (!s) return null;
  return s.replace(/\+?\d[\d\s-]{7,}\d/g, '[angka]').slice(0, max);
}

/** Errors that say nothing about our code (extensions, cancelled requests, benign browser noise). */
export function isNoise(message: string): boolean {
  return /ResizeObserver loop|Script error\.?$|AbortError|The user aborted|chrome-extension:|moz-extension:/i.test(message);
}

export function isChunkLoadError(e: unknown): boolean {
  const m = e instanceof Error ? e.message : String(e);
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(m);
}
