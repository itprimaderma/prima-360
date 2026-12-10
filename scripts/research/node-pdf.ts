// Node-only helpers for the spike: render PDF pages to Img via pdfjs + @napi-rs/canvas, save PNG/WebP.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
import { readFileSync, writeFileSync } from 'node:fs';
import { placeOnPage, type Img, type Rect } from '../../src/pdf/image.ts';
import { BASE_WIDTH } from '../../src/pdf/template.ts';

/** Render every page; with `regions` (base px per page number) only those areas, like the browser does. */
export async function renderPdf(path: string, scale = 2, regions?: Record<number, Rect>): Promise<Img[]> {
  const data = new Uint8Array(readFileSync(path));
  const task = getDocument({ data });
  const doc = await task.promise;
  const pages: Img[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const k = (BASE_WIDTH * scale) / vp.width;
    const full = page.getViewport({ scale: k });
    const W = Math.round(full.width), H = Math.round(full.height);
    const r = regions?.[p];
    const x0 = r ? Math.floor(r.x * scale) : 0, y0 = r ? Math.floor(r.y * scale) : 0;
    const w = r ? Math.min(W, Math.ceil((r.x + r.w) * scale)) - x0 : W, h = r ? Math.min(H, Math.ceil((r.y + r.h) * scale)) - y0 : H;
    const viewport = page.getViewport({ scale: k, offsetX: -x0, offsetY: -y0 });
    const canvas = createCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx as any, canvas: canvas as any, viewport }).promise;
    const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const part = { width: id.width, height: id.height, data: new Uint8ClampedArray(id.data) };
    pages.push(r ? placeOnPage(W, H, part, x0, y0) : part);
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
