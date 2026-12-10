// M4 acceptance in a real browser under the production CSP: customer search → 360° profile → skin tab shows the
// progress charts for two samples, the two-date comparison (values = golden set) and the private photos via
// signed URLs. Seeds fictional data from fixtures/golden.json; deletes it afterwards.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';
import { METRIC_PAGES } from '../src/pdf/template';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');

const golden = JSON.parse(readFileSync('fixtures/golden.json', 'utf8'));
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const run = Date.now().toString(36);
const username = `e2e_cu_${run}`, PW = 'rahasia-e2e-123';
const NAME = `Kirana Uji ${run}`;
let userId = '', customerId = '';
const analysisIds: string[] = [];

function webp(label: string): Buffer {
  const c = createCanvas(120, 160);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d6b48a'; ctx.fillRect(0, 0, 120, 160);
  ctx.fillStyle = '#333'; ctx.font = '16px sans-serif'; ctx.fillText(label, 10, 80);
  return c.toBuffer('image/webp', 80);
}

/** One analysis built from a golden-set entry (values only, fictional person). */
async function seedAnalysis(file: string) {
  const g = golden[file];
  const id = crypto.randomUUID();
  analysisIds.push(id);
  const { error } = await svc.from('skin_analyses').insert({
    id, customer_id: customerId, link_status: 'linked', status: 'verified', consent_confirmed: true, consent_at: new Date().toISOString(), file_hash: `e2e-${run}-${file}`,
    measured_at: g.measuredAt, linevu_name: NAME, linevu_gender: g.gender, linevu_birth_date: '1995-02-03', skin_age: g.skinAge,
    redness_level: g.rednessLevel, acne_level: g.acneLevel, skin_type: g.skinType, moisture_total: g.moisture[0],
    moisture_t_zone: g.moisture[1], moisture_u_zone: g.moisture[2], skin_tone_level: g.skinToneLevel, dark_circle_level: g.darkCircleLevel,
  });
  if (error) throw error;
  for (const mp of METRIC_PAGES) {
    const gm = g.metrics[mp.metric];
    const path = `${id}/${mp.metric}.webp`;
    await svc.storage.from('skin-photos').upload(path, webp(`${mp.metric} ${g.measuredAt}`), { contentType: 'image/webp' });
    await svc.from('skin_metrics').insert({ analysis_id: id, metric: mp.metric, avg_value: gm.avg[0], age_group_avg: gm.avg[1],
      grade: gm.grade ?? null, level: gm.level ?? null, photo_path: path });
    await svc.from('skin_metric_zones').insert(Object.entries(gm.zones as Record<string, number[]>).map(([zone_code, v]) => ({
      analysis_id: id, metric: mp.metric, zone_code, value: v[0], age_group_value: v[1], skin_tone_index: v[2] ?? null })));
  }
}

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'ba', full_name: 'BA Profil' });
  const { data: c } = await svc.from('customers').insert({ display_name: NAME, phone_status: 'missing', has_linevu: true }).select('id').single();
  customerId = c!.id;
  await seedAnalysis('1.pdf');
  await seedAnalysis('2.pdf');
});

test.afterAll(async () => {
  for (const id of analysisIds) {
    await svc.storage.from('skin-photos').remove(METRIC_PAGES.map((m) => `${id}/${m.metric}.webp`));
  }
  if (customerId) await svc.from('customers').delete().eq('id', customerId); // cascades to analyses
  if (userId) await svc.auth.admin.deleteUser(userId);
});

test('search a customer, open the 360° profile, see progress charts, comparison and photos', async ({ page }) => {
  const cspErrors: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) cspErrors.push(m.text()); });
  const g1 = golden['1.pdf'], g2 = golden['2.pdf'];

  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: 'Halo, BA Profil' })).toBeVisible({ timeout: 15_000 }); // login can be slow on a busy machine

  await page.getByRole('link', { name: 'Pelanggan', exact: true }).click();
  await page.getByPlaceholder('Cari nama atau nomor HP…').fill(`kirana uji ${run}`);
  await expect(page.getByText('1 pelanggan')).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: 'test-results/m4-list.png' });
  await page.getByRole('link', { name: NAME }).click();

  // Ringkasan: latest result
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible();
  await expect(page.getByText('Lihat perkembangan (2 pengecekan)')).toBeVisible();
  await page.screenshot({ path: 'test-results/m4-summary.png', fullPage: true });

  // Analisis Kulit: two charts with one line per series, comparison = golden diff, photos load
  await page.getByRole('tab', { name: 'Analisis Kulit' }).click();
  await expect(page.locator('.recharts-wrapper')).toHaveCount(2);
  await expect(page.locator('.recharts-wrapper').first().locator('.recharts-line')).toHaveCount(4);
  await expect(page.locator('.recharts-wrapper').nth(1).locator('.recharts-line')).toHaveCount(2);
  await expect(page.locator('.recharts-wrapper').first().locator('.recharts-line-dots circle').first()).toBeVisible();

  const poresDelta = g2.metrics.pores.avg[0] - g1.metrics.pores.avg[0];
  const avgRow = page.locator('caption', { hasText: 'Pori-pori per zona' }).locator('..').locator('tbody tr').first();
  await expect(avgRow).toContainText(`${g1.metrics.pores.avg[0]}`);
  await expect(avgRow).toContainText(`${g2.metrics.pores.avg[0]}`);
  await expect(avgRow).toContainText(poresDelta > 0 ? `+${poresDelta}` : String(poresDelta));

  const photos = page.locator('figure img');
  await expect(photos).toHaveCount(2);
  for (const img of await photos.all()) {
    await expect(img).toHaveJSProperty('complete', true);
    expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  }

  await page.screenshot({ path: 'test-results/m4-skin-tab.png', fullPage: true }); // for visual review (git-ignored)

  // switching metric updates the photos and the table
  await page.getByRole('button', { name: 'Sebum' }).click();
  await expect(page.locator('caption', { hasText: 'Sebum per zona' })).toBeVisible();

  // Riwayat → Transaksi and the follow-up list on the summary render (nothing yet for this fictional customer)
  await page.getByRole('tab', { name: 'Riwayat' }).click();
  await page.getByRole('button', { name: 'Transaksi', exact: true }).click();
  await expect(page.getByText('Belum ada transaksi di toko.')).toBeVisible();
  await page.getByRole('tab', { name: 'Ringkasan' }).click();
  await expect(page.getByText('Belum ada follow up.')).toBeVisible();

  // Ubah data (BA and up); the old "Gabungkan" button is gone from the profile
  await expect(page.getByRole('button', { name: 'Gabungkan' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ubah data' }).click();
  const sheet = page.getByRole('dialog', { name: 'Ubah data pelanggan' });
  await sheet.getByLabel('No HP (WhatsApp)').fill('0812');
  await sheet.getByRole('button', { name: 'Simpan' }).click();
  await expect(sheet.getByText('Nomor HP tidak valid (mis. 0812…)')).toBeVisible();
  await sheet.getByLabel('No HP (WhatsApp)').fill('');
  await sheet.getByLabel('Alamat').fill('Jl. Uji E2E 7');
  await page.screenshot({ path: 'test-results/m4-edit.png' });
  await sheet.getByRole('button', { name: 'Simpan' }).click();
  await expect(page.getByText('Data pelanggan disimpan')).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Jl. Uji E2E 7')).toBeVisible();
  expect(cspErrors).toEqual([]);
});
