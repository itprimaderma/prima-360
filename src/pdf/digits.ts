// Fixed-font digit classifier. LineVu prints numbers in one sans-serif font, and each digit is its own
// connected component, so nearest-template matching beats general OCR on isolated digits
// (Tesseract misreads lone "1", "6", "11" — measured in the M0 spike).
import { type Img, luma } from './image.ts';
import type { Component } from './detect.ts';
import type { Field } from './types.ts';

export const GW = 10;
export const GH = 14;

export interface DigitRef {
  digit: number;
  /** width / height of the glyph bbox */
  aspect: number;
  /** GW*GH darkness grid, L2-normalised */
  v: number[];
}

/** Darkness of a glyph's bbox resampled to a GW×GH grid (3×3 supersampling per cell), L2-normalised. */
export function glyphVector(img: Img, c: Component): Float32Array {
  const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1;
  const v = new Float32Array(GW * GH);
  let norm = 0;
  for (let gy = 0; gy < GH; gy++)
    for (let gx = 0; gx < GW; gx++) {
      let sum = 0;
      for (let sy = 0; sy < 3; sy++)
        for (let sx = 0; sx < 3; sx++) {
          const x = Math.min(c.x1, Math.floor(c.x0 + ((gx + (sx + 0.5) / 3) * w) / GW));
          const y = Math.min(c.y1, Math.floor(c.y0 + ((gy + (sy + 0.5) / 3) * h) / GH));
          sum += 1 - luma(img, x, y) / 255;
        }
      v[gy * GW + gx] = sum / 9;
      norm += (sum / 9) ** 2;
    }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

export function classifyGlyph(img: Img, c: Component, refs: DigitRef[]) {
  const v = glyphVector(img, c);
  const aspect = (c.x1 - c.x0 + 1) / (c.y1 - c.y0 + 1);
  const scores = refs.map((r) => {
    let dot = 0;
    for (let i = 0; i < v.length; i++) dot += v[i] * r.v[i];
    // aspect matters most for "1" vs the rest
    return { digit: r.digit, score: dot - 0.5 * Math.abs(Math.log(aspect / r.aspect)) };
  });
  scores.sort((a, b) => b.score - a.score);
  const [first, second] = scores;
  let margin = first.score - second.score;
  let digit = first.digit;
  // Close call (typically 5 vs 6): re-decide on the cells where the two templates differ most.
  if (margin < 0.05) {
    const a = refs.find((r) => r.digit === first.digit)!.v, b = refs.find((r) => r.digit === second.digit)!.v;
    const cells = a.map((_, i) => i).sort((i, j) => Math.abs(a[j] - b[j]) - Math.abs(a[i] - b[i])).slice(0, 20);
    let da = 0, db = 0, span = 0;
    for (const i of cells) { da += (v[i] - a[i]) ** 2; db += (v[i] - b[i]) ** 2; span += (a[i] - b[i]) ** 2; }
    digit = da <= db ? first.digit : second.digit;
    // 0 = equidistant, 1 = sits exactly on one template
    margin = (0.05 * Math.abs(db - da)) / (span || 1);
  }
  return { digit, score: first.score, margin };
}

/** Split components that are too wide to be one digit (touching glyphs) into equal slices. */
export function splitTouching(comps: Component[]): Component[] {
  const out: Component[] = [];
  for (const c of comps) {
    const w = c.x1 - c.x0 + 1, h = c.y1 - c.y0 + 1;
    const n = w / h > 0.9 ? Math.max(1, Math.round(w / (0.56 * h))) : 1;
    for (let i = 0; i < n; i++) {
      const x0 = Math.round(c.x0 + (i * w) / n), x1 = Math.round(c.x0 + ((i + 1) * w) / n) - 1;
      out.push({ ...c, x0, x1, cx: (x0 + x1) / 2 });
    }
  }
  return out;
}

/** Read a non-negative integer from left-to-right digit components. */
export function readGlyphNumber(img: Img, comps: Component[], refs: DigitRef[]): Field<number> {
  if (!comps.length) return { value: null, confidence: 0, issues: ['angka tidak ditemukan'] };
  const glyphs = splitTouching([...comps].sort((a, b) => a.x0 - b.x0));
  let conf = 1;
  let s = '';
  for (const g of glyphs) {
    const r = classifyGlyph(img, g, refs);
    s += r.digit;
    // calibrated on the spike: genuine matches score > 0.9 with margin > 0.05
    conf = Math.min(conf, Math.max(0, Math.min(1, (r.score - 0.75) / 0.2)) * Math.min(1, r.margin / 0.05));
  }
  const issues = conf < 0.7 ? ['bentuk angka kurang jelas'] : [];
  return { value: Number(s), confidence: conf, issues };
}
