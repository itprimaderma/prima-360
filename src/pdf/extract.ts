// Coordinate-based extraction of a LineVu "Result of Skin Analysis" PDF (rendered pages → values).
// Numbers are read with the fixed-font digit classifier (digits.ts); free text with Tesseract.
import { type Img, type Rect, crop, binarize, pad, scaleRect } from './image.ts';
import type { Ocr, OcrMode } from './ocr.ts';
import { checkedIndex, redDot, inkBox, components, barTop, type Component } from './detect.ts';
import { readGlyphNumber, type DigitRef } from './digits.ts';
import { DIGIT_REFS } from './digit-refs.ts';
import {
  COVER, TOTAL1, TOTAL2, METRIC_PAGES, METRIC_COMMON, SKIN_TONE_PAGE, PAGE_COUNT,
  BAR_WIDTH_RATIO, BAR_LABEL_BAND, type MetricPage, type CircleRow,
} from './template.ts';
import type { Field, Grade, LinevuExtraction, MetricResult, SkinType, Metric } from './types.ts';

const field = <T>(value: T | null, confidence: number, issues: string[] = []): Field<T> => ({
  value,
  confidence: value === null ? 0 : confidence,
  issues: value === null && !issues.length ? ['tidak terbaca'] : issues,
});

const withIssue = <T>(f: Field<T>, issue: string, maxConf = 0.5): Field<T> =>
  ({ ...f, confidence: Math.min(f.confidence, maxConf), issues: [...f.issues, issue] });

async function readText(ocr: Ocr, page: Img, r: Rect, s: number, mode: OcrMode) {
  return ocr.read(pad(binarize(crop(page, scaleRect(r, s)), 160, 2), 16), mode);
}

/** MM/DD/YYYY → YYYY-MM-DD */
export function parseUsDate(s: string): string | null {
  const m = s.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/);
  if (!m) return null;
  const [mm, dd, yyyy] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function choice<T>(img: Img, row: CircleRow, s: number, values: readonly T[]): Field<T> {
  const r = checkedIndex(img, row, s);
  return r.confidence < 0.5 ? field<T>(null, 0, ['tanda centang tidak jelas']) : field(values[r.index], r.confidence);
}

const levels = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

// ---- Glyph finding -------------------------------------------------------------

/** Digit-sized dark components inside a rect (rendered px), left to right. Drops box borders and specks. */
export function digitGlyphs(page: Img, r: Rect, s: number, maxH = 18, keep: (k: Component) => boolean = () => true): Component[] {
  const comps = components(page, r, 150).filter((k) => {
    const h = k.y1 - k.y0 + 1, w = k.x1 - k.x0 + 1;
    return h >= 5 * s && h <= maxH * s && w <= 1.2 * h && keep(k);
  });
  if (!comps.length) return [];
  // keep the tallest text line only
  const bottom = Math.max(...comps.map((k) => k.y1));
  return comps.filter((k) => bottom - k.y1 <= 3 * s).sort((a, b) => a.x0 - b.x0);
}

export interface BarGlyphs { c: number; measured: Component[]; age: Component[] }

/** Locate every bar of a metric chart and the digit glyphs printed above it. */
export function chartGlyphs(page: Img, mp: MetricPage, s: number) {
  const { x0, x1, y0, baseline } = mp.plot;
  const n = mp.zones.length + 1; // + Avg
  const spacing = ((x1 - x0) / (n + 1)) * s;
  const bw = spacing * BAR_WIDTH_RATIO;
  const band = BAR_LABEL_BAND * s;
  const bars: BarGlyphs[] = [];
  for (let i = 0; i < n; i++) {
    const c = x0 * s + (i + 1) * spacing;
    const side = (left: boolean) => {
      const top = barTop(page, left ? c - bw / 2 : c + bw / 2, bw, y0 * s, baseline * s, s);
      // digits belong to the bar on their side of the category centre
      return digitGlyphs(page, { x: c - spacing / 2, y: top - band, w: spacing, h: band }, s, 14,
        (k) => (left ? k.cx < c : k.cx > c));
    };
    bars.push({ c, measured: side(true), age: side(false) });
  }
  // Template check: one cluster of x-axis labels per category
  const labels = components(page, scaleRect({ x: x0, y: mp.labelRow.y, w: x1 - x0, h: mp.labelRow.h }, s), 170)
    .filter((k) => k.area > 4 * s).sort((a, b) => a.x0 - b.x0);
  let clusters = 0, lastX = -Infinity;
  for (const k of labels) { if (k.x0 - lastX > 8 * s) clusters++; lastX = Math.max(lastX, k.x1); }
  const issues = clusters === n ? [] : [`grafik punya ${clusters} label zona, seharusnya ${n}`];
  return { bars, spacing, issues };
}

// ---- Pages ------------------------------------------------------------------------

function extractMetric(page: Img, mp: MetricPage, s: number, refs: DigitRef[]): MetricResult {
  // Only the Avg bar is read (zones are not stored, spec §7); it cross-checks the Avg box and gives the age-group average.
  const { bars, issues } = chartGlyphs(page, mp, s);
  const num = (g: Component[]) => readGlyphNumber(page, g, refs);
  const last = bars[bars.length - 1];
  const chartAvg = num(last.measured);
  const boxAvg = num(digitGlyphs(page, scaleRect(METRIC_COMMON.avgBox, s), s));
  // the Avg box is larger and cleaner; prefer it and flag disagreement with the chart
  let avg = boxAvg.value !== null ? boxAvg : chartAvg;
  if (boxAvg.value !== null && chartAvg.value !== null && boxAvg.value !== chartAvg.value)
    avg = withIssue(avg, `kotak Avg ${boxAvg.value} ≠ grafik ${chartAvg.value}`);
  for (const i of issues) avg = withIssue(avg, i);
  const isSebum = mp.metric === 'sebum';
  return {
    metric: mp.metric,
    avg,
    ageGroupAvg: num(last.age),
    grade: isSebum ? null : choice<Grade>(page, mp.grade, s, ['good', 'normal', 'bad']),
    level: isSebum ? choice(page, mp.grade, s, levels(5)) : null,
  };
}

function skinType(page: Img, s: number): Field<SkinType> {
  const dot = redDot(page, scaleRect(TOTAL1.skinTypeChart, s));
  if (!dot) return field<SkinType>(null, 0, ['titik merah tidak ditemukan']);
  const x = dot.x / s, y = dot.y / s;
  const n = TOTAL1.skinTypeNormal;
  const inNormal = x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h;
  const top = y < TOTAL1.skinTypeSplitY, left = x < TOTAL1.skinTypeSplitX;
  const t: SkinType = inNormal ? 'normal' : top ? (left ? 'combination' : 'oily') : left ? 'dry' : 'combination';
  // distance to the nearest region boundary; close calls are flagged for the BA
  const dx = Math.max(n.x - x, 0, x - n.x - n.w), dy = Math.max(n.y - y, 0, y - n.y - n.h);
  const toNormalEdge = inNormal ? Math.min(x - n.x, n.x + n.w - x, y - n.y, n.y + n.h - y) : Math.hypot(dx, dy);
  const near = Math.min(toNormalEdge, Math.abs(x - TOTAL1.skinTypeSplitX), Math.abs(y - TOTAL1.skinTypeSplitY));
  return near < 6 ? field(t, 0.5, ['titik dekat batas area']) : field(t, 0.95);
}

/**
 * Moisture box ("18% / 30%"): the digits before the first '%' read by the glyph classifier. The '%' is a full-height
 * slash followed by a small circle; everything left of it is the value.
 */
export function moistureGlyphs(page: Img, r: Rect, s: number, refs: DigitRef[]): Field<number> {
  const g = digitGlyphs(page, scaleRect(r, s), s, 20);
  if (!g.length) return field<number>(null, 0);
  const hMax = Math.max(...g.map((c) => c.y1 - c.y0 + 1));
  const pct = g.findIndex((_, i) => i + 1 < g.length && g[i + 1].y1 - g[i + 1].y0 + 1 < 0.7 * hMax);
  return pct < 1 ? field<number>(null, 0, ['tanda % tidak ditemukan']) : readGlyphNumber(page, g.slice(0, pct), refs);
}

/**
 * Two independent reads (Tesseract and the glyph classifier) must agree; otherwise the field is flagged.
 * Seen in the browser: Tesseract read "11%" as "1%" with high confidence (4.pdf).
 */
async function moisture(ocr: Ocr, page: Img, r: Rect, s: number, refs: DigitRef[]): Promise<Field<number>> {
  const glyph = moistureGlyphs(page, r, s, refs); // before the await: the page may leave the cache meanwhile
  const res = await readText(ocr, page, r, s, 'percent');
  const m = res.text.match(/^(\d{1,3})\s*%/);
  const o = m ? Number(m[1]) : null, gv = glyph.value;
  if (o !== null && o === gv) return field(o, Math.max(res.confidence, glyph.confidence));
  if (o === null && gv === null) return field<number>(null, 0);
  if (o === null) return withIssue(glyph, 'teks tidak terbaca, cek dengan PDF');
  if (gv === null) return withIssue(field(o, res.confidence), 'jumlah digit tidak bisa dicek');
  return field(glyph.confidence >= 0.7 ? gv : o, 0.4, [`terbaca ${o} atau ${gv}, cek dengan PDF`]);
}

// ---- Entry points ----------------------------------------------------------------

/**
 * Rendered pages, either all in memory (Node tests) or rendered on demand (browser: 14 pages at render scale 2
 * are ~260 MB, too much for a tablet, so the browser source keeps only the last couple of pages).
 */
export type PageSource = Img[] | { count: number; get(pageNo: number): Promise<Img> };
const pageCount = (src: PageSource) => (Array.isArray(src) ? src.length : src.count);
const getPage = async (src: PageSource, pageNo: number) => (Array.isArray(src) ? src[pageNo - 1] : src.get(pageNo));

export async function checkTemplate(pages: PageSource, ocr: Ocr, s: number): Promise<string | null> {
  const n = pageCount(pages);
  if (n !== PAGE_COUNT) return `Jumlah halaman ${n}, seharusnya ${PAGE_COUNT}.`;
  const t = await readText(ocr, await getPage(pages, 1), COVER.title, s, 'text');
  if (!/result\s*of\s*skin/i.test(t.text)) return 'Halaman 1 bukan sampul "The Result of Skin Analysis" LineVu.';
  return null;
}

export interface ExtractOutput {
  data: LinevuExtraction;
  /** Face photo crop per metric (full render resolution). */
  photos: Partial<Record<Metric, Img>>;
}

export async function extractLinevu(
  pages: PageSource, ocr: Ocr, s: number, refs: DigitRef[] = DIGIT_REFS, onPage?: (pageNo: number) => void,
  /** each face photo as soon as its page is read (the browser compresses it while the next pages are read) */
  onPhoto?: (metric: Metric, photo: Img) => void,
): Promise<ExtractOutput> {
  const at = async (n: number) => { onPage?.(n); return getPage(pages, n); };
  const cover = await at(1);

  // OCR is queued (crops are taken now) and awaited at the end, so it runs while the next pages render.
  const dateP = readText(ocr, cover, COVER.date, s, 'date');
  const nameP = readText(ocr, cover, COVER.name, s, 'text');
  const genderP = readText(ocr, cover, COVER.gender, s, 'text');
  const ageP = readText(ocr, cover, COVER.age, s, 'text');

  // page 2: totals
  const total1 = await at(2);
  const skinAge = readGlyphNumber(total1, digitGlyphs(total1, scaleRect(TOTAL1.skinAge, s), s, 20), refs);
  const rednessLevel = choice(total1, TOTAL1.redness, s, levels(5));
  const acneLevel = choice(total1, TOTAL1.acne, s, levels(5));
  const skinTypeF = skinType(total1, s);
  const moistureP = Promise.all([TOTAL1.moisture.total, TOTAL1.moisture.t_zone, TOTAL1.moisture.u_zone].map((r) => moisture(ocr, total1, r, s, refs)));
  const tone3 = choice(await at(3), TOTAL2.skinTone, s, levels(6));

  const metrics: MetricResult[] = [];
  const photos: Partial<Record<Metric, Img>> = {};
  let tone13: Field<number> = field<number>(null, 0);
  let darkCircleLevel: Field<number> = field<number>(null, 0);
  for (const mp of METRIC_PAGES) {
    const page = await at(mp.page);
    metrics.push(extractMetric(page, mp, s, refs));
    photos[mp.metric] = crop(page, inkBox(page, scaleRect(METRIC_COMMON.photoSearch, s)));
    onPhoto?.(mp.metric, photos[mp.metric]!);
    if (mp.metric === 'skin_tone') {
      tone13 = choice(page, SKIN_TONE_PAGE.skinTone, s, levels(6));
      darkCircleLevel = choice(page, SKIN_TONE_PAGE.darkCircles, s, levels(4));
    }
  }

  const [dateRes, nameRes, genderRes, ageRes] = await Promise.all([dateP, nameP, genderP, ageP]);
  const [moistureTotal, moistureTZone, moistureUZone] = await moistureP;
  const birth = parseUsDate(ageRes.text.match(/\(([^)]*)\)/)?.[1] ?? ageRes.text);
  const gender = /fem/i.test(genderRes.text) ? 'female' : /male/i.test(genderRes.text) ? 'male' : null;

  const skinToneLevel = tone3.value !== null && tone13.value !== null && tone3.value !== tone13.value
    ? withIssue(tone3, `hal. 3 = ${tone3.value}, hal. 13 = ${tone13.value}`, 0.4)
    : tone3.value !== null ? tone3 : tone13;

  return {
    data: {
      measuredAt: field(parseUsDate(dateRes.text), dateRes.confidence),
      name: field(nameRes.text || null, nameRes.confidence),
      gender: field(gender, genderRes.confidence),
      birthDate: field(birth, ageRes.confidence),
      skinAge, rednessLevel, acneLevel,
      skinType: skinTypeF,
      moistureTotal, moistureTZone, moistureUZone,
      skinToneLevel,
      darkCircleLevel,
      metrics,
    },
    photos,
  };
}
