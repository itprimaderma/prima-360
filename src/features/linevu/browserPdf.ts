// Browser adapters for the LineVu parser (src/pdf): pdf.js rendering, Tesseract OCR, hashing, photo encoding.
// Everything runs locally in the browser; the PDF itself never leaves the device (FR-L5).
import { getDocument, GlobalWorkerOptions, PDFWorker, type PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker } from 'tesseract.js';
import { placeOnPage, type Img } from '../../pdf/image';
import { tesseractOcr, type Ocr } from '../../pdf/ocr';
import { BASE_WIDTH, PAGE_REGIONS, RENDER_SCALE } from '../../pdf/template';
import type { PageSource } from '../../pdf/extract';
import type { PhotoPolicy } from '../../lib/photo';
import type { PhotoJob, PhotoResult } from './photo.worker';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export async function sha256(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// One pdf.js worker for every PDF of the session: a worker per document cost a script load + start-up each time
// (profiled ~0.2 s per PDF) and stayed alive as long as its document. Destroying a document leaves this worker running.
let pdfWorker: PDFWorker | null = null;

export async function openPdf(buf: ArrayBuffer): Promise<PDFDocumentProxy> {
  pdfWorker ??= new PDFWorker();
  // pdf.js takes ownership of the buffer; hand it a copy so the caller's stays usable
  return getDocument({ data: new Uint8Array(buf.slice(0)), worker: pdfWorker }).promise;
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

/**
 * Only the part of a page the parser reads (PAGE_REGIONS), at the parser's scale, placed on a white page-sized image.
 * Whole-pixel offsets keep the pixel grid of a full-page render; ~⅓ of the pixels → render + readback ~3× faster.
 */
async function renderRegion(doc: PDFDocumentProxy, pageNo: number): Promise<Img> {
  const page = await doc.getPage(pageNo);
  const k = (BASE_WIDTH * RENDER_SCALE) / page.getViewport({ scale: 1 }).width;
  const full = page.getViewport({ scale: k });
  const W = Math.round(full.width), H = Math.round(full.height), s = RENDER_SCALE;
  const r = PAGE_REGIONS[pageNo] ?? { x: 0, y: 0, w: BASE_WIDTH, h: H / s };
  const x0 = Math.floor(r.x * s), y0 = Math.floor(r.y * s);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(W, Math.ceil((r.x + r.w) * s)) - x0;
  canvas.height = Math.min(H, Math.ceil((r.y + r.h) * s)) - y0;
  // GPU canvas: pixels are read once per page; a CPU canvas (willReadFrequently) made pdf.js's JPEG draw ~3× slower
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport: page.getViewport({ scale: k, offsetX: -x0, offsetY: -y0 }) }).promise;
  page.cleanup();
  const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0; // free the canvas backing store now
  return placeOnPage(W, H, { width: id.width, height: id.height, data: id.data }, x0, y0);
}

/**
 * Pages rendered on demand (regions only); keeps only the last two in memory (~19 MB each). The cache holds the
 * render in progress too, so the template check and the reader asking for page 1 at once render it once.
 */
export function pageSource(doc: PDFDocumentProxy): PageSource {
  const cache = new Map<number, Promise<Img>>();
  return {
    count: doc.numPages,
    get(pageNo) {
      const hit = cache.get(pageNo);
      if (hit) return hit;
      const img = renderRegion(doc, pageNo);
      cache.set(pageNo, img);
      img.catch(() => cache.delete(pageNo));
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

// Face photos are resized + WebP-encoded in a worker: on the main thread this took ~0.45 s per PDF (profiled) right
// on the reader's critical path. The pixels are transferred, not copied.
let photoWorker: Worker | null = null;
const pending = new Map<number, { resolve: (b: Blob) => void; reject: (e: Error) => void }>();
let nextJob = 0;

/** Resize + WebP-encode a face photo within the storage budget (PRD §6.3 step 7). Takes over `img.data`. */
export function encodePhoto(img: Img, policy: PhotoPolicy): Promise<Blob> {
  if (!photoWorker) {
    photoWorker = new Worker(new URL('./photo.worker.ts', import.meta.url), { type: 'module', name: 'linevu-photo' });
    photoWorker.onmessage = (e: MessageEvent<PhotoResult>) => {
      const job = pending.get(e.data.id);
      pending.delete(e.data.id);
      if ('blob' in e.data) job?.resolve(e.data.blob); else job?.reject(new Error(e.data.error));
    };
    photoWorker.onerror = (e) => { // the worker itself failed (e.g. blocked): fail every waiting photo
      for (const job of pending.values()) job.reject(new Error(`Foto tidak bisa dikompres: ${e.message || 'worker gagal'}`));
      pending.clear();
      photoWorker = null;
    };
  }
  const id = nextJob++;
  const job: PhotoJob = { id, width: img.width, height: img.height, data: img.data, policy };
  return new Promise<Blob>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    photoWorker!.postMessage(job, [img.data.buffer]);
  });
}
