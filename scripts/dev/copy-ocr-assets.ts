// Self-hosts the Tesseract.js browser assets (the CSP allows no third-party CDN, PRD §8):
// worker, SIMD+LSTM core (WASM inlined) and the same "eng 4.0.0_best_int" model the M0 golden set was measured with.
// Runs automatically before `dev` and `build`; output in public/ocr/ is git-ignored.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const pkgDir = (name: string) => dirname(require.resolve(`${name}/package.json`));
const out = 'public/ocr';
mkdirSync(out, { recursive: true });

const files: [string, string][] = [
  [join(pkgDir('tesseract.js'), 'dist/worker.min.js'), 'worker.min.js'],
  [join(pkgDir('tesseract.js-core'), 'tesseract-core-simd-lstm.wasm.js'), 'tesseract-core-simd-lstm.wasm.js'],
  [join(pkgDir('@tesseract.js-data/eng'), '4.0.0_best_int/eng.traineddata.gz'), 'eng.traineddata.gz'],
];
for (const [from, name] of files) copyFileSync(from, join(out, name));
console.log(`OCR assets → ${out}/ (${files.map(([, n]) => n).join(', ')})`);
