// Accuracy of the spec's reference reader (docs/fitur-linevu-import/referensi/linevu-reader.js) against fixtures/golden.json,
// on the same sample PDFs as eval-golden.ts. A faithful Node port of its coordinates, thresholds and OCR retries
// (2000 px render, template unit 952, lum<140 binarize, PSM 7→8→13, dark lum<90 check marks, red-dot skin type).
// Only the fields the spec stores are scored (no zones). Usage: npx tsx scripts/research/eval-reference.ts
import { readFileSync, existsSync } from 'node:fs';
import { createWorker } from 'tesseract.js';
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import { renderPdf, toCanvas } from './node-pdf.ts';

type Box = [number, number, number, number];
type Page = { c: Canvas; k: number };
const UNIT = 952, K = 2000 / UNIT, SURE = 80;

const golden = JSON.parse(readFileSync('fixtures/golden.json', 'utf8'));
const files = Object.keys(golden).filter((f) => f.endsWith('.pdf') && existsSync(`fixtures-private/${f}`));

function crop(p: Page, b: Box, s = 1): Canvas {
  const sw = (b[2] - b[0]) * p.k, sh = (b[3] - b[1]) * p.k;
  const out = createCanvas(Math.round(sw * s), Math.round(sh * s));
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(p.c, b[0] * p.k, b[1] * p.k, sw, sh, 0, 0, out.width, out.height);
  return out;
}
function binarize(c: Canvas, t = 140): Canvas {
  const ctx = c.getContext('2d'), img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < t ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
  ctx.putImageData(img, 0, 0);
  return c;
}
function checkedIndex(p: Page, centers: [number, number][], radius = 9) {
  const r = Math.round(radius * p.k), ctx = p.c.getContext('2d');
  const counts = centers.map(([x, y]) => {
    const d = ctx.getImageData(Math.round(x * p.k) - r, Math.round(y * p.k) - r, r * 2, r * 2).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 90) dark++;
    return dark / (r * r * 4);
  });
  const best = counts.indexOf(Math.max(...counts)), s = [...counts].sort((a, b) => b - a);
  return s[0] > 0.06 && s[0] > s[1] * 2.5 ? best : -1;
}
function skinTypeDot(p: Page): string | null {
  const b: Box = [333, 568, 675, 750];
  const x0 = Math.round(b[0] * p.k), y0 = Math.round(b[1] * p.k), w = Math.round((b[2] - b[0]) * p.k), h = Math.round((b[3] - b[1]) * p.k);
  const d = p.c.getContext('2d').getImageData(x0, y0, w, h).data;
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (d[i] > 180 && d[i + 1] < 70 && d[i + 2] < 70) { sx += x; sy += y; n++; } }
  if (!n) return null;
  const cx = (x0 + sx / n) / p.k, cy = (y0 + sy / n) / p.k;
  return cx >= 447 && cx <= 560 && cy >= 628 && cy <= 688 ? 'normal' : cy < 658 ? (cx < 503 ? 'combination' : 'oily') : cx < 503 ? 'dry' : 'combination';
}
function inkOnly(c: Canvas, glyph = 40): (Canvas & { glyphs: number }) | null {
  const w = c.width, h = c.height, d = c.getContext('2d').getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4] !== 0) continue;
    n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (n < 20) return null;
  let glyphs = 0;
  for (let cx = x0, prev = false; cx <= x1; cx++) {
    let ink = false;
    for (let cy = y0; cy <= y1 && !ink; cy++) ink = d[(cy * w + cx) * 4] === 0;
    if (ink && !prev) glyphs++;
    prev = ink;
  }
  const s = glyph / (y1 - y0 + 1), pad = 20;
  const out = createCanvas(Math.round((x1 - x0 + 1) * s) + pad * 2, Math.round((y1 - y0 + 1) * s) + pad * 2) as Canvas & { glyphs: number };
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(c, x0, y0, x1 - x0 + 1, y1 - y0 + 1, pad, pad, out.width - pad * 2, out.height - pad * 2);
  out.glyphs = glyphs;
  return out;
}

const worker = await createWorker('eng');
let params = '';
async function ocr(c: Canvas, whitelist: string, psm: number) {
  const p = `${whitelist}|${psm}`;
  if (p !== params) { await worker.setParameters({ tessedit_char_whitelist: whitelist, tessedit_pageseg_mode: String(psm) as any }); params = p; }
  const r = await worker.recognize(c.toBuffer('image/png'), {}, { text: true, blocks: true });
  const digits: number[] = [];
  for (const b of r.data.blocks ?? []) for (const pa of b.paragraphs) for (const l of pa.lines) for (const w of l.words)
    for (const s of w.symbols ?? []) if (/\d/.test(s.text)) digits.push(s.confidence);
  return { text: r.data.text.trim(), conf: digits.length ? Math.min(...digits) : r.data.confidence };
}
async function readNumber(c: ReturnType<typeof inkOnly>, whitelist = '0123456789', pattern?: RegExp) {
  if (!c) return { value: null as number | null, sure: false };
  let m: RegExpMatchArray | null = null, ok = false, conf = 0;
  for (const psm of [7, 8, 13]) {
    const r = await ocr(c, whitelist, psm);
    m = r.text.replace(/\s/g, '').match(pattern ?? /(\d+)/);
    ok = !!m && (!!pattern || m[1].length === c.glyphs);
    conf = r.conf;
    if (ok) break;
  }
  return { value: m ? parseInt(m[1], 10) : null, sure: ok && conf >= SURE };
}
const prep = (p: Page, b: Box) => inkOnly(binarize(crop(p, b, 2)));
const text = async (p: Page, b: Box, wl: string) => (await ocr(binarize(crop(p, b, 3)), wl, 7)).text;
const choice = (i: number) => ({ value: i >= 0 ? i + 1 : null, sure: i >= 0 });

const ANALYSES = ['pores', 'wrinkles', 'hidden_wrinkles', 'pigmentation', 'melanin', 'red', 'brown', 'sebum', 'porphyrin', 'skin_tone', 'radiance'];
const STATUS3: [number, number][] = [[617, 532], [680, 532], [740, 532]];
const SEBUM5: [number, number][] = [[598, 535], [638, 535], [680, 535], [720, 535], [762, 535]];

const tally = { ok: 0, ok_flagged: 0, wrong_flagged: 0, wrong_silent: 0, missing: 0 };
const notes: string[] = [];
let ms = 0;
for (const file of files) {
  const g = golden[file];
  const imgs = await renderPdf(`fixtures-private/${file}`, K); // 952 × K = 2000 px wide
  const t0 = performance.now();
  const P = (n: number): Page => ({ c: toCanvas(imgs[n - 1]), k: imgs[n - 1].width / UNIT });
  const got: [string, { value: unknown; sure: boolean }, unknown][] = [];
  const p1 = P(1);
  const date = (await text(p1, [655, 703, 765, 728], '0123456789/')).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const iso = date ? `${date[3]}-${date[1].padStart(2, '0')}-${date[2].padStart(2, '0')}` : null;
  const gender = await text(p1, [400, 830, 560, 856], '');
  got.push(['measuredAt', { value: iso, sure: true }, g.measuredAt]);
  got.push(['gender', { value: /^F/i.test(gender) ? 'female' : /^M/i.test(gender) ? 'male' : null, sure: true }, g.gender]);
  const p2 = P(2), pct = '0123456789%/', first = /^(\d+)%/;
  got.push(['skinAge', await readNumber(prep(p2, [345, 203, 430, 232])), g.skinAge]);
  got.push(['rednessLevel', choice(checkedIndex(p2, [383, 443, 503, 563, 622].map((x) => [x, 367]))), g.rednessLevel]);
  got.push(['acneLevel', choice(checkedIndex(p2, [383, 443, 503, 563, 622].map((x) => [x, 433]))), g.acneLevel]);
  got.push(['skinType', { value: skinTypeDot(p2), sure: true }, g.skinType]);
  got.push(['moistureTotal', await readNumber(prep(p2, [612, 925, 655, 950]), pct, first), g.moisture[0]]);
  got.push(['moistureTZone', await readNumber(prep(p2, [612, 975, 655, 1000]), pct, first), g.moisture[1]]);
  got.push(['moistureUZone', await readNumber(prep(p2, [612, 1025, 655, 1050]), pct, first), g.moisture[2]]);
  // page 3 scale, left → right; golden skinToneLevel uses the same left-to-right numbering
  got.push(['skinToneLevel', choice(checkedIndex(P(3), [305, 375, 450, 525, 597, 670].map((x) => [x, 808]), 9)), g.skinToneLevel]);
  for (const [i, key] of ANALYSES.entries()) {
    const p = P(4 + i), gm = g.metrics[key], sebum = key === 'sebum';
    got.push([`${key}.avg`, await readNumber(prep(p, [622, 434, 735, 455])), gm.avg[0]]);
    const st = checkedIndex(p, sebum ? SEBUM5 : STATUS3, sebum ? 8 : 9);
    if (sebum) got.push([`${key}.level`, choice(st), gm.level]);
    else got.push([`${key}.grade`, { value: st >= 0 ? ['good', 'normal', 'bad'][st] : null, sure: st >= 0 }, gm.grade]);
    if (key === 'skin_tone') got.push(['darkCircleLevel', choice(checkedIndex(p, [334, 387, 440, 493].map((x) => [x, 897]), 7)), g.darkCircleLevel]);
  }
  ms += performance.now() - t0;
  for (const [path, r, want] of got) {
    const o = r.value === null ? 'missing' : r.value === want ? (r.sure ? 'ok' : 'ok_flagged') : r.sure ? 'wrong_silent' : 'wrong_flagged';
    tally[o]++;
    if (o !== 'ok' && o !== 'ok_flagged') notes.push(`${file} ${path}: got ${r.value ?? '∅'} want ${want} (${o})`);
  }
}
await worker.terminate();
const total = Object.values(tally).reduce((a, b) => a + b, 0), correct = tally.ok + tally.ok_flagged;
console.log(`reference reader | files ${files.join(', ')}`);
console.log(`fields ${total} | correct ${correct} (${((100 * correct) / total).toFixed(1)}%) | flagged-but-correct ${tally.ok_flagged} | wrong-flagged ${tally.wrong_flagged} | WRONG-SILENT ${tally.wrong_silent} | missing ${tally.missing} | read ${(ms / files.length / 1000).toFixed(1)} s/PDF (excl. render)`);
for (const n of notes) console.log('  ' + n);
