// E17: at phone width (390px) no page may scroll sideways. On failure the widest elements are listed.
import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const username = `e2e_hp_${Date.now().toString(36)}`, PW = 'rahasia-e2e-123';
let userId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'super_admin', full_name: 'Admin HP' });
});
test.afterAll(async () => { if (userId) await svc.auth.admin.deleteUser(userId); });

test.use({ viewport: { width: 390, height: 844 } });

test('no sideways scrolling on phones', async ({ page }) => {
  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: /Halo, Admin HP/ })).toBeVisible({ timeout: 20_000 });
  const { data } = await svc.from('orders').select('customer_id').eq('channel', 'pos').not('customer_id', 'is', null).order('ordered_at', { ascending: false }).limit(1).single();
  const paths = ['/', '/tugas', '/pelanggan', `/pelanggan/${data!.customer_id}`, '/followup', '/template', '/aturan', '/sinkronisasi',
    '/pengguna', '/penyimpanan', '/review', '/analisis-kulit', '/analisis-kulit/tambah', '/kualitas-data', '/audit', '/penjualan', '/isian-qr', '/produk', '/aktivitas-followup'];
  const problems: string[] = [];
  for (const path of paths) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
    const wide = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth <= w) return [];
      return [...document.querySelectorAll('body *')]
        .filter((el) => el.getBoundingClientRect().right > w + 1 && !el.closest('.overflow-x-auto, [class*="overflow-x-"]'))
        .slice(0, 6)
        .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 80)} → ${Math.round(el.getBoundingClientRect().right)}px`);
    });
    if (wide.length) problems.push(`${path}\n  ${wide.join('\n  ')}`);
  }
  expect(problems, problems.join('\n')).toEqual([]);
});
