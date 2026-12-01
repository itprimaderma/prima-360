// Node-only helpers for the spike: render PDF pages to Img via pdfjs + @napi-rs/canvas, save PNG/WebP.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
import { readFileSync, writeFileSync } from 'node:fs';
import type { Img } from '../../src/pdf/image.ts';
import { BASE_WIDTH } from '../../src/pdf/template.ts';

export async function renderPdf(path: string, scale = 2): Promise<Img[]> {
  const data = new Uint8Array(readFileSync(path));
  const task = getDocument({ data });
  const doc = await task.promise;
  const pages: Img[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (BASE_WIDTH * scale) / vp.width });
    const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx as any, canvas: canvas as any, viewport }).promise;
    const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
    pages.push({ width: id.width, height: id.height, data: new Uint8ClampedArray(id.data) });
  }
  await task.destroy();
  return pages;
}

export function toCanvas(img: Img) {
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  const id = ctx.createImageData(img.width, img.height);
  id.data.set(img.data);
  ctx.putImageData(id, 0, 0);
  return c;
}

export function savePng(img: Img, path: string) {
  writeFileSync(path, toCanvas(img).toBuffer('image/png'));
}
