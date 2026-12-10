// Web Worker: resize + WebP-encode one LineVu face photo within the storage budget (PRD §6.3 step 7).
// createImageBitmap and OffscreenCanvas work in workers, so none of this touches the page's main thread.
import { compressToBudget, type PhotoPolicy } from '../../lib/photo';

export interface PhotoJob { id: number; width: number; height: number; data: Uint8ClampedArray; policy: PhotoPolicy }
export type PhotoResult = { id: number; blob: Blob } | { id: number; error: string };

async function encode({ width, height, data, policy }: PhotoJob): Promise<Blob> {
  const src = await createImageBitmap(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height));
  try {
    const r = await compressToBudget(async (maxSide, quality) => {
      const k = Math.min(1, maxSide / Math.max(width, height));
      const w = Math.round(width * k), h = Math.round(height * k);
      const small = await createImageBitmap(src, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
      const c = new OffscreenCanvas(w, h);
      c.getContext('2d')!.drawImage(small, 0, 0, w, h);
      small.close();
      const blob = await c.convertToBlob({ type: 'image/webp', quality });
      if (blob.type !== 'image/webp') throw new Error('Browser ini tidak bisa membuat gambar WebP. Gunakan Chrome atau Edge terbaru.');
      return { data: blob, bytes: blob.size };
    }, policy);
    return r.data;
  } finally {
    src.close();
  }
}

self.onmessage = async (e: MessageEvent<PhotoJob>) => {
  const { id } = e.data;
  try {
    self.postMessage({ id, blob: await encode(e.data) } satisfies PhotoResult);
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies PhotoResult);
  }
};
