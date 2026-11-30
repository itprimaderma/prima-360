import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The OCR golden tests saturate the CPU; running them alongside the local-Supabase tests (Docker) makes those
    // flaky with "fetch failed" / hook timeouts. One file at a time keeps `npm test` reliable (~1 min).
    fileParallelism: false,
    exclude: ['**/node_modules/**', 'e2e/**'], // Playwright specs (npm run test:e2e)
  },
});
