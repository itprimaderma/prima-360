// M3 acceptance in a real browser under the production CSP: two sample PDFs are parsed in the browser,
// verified, saved with photos, linked (one directly as a new customer, one via the review queue), and every
// stored value equals the golden set (PRD §9). Uses fictional login/phone; deletes everything it created.
import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';

const FILES = ['1.pdf', '2.pdf'].map((f) => `fixtures-private/${f}`);
const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_ || !FILES.every(existsSync), 'needs the local stack (npm run test:e2e) and fixtures-private/1.pdf, 2.pdf');

const golden = JSON.parse(readFileSync('fixtures/golden.json', 'utf8'));
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const run = Date.now().toString(36);
const username = `e2e_ba_${run}`, PW = 'rahasia-e2e-123';
const phone = `0812${String(Date.now()).slice(-8)}`; // fictional
const hashOf = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
let userId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'ba', full_name: 'BA E2E' });
});

test.afterAll(async () => {
  const { data } = await svc.from('skin_analyses').select('id, customer_id').in('file_hash', FILES.map(hashOf));
  for (const a of data ?? []) {
    const { data: objs } = await svc.storage.from('skin-photos').list(a.id);
    if (objs?.length) await svc.storage.from('skin-photos').remove(objs.map((o) => `${a.id}/${o.name}`));
    await svc.from('skin_analyses').delete().eq('id', a.id);
    if (a.customer_id) await svc.from('customers').delete().eq('id', a.customer_id); // cascades to follow-ups
  }
  if (userId) await svc.auth.admin.deleteUser(userId);
});

/** Compare every stored value with fixtures/golden.json. Returns the mismatches. */
async function diffWithGolden(file: string) {
  const g = golden[file.split('/').pop()!];
  const { data: a } = await svc.from('skin_analyses').select('*, skin_metrics(*, skin_metric_zones(*))').eq('file_hash', hashOf(file)).single();
  const bad: string[] = [];
  const eq = (path: string, got: unknown, want: unknown) => { if (got !== want) bad.push(`${path}: ${got} ≠ ${want}`); };
  eq('measured_at', a.measured_at, g.measuredAt);
  eq('gender', a.linevu_gender, g.gender);
  eq('skin_age', a.skin_age, g.skinAge);
  eq('redness', a.redness_level, g.rednessLevel);
  eq('acne', a.acne_level, g.acneLevel);
  eq('skin_type', a.skin_type, g.skinType);
  eq('moisture', [a.moisture_total, a.moisture_t_zone, a.moisture_u_zone].join('/'), g.moisture.join('/'));
  eq('skin_tone', a.skin_tone_level, g.skinToneLevel);
  eq('dark_circle', a.dark_circle_level, g.darkCircleLevel);
  for (const m of a.skin_metrics) {
    const gm = g.metrics[m.metric];
    eq(`${m.metric}.avg`, m.avg_value, gm.avg[0]);
    eq(`${m.metric}.age_avg`, m.age_group_avg, gm.avg[1]);
    if (gm.grade) eq(`${m.metric}.grade`, m.grade, gm.grade);
    if (gm.level) eq(`${m.metric}.level`, m.level, gm.level);
    for (const z of m.skin_metric_zones) {
      const gz = gm.zones[z.zone_code];
      eq(`${m.metric}.${z.zone_code}`, z.value, gz[0]);
      eq(`${m.metric}.${z.zone_code}.age`, z.age_group_value, gz[1]);
      if (gz.length > 2) eq(`${m.metric}.${z.zone_code}.index`, z.skin_tone_index, gz[2]);
    }
  }
  return { analysis: a, bad, metricCount: a.skin_metrics.length };
}

test('full flow: upload two LineVu PDFs, verify, link (direct and via review), charts, WhatsApp follow-up', async ({ page }) => {
  const cspErrors: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) cspErrors.push(m.text()); });

  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: 'Halo, BA E2E' })).toBeVisible();

  await page.goto('/unggah-linevu');
  await page.locator('input[type=file]').setInputFiles(FILES);
  // the first file is parsed and opened automatically
  await expect(page.getByText('Siap diverifikasi').first()).toBeVisible({ timeout: 5 * 60_000 });
  await expect(page.getByLabel('Tanggal ukur')).toHaveValue(golden['1.pdf'].measuredAt);
  await expect(page.getByLabel('Usia kulit')).toHaveValue(String(golden['1.pdf'].skinAge));
  await expect(page.getByAltText('Halaman 1 PDF LineVu')).toBeVisible();

  // 1.pdf → new LineVu-only customer with a phone number
  await page.getByLabel('Nomor HP pelanggan').fill(phone);
  await page.getByText('Buat pelanggan baru (hanya LineVu)').click();
  await page.getByText('Pelanggan sudah menyetujui').click();
  await page.getByRole('button', { name: 'Simpan hasil terverifikasi' }).click();
  await expect(page.getByText('Tersimpan dan tertaut ke pelanggan.')).toBeVisible({ timeout: 60_000 });

  // 2.pdf (same person) → "Tautkan nanti" → review queue
  await expect(page.getByRole('button', { name: 'Sedang dibuka' })).toBeVisible({ timeout: 5 * 60_000 });
  await expect(page.getByLabel('Tanggal ukur')).toHaveValue(golden['2.pdf'].measuredAt);
  await page.getByText('Tautkan nanti').click();
  await page.getByText('Pelanggan sudah menyetujui').click();
  await page.getByRole('button', { name: 'Simpan hasil terverifikasi' }).click();
  await expect(page.getByText('menunggu di Review Penggabungan')).toBeVisible({ timeout: 60_000 });

  // review: the phone number finds the customer created from 1.pdf as a strong candidate
  await page.goto('/review');
  await page.getByRole('button', { name: 'Tinjau' }).first().click();
  await page.getByLabel('Nomor HP pelanggan').fill(phone);
  await expect(page.getByText('Kuat').first()).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type=radio]').first().check();
  await page.getByRole('button', { name: 'Setujui & tautkan' }).click();
  await expect(page.getByRole('button', { name: 'Tinjau' })).toHaveCount(0, { timeout: 30_000 });

  // stored values equal the golden set; both analyses belong to one customer; 11 photos each
  const r1 = await diffWithGolden(FILES[0]);
  const r2 = await diffWithGolden(FILES[1]);
  expect(r1.bad).toEqual([]);
  expect(r2.bad).toEqual([]);
  expect(r1.metricCount).toBe(11);
  expect(r1.analysis.link_status).toBe('linked');
  expect(r2.analysis.customer_id).toBe(r1.analysis.customer_id);
  for (const a of [r1.analysis, r2.analysis]) {
    const { data: objs } = await svc.storage.from('skin-photos').list(a.id);
    expect(objs).toHaveLength(11);
    const kb = objs!.reduce((t, o) => t + (o.metadata?.size ?? 0), 0) / 1024;
    expect(kb).toBeLessThan(11 * 45); // compression budget (40 KB/photo + slack)
    console.log(`${a.measured_at}: 11 photos, ${kb.toFixed(0)} KB`);
  }
  const { data: cust } = await svc.from('customers').select('display_name, has_linevu, phone_normalized, gender, birth_date').eq('id', r1.analysis.customer_id).single();
  expect(cust).toMatchObject({ has_linevu: true, phone_normalized: `62${phone.slice(1)}` });

  // PRD §8 full flow continues: see the charts, then create and work a WhatsApp follow-up (M4 + M5)
  await page.goto(`/pelanggan/${r1.analysis.customer_id}?tab=kulit`);
  await expect(page.locator('.recharts-wrapper')).toHaveCount(2);
  await page.getByRole('button', { name: 'Buat follow up' }).first().click(); // header button → sheet; after saving the summary shows it
  await page.getByPlaceholder('Ketik nama produk…').fill('Serum Uji E2E');
  await page.getByLabel('Template pesan').selectOption({ label: 'Rekomendasi setelah cek kulit' });
  const message = page.getByLabel(/Pesan WhatsApp/);
  await expect(message).toHaveValue(/Serum Uji E2E/);
  await expect(message).toHaveValue(/yang perlu perhatian|secara umum kondisinya baik/); // {ringkasan_kulit} from the latest check
  await page.getByRole('button', { name: 'Simpan follow up' }).click();

  // "Buka WhatsApp" opens wa.me with the customer's number and the prepared text (the request itself is blocked)
  let waUrl = '';
  await page.context().route('https://wa.me/**', (r) => { waUrl = r.request().url(); return r.fulfill({ status: 200, body: 'ok' }); });
  const popupPromise = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Buka WhatsApp' }).click();
  const popup = await popupPromise;
  await expect.poll(() => waUrl).not.toBe('');
  await popup.close();
  const wa = new URL(waUrl);
  expect(wa.host).toBe('wa.me');
  expect(wa.pathname).toBe(`/62${phone.slice(1)}`);
  expect(wa.searchParams.get('text')).toContain('Serum Uji E2E');

  // each status change: click, then wait until that action is no longer offered (the status really changed)
  for (const action of ['Tandai terkirim', 'Dibalas', 'Membeli']) {
    const button = page.locator('li.card').first().getByRole('button', { name: action, exact: true });
    await button.click();
    await expect(button).toHaveCount(0);
  }
  const { data: fu } = await svc.from('followups').select('status, sent_at, replied_at, closed_at, created_by').eq('customer_id', r1.analysis.customer_id).single();
  expect(fu).toMatchObject({ status: 'bought', created_by: userId });
  expect(fu!.sent_at && fu!.replied_at && fu!.closed_at).toBeTruthy();

  // dashboard renders with this data under the production CSP
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Omzet toko per bulan/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Tipe kulit/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/m5-dashboard.png', fullPage: true });
  expect(cspErrors).toEqual([]);
});
