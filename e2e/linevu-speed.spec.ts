// Spec §10 stage 1: time to read one LineVu PDF in a real browser (production build + CSP), from choosing the file
// until the verification form is ready (hash, render, OCR, photo encoding), and every value the form is pre-filled
// with equals fixtures/golden.json (browser rendering is GPU canvas, not the Node path the golden test uses).
// Saves nothing; only a temporary BA account.
// Needs the local stack (npm run test:e2e) and fixtures-private/*.pdf (never committed).
import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';

const FILES = ['1.pdf', '2.pdf', '3.pdf', '4.pdf', '5.pdf'].map((f) => `fixtures-private/${f}`).filter(existsSync);
const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_ || !FILES.length, 'needs the local stack (npm run test:e2e) and fixtures-private/*.pdf');

const golden = JSON.parse(readFileSync('fixtures/golden.json', 'utf8'));
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const username = `e2e_speed_${Date.now().toString(36).replace(/\d/g, '')}`, PW = 'rahasia-e2e-123';
let userId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'ba', full_name: 'BA Speed' });
});
test.afterAll(async () => { if (userId) await svc.auth.admin.deleteUser(userId); });

test('reads each sample PDF in the browser and reports the time', async ({ page }) => {
  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: 'Halo, BA Speed' })).toBeVisible({ timeout: 15_000 });
  await page.goto('/analisis-kulit/tambah');

  const times: number[] = [];
  for (const [i, file] of FILES.entries()) {
    const t0 = Date.now();
    await page.locator('input[type=file]').setInputFiles(file);
    await expect(page.getByText('Siap diverifikasi')).toHaveCount(i + 1, { timeout: 120_000 });
    times.push((Date.now() - t0) / 1000);
  }
  // pre-filled values vs the golden set; a wrong value must at least be flagged for the BA (no silent errors)
  const silent: string[] = [], flagged: string[] = [];
  for (const file of FILES) {
    const name = file.split('/').pop()!, g = golden[name];
    await page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: /Periksa|Sedang dibuka/ }).click();
    await expect(page.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: 'Sedang dibuka' })).toBeVisible();
    const form: Record<string, [string, string | null]> = Object.fromEntries(await page.locator('input[name], select[name]')
      .evaluateAll((els) => els.map((e) => [(e as HTMLInputElement).name,
        [(e as HTMLInputElement).value, e.closest('[title]')?.getAttribute('title') ?? null]])));
    const want: Record<string, unknown> = {
      measured_at: g.measuredAt, linevu_gender: g.gender, skin_age: g.skinAge, redness_level: g.rednessLevel, acne_level: g.acneLevel,
      skin_type: g.skinType, moisture_total: g.moisture[0], moisture_t_zone: g.moisture[1], moisture_u_zone: g.moisture[2],
      skin_tone_level: g.skinToneLevel, dark_circle_level: g.darkCircleLevel,
    };
    for (const [m, gm] of Object.entries(g.metrics as Record<string, any>)) {
      want[`metrics.${m}.avg_value`] = gm.avg[0];
      want[`metrics.${m}.age_group_avg`] = gm.avg[1];
      want[m === 'sebum' ? `metrics.${m}.level` : `metrics.${m}.grade`] = m === 'sebum' ? gm.level : gm.grade;
    }
    for (const [k, w] of Object.entries(want)) {
      const [got, flag] = form[k] ?? ['∅', null];
      if (got !== String(w)) (flag ? flagged : silent).push(`${name} ${k}: ${got} ≠ ${w}${flag ? ` (ditandai: ${flag})` : ''}`);
    }
  }
  const total = FILES.length * 44, wrong = silent.length + flagged.length;
  console.log(`LineVu browser accuracy: ${total - wrong}/${total} equal golden | wrong-flagged ${flagged.length} | WRONG-SILENT ${silent.length}`);
  for (const x of [...flagged, ...silent]) console.log('  ' + x);
  expect(silent).toEqual([]);

  const warm = times.slice(1);
  console.log(`LineVu read time per PDF (s): ${times.map((t) => t.toFixed(1)).join(', ')} | first (cold OCR) ${times[0].toFixed(1)} | warm avg ${(warm.reduce((a, b) => a + b, 0) / Math.max(1, warm.length)).toFixed(1)}`);
});
