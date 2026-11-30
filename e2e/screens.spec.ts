// Visual review: screenshots of the main pages at desktop and tablet width under the production build + CSP.
// Run: npm run test:e2e -- e2e/screens.spec.ts   → test-results/screens/*.png (git-ignored; contain local data)
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/lib/username';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const username = `e2e_ui_${Date.now().toString(36)}`, PW = 'rahasia-e2e-123';
let userId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'admin', full_name: 'Admin Tampilan' });
});
test.afterAll(async () => { if (userId) await svc.auth.admin.deleteUser(userId); });

async function login(page: Page) {
  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: /Halo, Admin Tampilan/ })).toBeVisible();
}

const PAGES: [string, string][] = [
  ['dashboard', '/'], ['pelanggan', '/pelanggan'], ['followup', '/followup'], ['template', '/template'],
  ['sinkronisasi', '/sinkronisasi'], ['pengguna', '/pengguna'], ['penyimpanan', '/penyimpanan'], ['review', '/review'],
  ['unggah', '/unggah-linevu'], ['kualitas', '/kualitas-data'],
];

for (const [label, width, height] of [['desktop', 1280, 900], ['tablet', 834, 1112]] as const) {
  test(`screens ${label}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/masuk');
    await page.screenshot({ path: `test-results/screens/${label}-masuk.png` });
    await login(page);
    for (const [name, path] of PAGES) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `test-results/screens/${label}-${name}.png`, fullPage: true });
    }
    // a customer profile with orders
    await page.goto('/pelanggan?urut=spend');
    await page.locator('tbody a').first().click();
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `test-results/screens/${label}-profil.png`, fullPage: true });
  });
}
