// Browser adapters for the LineVu parser (src/pdf): pdf.js rendering, Tesseract OCR, hashing, photo encoding.
// Everything runs locally in the browser; the PDF itself never leaves the device (FR-L5).
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker } from 'tesseract.js';
import type { Img } from '../../pdf/image';
import { tesseractOcr, type Ocr } from '../../pdf/ocr';
import { BASE_WIDTH, RENDER_SCALE } from '../../pdf/template';
import type { PageSource } from '../../pdf/extract';
import { compressToBudget, type PhotoPolicy } from '../../lib/photo';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export async function sha256(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function openPdf(buf: ArrayBuffer): Promise<PDFDocumentProxy> {
  // pdf.js takes ownership of the buffer; hand it a copy so the caller's stays usable
  return getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
}

async function renderToCanvas(doc: PDFDocumentProxy, pageNo: number, width: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNo);
  const vp1 = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / vp1.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  page.cleanup();
  return canvas;
}

/** Pages rendered on demand at the parser's scale; keeps only the last two in memory (~19 MB each). */
export function pageSource(doc: PDFDocumentProxy): PageSource {
  const cache = new Map<number, Img>();
  return {
    count: doc.numPages,
    async get(pageNo) {
      const hit = cache.get(pageNo);
      if (hit) return hit;
      const c = await renderToCanvas(doc, pageNo, BASE_WIDTH * RENDER_SCALE);
      const id = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
      const img: Img = { width: id.width, height: id.height, data: id.data };
      cache.set(pageNo, img);
      if (cache.size > 2) cache.delete(cache.keys().next().value!);
      return img;
    },
  };
}

/** Page preview for the verification screen (object URL, JPEG). */
export async function previewUrl(doc: PDFDocumentProxy, pageNo: number, width = 900): Promise<string> {
  const c = await renderToCanvas(doc, pageNo, width);
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('pratinjau gagal'))), 'image/jpeg', 0.8));
  return URL.createObjectURL(blob);
}

export function imgToCanvas(img: Img): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return c;
}

// One Tesseract worker for the whole session; assets are self-hosted under /ocr (scripts/dev/copy-ocr-assets.ts).
let ocrPromise: Promise<Ocr> | null = null;
export function browserOcr(): Promise<Ocr> {
  ocrPromise ??= createWorker('eng', 1, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/tesseract-core-simd-lstm.wasm.js',
    langPath: '/ocr',
    workerBlobURL: false,
  }).then((w) => tesseractOcr(w as any, imgToCanvas)).catch((e) => { ocrPromise = null; throw e; });
  return ocrPromise;
}

/** Resize + WebP-encode a face photo within the storage budget (PRD §6.3 step 7). */
export async function encodePhoto(img: Img, policy: PhotoPolicy): Promise<Blob> {
  const src = imgToCanvas(img);
  const r = await compressToBudget(async (maxSide, quality) => {
    const k = Math.min(1, maxSide / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode gagal'))), 'image/webp', quality));
    if (blob.type !== 'image/webp') throw new Error('Browser ini tidak bisa membuat gambar WebP. Gunakan Chrome atau Edge terbaru.');
    return { data: blob, bytes: blob.size };
  }, policy);
  return r.data;
}
