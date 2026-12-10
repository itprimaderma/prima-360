// All LineVu PDF coordinates live here (PRD §13 rule 6).
// Units: pixels on a page rendered at BASE_WIDTH x BASE_HEIGHT (US Letter @ 112 dpi).
// Detection code multiplies by the render scale (2 → 1904 px wide, close to the PDF's native ~235 dpi).
// Calibrated on 5 sample PDFs (Nov 2026).
import type { Rect } from './image.ts';
import type { Metric } from './types.ts';

export const BASE_WIDTH = 952;
export const BASE_HEIGHT = 1232;
export const PAGE_COUNT = 14;
export const RENDER_SCALE = 2;

/** A row of selectable circles; the checked one contains a dark check mark. */
export interface CircleRow {
  y: number;
  xs: number[];
  /** half-size of the box sampled around each center */
  r: number;
}

const row = (y: number, x0: number, step: number, n: number, r: number): CircleRow => ({
  y,
  xs: Array.from({ length: n }, (_, i) => x0 + i * step),
  r,
});

// ---- Page 1: cover --------------------------------------------------------
export const COVER = {
  title: { x: 215, y: 455, w: 530, h: 50 } as Rect, // "The Result of Skin Analysis"
  date: { x: 650, y: 700, w: 150, h: 28 } as Rect, // MM/DD/YYYY
  name: { x: 400, y: 784, w: 420, h: 30 } as Rect,
  gender: { x: 400, y: 829, w: 300, h: 28 } as Rect,
  age: { x: 400, y: 876, w: 300, h: 30 } as Rect, // e.g. "29 (01/15/1990)" — age is unreliable, birth date is used
};

// ---- Page 2: Total Result 1 ------------------------------------------------
export const TOTAL1 = {
  skinAge: { x: 345, y: 203, w: 120, h: 30 } as Rect,
  redness: row(367.5, 383, 59.65, 5, 9),
  acne: row(438, 383, 59.65, 5, 9),
  /** Skin-type chart; the red dot position decides the type. */
  skinTypeChart: { x: 330, y: 565, w: 350, h: 188 } as Rect,
  /** Boxes inside the chart, in page coords. Normal is checked first (it overlaps the others). */
  skinTypeNormal: { x: 446, y: 626, w: 116, h: 63 } as Rect,
  skinTypeSplitX: 503,
  skinTypeSplitY: 658,
  moisture: {
    total: { x: 612, y: 925, w: 95, h: 22 } as Rect,
    t_zone: { x: 612, y: 976, w: 95, h: 22 } as Rect,
    u_zone: { x: 612, y: 1025, w: 95, h: 22 } as Rect,
  },
};

// ---- Page 3: Total Result 2 ------------------------------------------------
export const TOTAL2 = {
  skinTone: row(810, 305.5, 72.95, 6, 10),
};

// ---- Pages 4–14: metric pages ----------------------------------------------
export interface MetricPage {
  page: number; // 1-based
  metric: Metric;
  /** Zone letters in chart order (Avg is appended automatically). */
  zones: string[];
  /** Plot area: top/bottom (baseline) y and left/right x. */
  plot: { x0: number; x1: number; y0: number; baseline: number };
  /** Row of x-axis zone labels (used to check the category count). */
  labelRow: { y: number; h: number };
  /** Row of per-zone skin-tone index numbers under the zone labels (skin_tone only). */
  indexRow?: { y: number; h: number };
  grade: CircleRow;
}

const PLOT = { x0: 548, x1: 818, y0: 613.5, baseline: 775 };
const LABELS = { y: 777, h: 14 };
const GRADE3 = row(531, 617, 61.25, 3, 9); // Good / Normal / Bad
const SEBUM5 = row(530, 598, 40.7, 5, 9); // Dry … Oily

export const METRIC_PAGES: MetricPage[] = [
  { page: 4, metric: 'pores', zones: ['A', 'B', 'G', 'H'], plot: PLOT, labelRow: LABELS, grade: GRADE3 },
  { page: 5, metric: 'wrinkles', zones: ['A', 'C', 'D', 'E', 'F', 'I', 'J'], plot: PLOT, labelRow: LABELS, grade: GRADE3 },
  { page: 6, metric: 'hidden_wrinkles', zones: ['A', 'E', 'F', 'G', 'H', 'I', 'J'], plot: PLOT, labelRow: LABELS, grade: GRADE3 },
  { page: 7, metric: 'pigmentation', zones: ['A', 'B', 'E', 'F', 'G', 'H'], plot: PLOT, labelRow: LABELS, grade: GRADE3 },
  { page: 8, metric: 'melanin', zones: ['A', 'B', 'E', 'F', 'G', 'H'], plot: PLOT, labelRow: LABELS, grade: GRADE3 },
  { page: 9, metric: 'red', zones: ['A', 'B', 'E', 'F', 'G', 'H'], plot: PLOT, labelRow: LABELS, grade: GRADE3 },
  { page: 10, metric: 'brown', zones: ['A', 'B', 'E', 'F', 'G', 'H'], plot: PLOT, labelRow: LABELS, grade: GRADE3 },
  { page: 11, metric: 'sebum', zones: ['A', 'B', 'G', 'H'], plot: PLOT, labelRow: LABELS, grade: SEBUM5 },
  { page: 12, metric: 'porphyrin', zones: ['A', 'B', 'G', 'H'], plot: PLOT, labelRow: LABELS, grade: GRADE3 },
  {
    page: 13,
    metric: 'skin_tone',
    zones: ['A', 'B', 'E', 'F', 'G', 'H'],
    plot: { x0: 548, x1: 818, y0: 602, baseline: 764 },
    labelRow: { y: 766, h: 11 },
    indexRow: { y: 778, h: 15 },
    grade: GRADE3,
  },
  { page: 14, metric: 'radiance', zones: ['A', 'G', 'H'], plot: PLOT, labelRow: LABELS, grade: GRADE3 },
];

export const METRIC_COMMON = {
  title: { x: 180, y: 98, w: 420, h: 40 } as Rect, // "Pores Result"
  avgBox: { x: 622, y: 433, w: 112, h: 22 } as Rect,
  /** Search area for the face photo; the exact box is trimmed automatically. */
  photoSearch: { x: 110, y: 235, w: 425, h: 555 } as Rect,
};

// Page 13 extras
export const SKIN_TONE_PAGE = {
  darkCircles: row(894, 334.5, 53.3, 4, 7),
  skinTone: row(997.5, 322, 78.1, 6, 10),
};

/** Bar width as a fraction of category spacing (measured: 16/45, 11/30). */
export const BAR_WIDTH_RATIO = 0.36;
/** Text above a bar sits within this many base px of the bar top. */
export const BAR_LABEL_BAND = 24;

// ---- Render regions -----------------------------------------------------------------
/**
 * Area of each page that the extractor reads (base px, with margin). Only this part is rendered (spec §10 stage 1:
 * ≤ 3 s per PDF); everything outside it stays white. Offsets are whole render pixels, so the pixels inside are
 * identical to a full-page render. Must cover every rect/row above; the golden test renders through these regions.
 */
const METRIC_REGION: Rect = { x: 105, y: 230, w: 720, h: 570 }; // face photo, Avg box, grade row, chart + zone labels
export const PAGE_REGIONS: Record<number, Rect> = {
  1: { x: 200, y: 450, w: 630, h: 460 }, // title, date, name, gender, age
  2: { x: 320, y: 190, w: 400, h: 870 }, // skin age, redness, acne, skin-type chart, moisture
  3: { x: 285, y: 790, w: 415, h: 40 }, // skin-tone row
  ...Object.fromEntries(METRIC_PAGES.map((mp) => [mp.page, mp.metric === 'skin_tone'
    ? { ...METRIC_REGION, h: 785 } // + dark-circle and skin-tone rows
    : METRIC_REGION])),
};
