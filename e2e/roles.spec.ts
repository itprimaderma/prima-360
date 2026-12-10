// Roles (Dec 2026): each role sees only its own menus, tabs and buttons.
import { test, expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail, type Role } from '../src/domain/username';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const run = Date.now().toString(36), PW = 'rahasia-e2e-123';
const ids: string[] = [];
const name = (r: Role) => `e2e_${r.replace('_', '')}_${run}`;

test.beforeAll(async () => {
  for (const role of ['ba', 'supervisor'] as Role[]) {
    const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(name(role)), password: PW, email_confirm: true });
    if (error) throw error;
    ids.push(data.user.id);
    await svc.from('profiles').insert({ id: data.user.id, username: name(role), role, full_name: `Uji ${role}` });
  }
});
test.afterAll(async () => { for (const id of ids) await svc.auth.admin.deleteUser(id); });

async function login(page: Page, role: Role) {
  await page.goto('/masuk');
  await page.getByLabel('Username').fill(name(role));
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`Halo, Uji ${role}`) })).toBeVisible({ timeout: 20_000 });
}
const menu = (page: Page) => page.getByRole('navigation', { name: 'Menu utama' }).first();

test('BA: no sales menu, settings limited to templates, rules and sync', async ({ page }) => {
  await login(page, 'ba');
  for (const item of ['Tugas Hari Ini', 'Pelanggan', 'Follow Up', 'Analisis Kulit', 'Pengaturan']) await expect(menu(page).getByRole('link', { name: item })).toBeVisible();
  await expect(menu(page).getByRole('link', { name: 'Penjualan' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Kinerja saya' })).toBeVisible();
  await menu(page).getByRole('link', { name: 'Pengaturan' }).click();
  const tabs = page.getByRole('navigation', { name: 'Pengaturan' });
  await expect(tabs.getByRole('link')).toHaveText(['Template WA', 'Aturan', 'Produk', 'Sinkronisasi']);
  await expect(page.getByRole('button', { name: 'Sync Sekarang' })).toHaveCount(0);
  await page.goto('/penjualan');
  await expect(page.getByText('Anda tidak punya akses ke halaman ini.')).toBeVisible();
});

test('Supervisor: sales on screen without download, data quality, no accounts or audit', async ({ page }) => {
  await login(page, 'supervisor');
  await expect(page.getByRole('heading', { name: 'Kinerja BA' })).toBeVisible();
  await menu(page).getByRole('link', { name: 'Penjualan' }).click();
  await expect(page.getByRole('heading', { name: 'Penjualan Toko' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unduh Excel' })).toHaveCount(0);
  await menu(page).getByRole('link', { name: 'Pengaturan' }).click();
  await expect(page.getByRole('navigation', { name: 'Pengaturan' }).getByRole('link')).toHaveText(['Template WA', 'Aturan', 'Produk', 'Sinkronisasi', 'Kualitas Data']);
  await page.goto('/pengguna');
  await expect(page.getByText('Anda tidak punya akses ke halaman ini.')).toBeVisible();
});
