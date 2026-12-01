// Routing and keyboard behaviour (Dec 2026): 404 page, deep link survives the login, tab titles, focus trap.
import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const username = `e2e_rt_${Date.now().toString(36)}`, PW = 'rahasia-e2e-123';
let userId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'ba', full_name: 'BA Rute' });
});
test.afterAll(async () => { if (userId) await svc.auth.admin.deleteUser(userId); });

test('a shared link survives the login; titles follow the page; unknown paths show a 404; no-access is explained', async ({ page }) => {
  await page.goto('/followup?status=all');
  await expect(page).toHaveURL(/\/masuk$/);
  await expect(page).toHaveTitle('Masuk · Prima 360');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page).toHaveURL(/\/followup\?status=all$/);
  await expect(page).toHaveTitle('Follow Up · Prima 360');
  // breadcrumb: home link, then the current page (not a link)
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(crumbs.getByRole('link', { name: 'Ringkasan' })).toHaveAttribute('href', '/');
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText('Follow Up');
  await page.goto('/template');
  await expect(crumbs.getByRole('link', { name: 'Pengaturan' })).toBeVisible();
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText('Template WA');
  await crumbs.getByRole('link', { name: 'Ringkasan' }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.goto('/halaman-yang-tidak-ada');
  await expect(page.getByRole('heading', { name: 'Halaman tidak ditemukan' })).toBeAttached();
  await expect(page.getByRole('link', { name: 'Ke Ringkasan' })).toBeVisible();
  await page.goto('/pengguna');
  await expect(page.getByText('Anda tidak punya akses ke halaman ini.')).toBeVisible();
});

test('keyboard: skip link, and Tab stays inside an open sheet', async ({ page }) => {
  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: /Halo, BA Rute/ })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Lewati ke konten' })).toBeFocused();

  await page.goto('/followup');
  await page.getByRole('button', { name: 'Tambah follow up' }).click();
  const sheet = page.getByRole('dialog', { name: 'Tambah follow up' });
  await expect(sheet).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
});
