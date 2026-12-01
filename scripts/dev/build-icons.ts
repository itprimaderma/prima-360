// E17: renders the PWA / favicon PNGs from public/icons/*.svg with Playwright's Chromium (no extra dependency).
// Usage: npx tsx scripts/dev/build-icons.ts   (output is committed; re-run only when the SVGs change)
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const jobs: [svg: string, size: number, out: string][] = [
  ['icon.svg', 192, 'icon-192.png'],
  ['icon.svg', 512, 'icon-512.png'],
  ['icon-maskable.svg', 512, 'icon-maskable-512.png'],
  ['icon-maskable.svg', 180, 'apple-touch-icon.png'], // iOS rounds the corners itself
  ['icon.svg', 32, 'favicon-32.png'],
];
const browser = await chromium.launch({ channel: 'chrome' }); // same installed Chrome as the E2E tests
const page = await browser.newPage();
for (const [svg, size, out] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  const markup = readFileSync(`public/icons/${svg}`, 'utf8').replace('<svg ', `<svg width="${size}" height="${size}" `);
  await page.setContent(`<style>html,body{margin:0;background:transparent}</style>${markup}`);
  await page.screenshot({ path: `public/icons/${out}`, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  console.log(`public/icons/${out}`);
}
await browser.close();
