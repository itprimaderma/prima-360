// Visual review: screenshots of the main pages at desktop, tablet and phone width under the production build + CSP.
// Run: npm run test:e2e -- e2e/screens.spec.ts   → test-results/screens/*.png (git-ignored; contain local data)
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const username = `e2e_ui_${Date.now().toString(36)}`, PW = 'rahasia-e2e-123';
let userId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'super_admin', full_name: 'Admin Tampilan' });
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
  ['tugas', '/tugas'], ['aturan', '/aturan'],
  ['dashboard', '/'], ['pelanggan', '/pelanggan'], ['followup', '/followup'], ['template', '/template'],
  ['sinkronisasi', '/sinkronisasi'], ['pengguna', '/pengguna'], ['penyimpanan', '/penyimpanan'], ['review', '/review'],
  ['analisis', '/analisis-kulit'], ['impor', '/analisis-kulit/tambah'], ['kualitas', '/kualitas-data'], ['audit', '/audit'], ['penjualan', '/penjualan'], ['isian', '/isian-qr'], ['produk', '/produk'], ['aktivitas', '/aktivitas-followup'],
];

for (const [label, width, height] of [['desktop', 1280, 900], ['tablet', 834, 1112], ['phone', 390, 844]] as const) {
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
    // the notification panel
    await page.goto('/');
    await page.getByRole('button', { name: /^Pemberitahuan/ }).click();
    await expect(page.getByRole('region', { name: 'Pemberitahuan' })).toBeVisible();
    await page.screenshot({ path: `test-results/screens/${label}-lonceng.png` });
    await page.keyboard.press('Escape');
    // a customer profile with orders, and its timeline
    await page.goto('/pelanggan?urut=spend');
    const first = page.locator('main a[href^="/pelanggan/"]:visible').first(); // table row, or card on phones
    const name = (await first.textContent()) ?? ''; // starts with the name in both layouts
    await first.click();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('tab', { name: 'Riwayat' })).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: `test-results/screens/${label}-profil.png`, fullPage: true });
    await page.getByRole('tab', { name: 'Riwayat' }).click();
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `test-results/screens/${label}-linimasa.png`, fullPage: true });

    // top-bar search: results while typing, Enter opens the customer card
    await page.getByRole('combobox', { name: 'Cari pelanggan' }).fill(name.slice(0, 5));
    await expect(page.getByRole('listbox', { name: 'Hasil pencarian' }).getByRole('option').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `test-results/screens/${label}-cari.png` });
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Kartu Pelanggan' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `test-results/screens/${label}-kartu.png` });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Kartu Pelanggan' })).toHaveCount(0);
  });
}
