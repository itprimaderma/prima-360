// Pixel identity of region rendering vs full-page rendering inside PAGE_REGIONS (spec §10 stage 1). Usage: npx tsx scripts/research/check-regions.ts
import { existsSync } from 'node:fs';
import { renderPdf } from './node-pdf.ts';
import { PAGE_REGIONS, RENDER_SCALE } from '../../src/pdf/template.ts';

for (const f of ['1.pdf', '2.pdf', '3.pdf', '4.pdf', '5.pdf'].filter((f) => existsSync(`fixtures-private/${f}`))) {
  const full = await renderPdf(`fixtures-private/${f}`, RENDER_SCALE);
  const part = await renderPdf(`fixtures-private/${f}`, RENDER_SCALE, PAGE_REGIONS);
  let diff = 0, checked = 0, inner = 0, maxD = 0;
  full.forEach((a, i) => {
    const r = PAGE_REGIONS[i + 1], b = part[i], s = RENDER_SCALE;
    for (let y = Math.floor(r.y * s); y < Math.min(a.height, Math.ceil((r.y + r.h) * s)); y++)
      for (let x = Math.floor(r.x * s); x < Math.min(a.width, Math.ceil((r.x + r.w) * s)); x++) {
        const o = (y * a.width + x) * 4; checked++;
        const d = Math.max(Math.abs(a.data[o] - b.data[o]), Math.abs(a.data[o + 1] - b.data[o + 1]), Math.abs(a.data[o + 2] - b.data[o + 2]));
        if (!d) continue;
        diff++; maxD = Math.max(maxD, d);
        // more than 4 px (2 base px) inside the region edge
        const edge = Math.min(x - Math.floor(r.x * s), Math.ceil((r.x + r.w) * s) - 1 - x, y - Math.floor(r.y * s), Math.ceil((r.y + r.h) * s) - 1 - y);
        if (edge > 4) inner++;
      }
  });
  console.log(`${f}: ${checked} px checked, ${diff} differ (max Δ ${maxD}), ${inner} of them more than 4 px inside the edge`);
}
