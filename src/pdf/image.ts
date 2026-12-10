/** Minimal RGBA image, compatible with browser ImageData. */
export interface Img {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A page-sized image that is white except for `part`, placed at whole-pixel offset (x0, y0).
 * Lets the extractor keep page coordinates while only a region of the page was rendered.
 */
export function placeOnPage(width: number, height: number, part: Img, x0: number, y0: number): Img {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const w = Math.min(part.width, width - x0);
  for (let y = 0; y < part.height && y0 + y < height; y++)
    data.set(part.data.subarray(y * part.width * 4, (y * part.width + w) * 4), ((y0 + y) * width + x0) * 4);
  return { width, height, data };
}

export function crop(img: Img, r: Rect): Img {
  const x0 = Math.max(0, Math.round(r.x));
  const y0 = Math.max(0, Math.round(r.y));
  const w = Math.min(img.width - x0, Math.round(r.w));
  const h = Math.min(img.height - y0, Math.round(r.h));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const src = ((y0 + y) * img.width + x0) * 4;
    out.set(img.data.subarray(src, src + w * 4), y * w * 4);
  }
  return { width: w, height: h, data: out };
}

export function rgb(img: Img, x: number, y: number): [number, number, number] {
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

export function luma(img: Img, x: number, y: number): number {
  const [r, g, b] = rgb(img, x, y);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Count pixels inside rect matching predicate. */
export function countPixels(img: Img, r: Rect, pred: (r: number, g: number, b: number) => boolean): number {
  let n = 0;
  const x1 = Math.min(img.width, Math.round(r.x + r.w));
  const y1 = Math.min(img.height, Math.round(r.y + r.h));
  for (let y = Math.max(0, Math.round(r.y)); y < y1; y++)
    for (let x = Math.max(0, Math.round(r.x)); x < x1; x++) {
      const [R, G, B] = rgb(img, x, y);
      if (pred(R, G, B)) n++;
    }
  return n;
}

/** Scale a rect defined in template base coordinates. */
export function scaleRect(r: Rect, s: number): Rect {
  return { x: r.x * s, y: r.y * s, w: r.w * s, h: r.h * s };
}

/** Grayscale + threshold to black text on white, upscaled by integer factor (helps OCR). */
export function binarize(img: Img, threshold = 140, up = 1): Img {
  const w = img.width * up;
  const h = img.height * up;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = luma(img, Math.floor(x / up), Math.floor(y / up)) < threshold ? 0 : 255;
      const i = (y * w + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = v;
      out[i + 3] = 255;
    }
  return { width: w, height: h, data: out };
}

/** Pad image with white border (Tesseract likes margins). */
export function pad(img: Img, p: number): Img {
  const w = img.width + 2 * p;
  const h = img.height + 2 * p;
  const out = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < img.height; y++)
    out.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y + p) * w + p) * 4);
  return { width: w, height: h, data: out };
}
