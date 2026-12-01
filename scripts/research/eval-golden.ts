// Accuracy of the extractor against fixtures/golden.json (PRD §9, G2: ≥95% read correctly before correction).
// Usage: npx tsx scripts/research/eval-golden.ts [1.pdf 2.pdf ...]   (default: every golden entry present in fixtures-private/)
import { readFileSync, existsSync } from 'node:fs';
import { createWorker } from 'tesseract.js';
import { renderPdf, toCanvas } from './node-pdf.ts';
import { tesseractOcr } from '../../src/pdf/ocr.ts';
import { extractLinevu } from '../../src/pdf/extract.ts';
import { RENDER_SCALE } from '../../src/pdf/template.ts';
import type { Field, LinevuExtraction } from '../../src/pdf/types.ts';

const golden = JSON.parse(readFileSync('fixtures/golden.json', 'utf8'));
const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : Object.keys(golden).filter((k) => k.endsWith('.pdf') && existsSync(`fixtures-private/${k}`));

type Outcome = 'ok' | 'ok_flagged' | 'wrong_flagged' | 'wrong_silent' | 'missing';
const tally: Record<Outcome, number> = { ok: 0, ok_flagged: 0, wrong_flagged: 0, wrong_silent: 0, missing: 0 };
const notes: string[] = [];

function pairs(d: LinevuExtraction, g: any): [string, Field<unknown> | null, unknown][] {
  const out: [string, Field<unknown> | null, unknown][] = [
    ['measuredAt', d.measuredAt, g.measuredAt],
    ['gender', d.gender, g.gender],
    ['skinAge', d.skinAge, g.skinAge],
    ['rednessLevel', d.rednessLevel, g.rednessLevel],
    ['acneLevel', d.acneLevel, g.acneLevel],
    ['skinType', d.skinType, g.skinType],
    ['moistureTotal', d.moistureTotal, g.moisture[0]],
    ['moistureTZone', d.moistureTZone, g.moisture[1]],
    ['moistureUZone', d.moistureUZone, g.moisture[2]],
    ['skinToneLevel', d.skinToneLevel, g.skinToneLevel],
    ['darkCircleLevel', d.darkCircleLevel, g.darkCircleLevel],
  ];
  for (const m of d.metrics) {
    const gm = g.metrics[m.metric];
    out.push([`${m.metric}.avg`, m.avg, gm.avg[0]], [`${m.metric}.ageAvg`, m.ageGroupAvg, gm.avg[1]]);
    if (m.grade) out.push([`${m.metric}.grade`, m.grade, gm.grade]);
    if (m.level) out.push([`${m.metric}.level`, m.level, gm.level]);
    for (const z of m.zones) {
      const gz = gm.zones[z.zone];
      out.push([`${m.metric}.${z.zone}`, z.value, gz[0]], [`${m.metric}.${z.zone}.age`, z.ageGroupValue, gz[1]]);
      if (z.skinToneIndex) out.push([`${m.metric}.${z.zone}.index`, z.skinToneIndex, gz[2]]);
    }
  }
  return out;
}

const worker = await createWorker('eng');
const ocr = tesseractOcr(worker as any, (img) => toCanvas(img).toBuffer('image/png'));
for (const file of files) {
  const pages = await renderPdf(`fixtures-private/${file}`, RENDER_SCALE);
  const { data } = await extractLinevu(pages, ocr, RENDER_SCALE);
  for (const [path, f, want] of pairs(data, golden[file])) {
    const flagged = !f || f.confidence < 0.7 || f.issues.length > 0;
    let o: Outcome;
    if (!f || f.value === null) o = 'missing';
    else if (f.value === want) o = flagged ? 'ok_flagged' : 'ok';
    else o = flagged ? 'wrong_flagged' : 'wrong_silent';
    tally[o]++;
    if (o !== 'ok' && o !== 'ok_flagged') notes.push(`${file} ${path}: got ${f?.value ?? '∅'} want ${want} (${o})`);
  }
}
await worker.terminate();

const total = Object.values(tally).reduce((a, b) => a + b, 0);
const correct = tally.ok + tally.ok_flagged;
console.log(`files ${files.join(', ')}`);
console.log(`fields ${total} | correct ${correct} (${((100 * correct) / total).toFixed(1)}%) | flagged-but-correct ${tally.ok_flagged} | wrong-flagged ${tally.wrong_flagged} | WRONG-SILENT ${tally.wrong_silent} | missing ${tally.missing}`);
for (const n of notes) console.log('  ' + n);
process.exitCode = tally.wrong_silent > 0 ? 1 : 0;
