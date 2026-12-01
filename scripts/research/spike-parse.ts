// M0(b) spike: run the browser extraction code in Node over PDFs, report values, timing, photo sizes.
// Usage: npx tsx scripts/research/spike-parse.ts fixtures-private/*.pdf [--out <dir>]
import { createWorker } from 'tesseract.js';
import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync, mkdirSync } from 'node:fs';
import { basename } from 'node:path';
import { renderPdf, toCanvas } from './node-pdf.ts';
import { tesseractOcr } from '../../src/pdf/ocr.ts';
import { extractLinevu, checkTemplate } from '../../src/pdf/extract.ts';
import { validateExtraction } from '../../src/pdf/validate.ts';
import { RENDER_SCALE } from '../../src/pdf/template.ts';
import type { Img } from '../../src/pdf/image.ts';
import { compressToBudget } from '../../src/lib/photo.ts';
import type { Field } from '../../src/pdf/types.ts';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outDir = outIdx >= 0 ? args.splice(outIdx, 2)[1] : null;
const files = args;

/** Node stand-in for the browser encoder: resize so the longest side ≤ maxSide, encode WebP. */
const webpEncoder = (img: Img) => async (maxSide: number, quality: number) => {
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = createCanvas(Math.round(img.width * k), Math.round(img.height * k));
  c.getContext('2d').drawImage(toCanvas(img), 0, 0, c.width, c.height);
  const data = c.toBuffer('image/webp', Math.round(quality * 100));
  return { data, bytes: data.length };
};

const v = (f: Field<unknown> | null | undefined) =>
  !f ? '-' : `${f.value ?? '∅'}${f.confidence < 0.7 || f.issues.length ? '?' : ''}`;

const worker = await createWorker('eng');
const ocr = tesseractOcr(worker as any, (img) => toCanvas(img).toBuffer('image/png'));

const all: Record<string, unknown> = {};
for (const file of files) {
  const t0 = performance.now();
  const pages = await renderPdf(file, RENDER_SCALE);
  const t1 = performance.now();
  const tplErr = await checkTemplate(pages, ocr, RENDER_SCALE);
  if (tplErr) { console.log(file, 'TEMPLATE ERROR:', tplErr); continue; }
  const { data, photos } = await extractLinevu(pages, ocr, RENDER_SCALE);
  const t2 = performance.now();
  const problems = validateExtraction(data);

  let photoBytes = 0;
  const settings: string[] = [];
  for (const [metric, img] of Object.entries(photos)) {
    const r = await compressToBudget(webpEncoder(img!));
    const buf = r.data;
    photoBytes += r.bytes;
    settings.push(`${r.side}/q${r.quality}${r.withinBudget ? '' : '!'}`);
    if (outDir) { mkdirSync(`${outDir}/${basename(file, '.pdf')}`, { recursive: true }); writeFileSync(`${outDir}/${basename(file, '.pdf')}/${metric}.webp`, buf); }
  }

  console.log(`\n=== ${basename(file)}  render ${((t1 - t0) / 1000).toFixed(1)}s  extract ${((t2 - t1) / 1000).toFixed(1)}s  photos ${(photoBytes / 1024).toFixed(0)} KB (${Object.keys(photos).length}: ${[...new Set(settings)].join(' ')})`);
  console.log(`date ${v(data.measuredAt)} | name ${v(data.name)} | ${v(data.gender)} | born ${v(data.birthDate)}`);
  console.log(`skinAge ${v(data.skinAge)} | redness ${v(data.rednessLevel)} acne ${v(data.acneLevel)} | type ${v(data.skinType)} | moisture ${v(data.moistureTotal)}/${v(data.moistureTZone)}/${v(data.moistureUZone)} | tone ${v(data.skinToneLevel)} darkCircle ${v(data.darkCircleLevel)}`);
  for (const m of data.metrics) {
    const zones = m.zones.map((z) => `${z.zone}=${v(z.value)}/${v(z.ageGroupValue)}${z.skinToneIndex ? `[${v(z.skinToneIndex)}]` : ''}`).join(' ');
    console.log(`  ${m.metric.padEnd(16)} avg ${v(m.avg)}/${v(m.ageGroupAvg)} ${m.grade ? v(m.grade) : 'lvl ' + v(m.level)} | ${zones}`);
  }
  for (const p of problems) console.log(`  ! ${p.path}: ${p.message}`);
  all[basename(file)] = data;
}
await worker.terminate();
if (outDir) writeFileSync(`${outDir}/extraction.json`, JSON.stringify(all, null, 2));
