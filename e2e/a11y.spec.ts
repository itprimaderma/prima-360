// UI quality gate: axe-core (WCAG 2.1 A/AA) on every page, desktop and phone, as admin (sees the most pages).
// Run: npm run test:e2e -- e2e/a11y.spec.ts
import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const username = `e2e_ax_${Date.now().toString(36)}`, PW = 'rahasia-e2e-123';
let userId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'super_admin', full_name: 'Admin Aksesibilitas' });
});
test.afterAll(async () => { if (userId) await svc.auth.admin.deleteUser(userId); });

const PATHS = ['/', '/tugas', '/pelanggan', '/isian-qr', '/followup', '/aktivitas-followup', '/analisis-kulit', '/analisis-kulit/tambah', '/review', '/penjualan',
  '/template', '/aturan', '/produk', '/sinkronisasi', '/kualitas-data', '/pengguna', '/penyimpanan', '/audit'];

async function scan(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.map((v) => `${where} · ${v.id} (${v.impact}) ×${v.nodes.length}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
}

for (const [label, width, height] of [['desktop', 1280, 900], ['phone', 390, 844]] as const) {
  test(`no WCAG A/AA violations (${label})`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width, height });
    await page.goto('/masuk');
    const found: string[] = await scan(page, '/masuk');
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password').fill(PW);
    await page.getByRole('button', { name: 'Masuk' }).click();
    await expect(page.getByRole('heading', { name: /Halo, Admin Aksesibilitas/ })).toBeVisible({ timeout: 20_000 });
    for (const p of PATHS) {
      await page.goto(p);
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
      found.push(...(await scan(page, p)));
    }
    const { data } = await svc.from('orders').select('customer_id').eq('channel', 'pos').not('customer_id', 'is', null).limit(1).single();
    await page.goto(`/pelanggan/${data!.customer_id}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
    found.push(...(await scan(page, '/pelanggan/:id')));
    await page.goto('/isi-data?t=x');
    found.push(...(await scan(page, '/isi-data')));
    expect(found, found.join('\n')).toEqual([]);
  });
}
