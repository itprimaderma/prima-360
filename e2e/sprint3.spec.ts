// Sprint 3 in the browser: first-time tour, command palette (Ctrl+K), page help (?), CSV export → audit log.
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/lib/username';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const username = `e2e_s3_${Date.now().toString(36)}`, PW = 'rahasia-e2e-123';
let userId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'admin', full_name: 'Admin Sprint Tiga' });
});
test.afterAll(async () => {
  if (!userId) return;
  await svc.from('audit_logs').delete().eq('user_id', userId);
  await svc.auth.admin.deleteUser(userId);
});

async function login(page: Page, waitHome = true) {
  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  if (waitHome) await expect(page.getByRole('heading', { name: /Halo, Admin Sprint Tiga/ })).toBeVisible({ timeout: 20_000 });
}

test('first-time tour shows once per user', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } }); // no skip flag
  const page = await ctx.newPage();
  await login(page, false);
  const tour = page.getByRole('dialog', { name: 'Selamat datang di Prima 360' });
  await expect(tour).toBeVisible();
  await page.getByRole('button', { name: 'Berikutnya' }).click();
  await expect(page.getByRole('heading', { name: 'Mulai dari Tugas Hari Ini' })).toBeVisible();
  await page.getByRole('button', { name: 'Lewati' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: /Halo, Admin Sprint Tiga/ })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await ctx.close();
});

test('command palette and page help', async ({ page }) => {
  await login(page);
  // pages by keyword
  await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox', { name: 'Perintah cepat' });
  await input.fill('audit');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/audit$/);
  await expect(page.getByRole('heading', { name: 'Audit Log' })).toBeVisible();
  // a customer by name opens the customer card
  const { data } = await svc.from('customers').select('display_name').not('phone_normalized', 'is', null).limit(1).single();
  await page.keyboard.press('Control+k');
  await input.fill(data!.display_name);
  await expect(page.getByRole('listbox', { name: 'Hasil' }).getByText('Pelanggan', { exact: true })).toBeVisible();
  await page.getByRole('option').filter({ hasText: data!.display_name }).first().click({ timeout: 10_000 });
  await expect(page.getByRole('dialog', { name: 'Kartu Pelanggan' })).toBeVisible();
  await page.keyboard.press('Escape');
  // help for the current page
  await page.keyboard.press('?'); // still on /audit, focus outside any field
  await expect(page.getByRole('dialog', { name: 'Bantuan: Audit Log' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/pelanggan'); // the search box has focus here, so ? types; use the top bar button
  await page.getByRole('button', { name: 'Bantuan halaman ini' }).click();
  await expect(page.getByRole('dialog', { name: 'Bantuan: Pelanggan' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('admin CSV export is downloaded and audited', async ({ page }) => {
  await login(page);
  await page.goto('/pelanggan?segmen=all&urut=spend');
  await expect(page.locator('tbody a').first()).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Ekspor CSV' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^pelanggan-all-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync((await download.path())!, 'utf8');
  expect(csv.split('\r\n')[0]).toBe('﻿Nama;HP;Member sejak;Segmen;Order selesai;Total belanja (Rp);Transaksi terakhir;BA terakhir;Channel;Cek kulit terakhir;Tipe kulit;Jangan dihubungi');
  await expect(page.getByText(/pelanggan diekspor/)).toBeVisible();

  await page.goto('/audit');
  await page.getByLabel('Aktivitas').selectOption('export');
  const row = page.locator('tbody tr').first();
  await expect(row).toContainText('Ekspor CSV');
  await expect(row).toContainText('Admin Sprint Tiga');
  await expect(row).toContainText('segmen=all');
});
