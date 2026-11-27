// OCR abstraction so extraction logic runs unchanged in the browser and in Node tests.
import type { Img } from './image.ts';

export type OcrMode =
  | 'digits' // 0-9 only, single line
  | 'date' // 0-9 and '/'
  | 'percent' // "18% / 30%"
  | 'text'; // free single-line text

export interface OcrResult {
  text: string;
  /** 0–1 */
  confidence: number;
}

export interface Ocr {
  read(img: Img, mode: OcrMode): Promise<OcrResult>;
}

export const OCR_WHITELIST: Record<OcrMode, string> = {
  digits: '0123456789',
  date: '0123456789/',
  percent: '0123456789%/ ',
  text: '',
};

/**
 * Tesseract.js adapter. `toInput` turns an Img into whatever tesseract accepts
 * in the current runtime (a canvas/ImageData in the browser, a PNG Buffer in Node).
 */
export function tesseractOcr(
  worker: { setParameters(p: Record<string, string>): Promise<unknown>; recognize(i: unknown): Promise<{ data: { text: string; confidence: number } }> },
  toInput: (img: Img) => unknown,
): Ocr {
  let current: OcrMode | null = null;
  return {
    async read(img, mode) {
      if (mode !== current) {
        await worker.setParameters({
          tessedit_char_whitelist: OCR_WHITELIST[mode],
          tessedit_pageseg_mode: '7', // single text line
        });
        current = mode;
      }
      const r = await worker.recognize(toInput(img));
      return { text: r.data.text.trim(), confidence: r.data.confidence / 100 };
    },
  };
}
