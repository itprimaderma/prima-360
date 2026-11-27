// Pixel-level detectors. Pure functions over Img; coordinates are in rendered pixels.
import { type Img, type Rect, rgb, luma } from './image.ts';
import type { CircleRow } from './template.ts';

const isDark = (img: Img, x: number, y: number, t = 150) => luma(img, x, y) < t;

/**
 * Which circle in a row holds the check mark?
 * Returns 0-based index and a confidence from the dark-pixel contrast between best and runner-up.
 */
export function checkedIndex(img: Img, row: CircleRow, s: number): { index: number; confidence: number; counts: number[] } {
  const counts = row.xs.map((cx) => {
    let n = 0;
    const r = row.r * s;
    for (let y = Math.round(row.y * s - r); y <= row.y * s + r; y++)
      for (let x = Math.round(cx * s - r); x <= cx * s + r; x++) if (isDark(img, x, y, 90)) n++;
    return n;
  });
  const sorted = [...counts].sort((a, b) => b - a);
  const index = counts.indexOf(sorted[0]);
  const minInk = 15 * s * s; // a real check mark has far more ink than this
  const confidence = sorted[0] < minInk ? 0 : Math.min(1, (sorted[0] - sorted[1]) / sorted[0]);
  return { index, confidence, counts };
}

/** Centroid of saturated red pixels inside rect (the skin-type dot), or null. */
export function redDot(img: Img, r: Rect): { x: number; y: number; n: number } | null {
  let sx = 0, sy = 0, n = 0;
  for (let y = Math.round(r.y); y < r.y + r.h; y++)
    for (let x = Math.round(r.x); x < r.x + r.w; x++) {
      const [R, G, B] = rgb(img, x, y);
      if (R > 180 && G < 70 && B < 70) { sx += x; sy += y; n++; }
    }
  return n ? { x: sx / n, y: sy / n, n } : null;
}

/** Bounding box of non-white pixels inside rect (trims page margins around the face photo). */
export function inkBox(img: Img, r: Rect, minRowInk = 0.5): Rect {
  const x0 = Math.round(r.x), y0 = Math.round(r.y), x1 = Math.round(r.x + r.w), y1 = Math.round(r.y + r.h);
  const rowFull = (y: number) => {
    let n = 0;
    for (let x = x0; x < x1; x++) if (luma(img, x, y) < 235) n++;
    return n / (x1 - x0) >= minRowInk;
  };
  const colFull = (x: number, ya: number, yb: number) => {
    let n = 0;
    for (let y = ya; y < yb; y++) if (luma(img, x, y) < 235) n++;
    return n / (yb - ya) >= minRowInk;
  };
  let top = y0, bot = y1 - 1;
  while (top < bot && !rowFull(top)) top++;
  while (bot > top && !rowFull(bot)) bot--;
  let left = x0, right = x1 - 1;
  while (left < right && !colFull(left, top, bot)) left++;
  while (right > left && !colFull(right, top, bot)) right--;
  return { x: left, y: top, w: right - left + 1, h: bot - top + 1 };
}

export interface Component {
  x0: number; y0: number; x1: number; y1: number; // inclusive bbox
  cx: number; cy: number; area: number;
}

/** 8-connected components of dark pixels inside rect. */
export function components(img: Img, r: Rect, threshold = 150): Component[] {
  const X0 = Math.max(0, Math.round(r.x)), Y0 = Math.max(0, Math.round(r.y));
  const W = Math.min(img.width - X0, Math.round(r.w)), H = Math.min(img.height - Y0, Math.round(r.h));
  if (W <= 0 || H <= 0) return [];
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isDark(img, X0 + x, Y0 + y, threshold)) mask[y * W + x] = 1;
  const seen = new Uint8Array(W * H);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (!mask[i] || seen[i]) continue;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, sx = 0, sy = 0, area = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % W, y = (j - x) / W;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      sx += x; sy += y; area++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const k = ny * W + nx;
        if (mask[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
      }
    }
    out.push({ x0: X0 + x0, y0: Y0 + y0, x1: X0 + x1, y1: Y0 + y1, cx: X0 + sx / area, cy: Y0 + sy / area, area });
  }
  return out;
}

/**
 * Top y of a bar centred at x with width bw, scanning down from the plot top.
 * Bars are drawn with a gradient that is strongest at the top (yellow/orange/gray/black) and fades to
 * white near the baseline, so the top is the reliable edge. A "bar row" is a contiguous strongly coloured
 * run ≥ 70% of the bar width; the bar starts at the first 3-base-px stack of such rows — digit strokes are
 * narrower and thinner, gridlines too light. Returns baseline when there is no visible bar.
 */
export function barTop(img: Img, x: number, bw: number, plotTop: number, baseline: number, s: number): number {
  const xa = Math.round(x - bw / 2 - 2 * s), xb = Math.round(x + bw / 2 + 2 * s);
  const isBarRow = (y: number) => {
    let best = 0, run = 0;
    for (let px = xa; px <= xb; px++) {
      const [r, g, b] = rgb(img, px, y);
      const neutral = Math.abs(r - g) < 20 && Math.abs(g - b) < 20;
      if (r - b > 60 || (neutral && r + g + b < 600)) best = Math.max(best, ++run);
      else run = 0;
    }
    return best >= 0.7 * bw;
  };
  const need = Math.round(3 * s);
  let streak = 0;
  for (let y = Math.round(plotTop - 4 * s); y < baseline; y++) {
    if (isBarRow(y)) { if (++streak >= need) return y - need + 1; }
    else streak = 0;
  }
  return Math.round(baseline);
}
