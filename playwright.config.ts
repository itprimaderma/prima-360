// Run through `npm run test:e2e` (scripts/dev/e2e.ts builds the app against the local Supabase stack first).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 10 * 60_000, // OCR of two PDFs in the browser
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173', channel: 'chrome', headless: true, viewport: { width: 1280, height: 900 },
    // the first-time tour (E19) would cover the pages under test
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'prima360.tour.skip', value: '1' }] }] },
  },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: false, timeout: 60_000 },
});
