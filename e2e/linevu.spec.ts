// LineVu import acceptance in a real browser under the production CSP: two sample PDFs are read in the browser,
// reviewed, saved through the server function linevu-save (photos re-encoded on the server), linked (one by phone as a
// new customer, one as a shared number via the review queue), and every stored value equals the golden set. Uses fictional login/phone; deletes everything it created.
import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';
import { verdict, verdictCounts } from '../src/domain/skin-verdict';
import { fitzpatrickLabel } from '../src/domain/skin-labels';
import { METRICS } from '../src/pdf/types';

const FILES = ['1.pdf', '2.pdf'].map((f) => `fixtures-private/${f}`);
const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_ || !FILES.every(existsSync), 'needs the local stack (npm run test:e2e) and fixtures-private/1.pdf, 2.pdf');

const golden = JSON.parse(readFileSync('fixtures/golden.json', 'utf8'));
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const run = Date.now().toString(36);
const username = `e2e_ba_${run}`, adminName = `e2e_admin_${run}`, PW = 'rahasia-e2e-123';
const phone = `0812${String(Date.now()).slice(-8)}`; // fictional
const hashOf = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
const userIds: string[] = [];
let userId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'ba', full_name: 'BA E2E' });
  const adm = await svc.auth.admin.createUser({ email: usernameToEmail(adminName), password: PW, email_confirm: true });
  if (adm.error) throw adm.error;
  userIds.push(userId, adm.data.user.id);
  await svc.from('profiles').insert({ id: adm.data.user.id, username: adminName, role: 'admin', full_name: 'Admin E2E' });
});

test.afterAll(async () => {
  const { data } = await svc.from('skin_analyses').select('id, customer_id').in('file_hash', FILES.map(hashOf));
  for (const a of data ?? []) {
    const { data: objs } = await svc.storage.from('skin-photos').list(a.id);
    if (objs?.length) await svc.storage.from('skin-photos').remove(objs.map((o) => `${a.id}/${o.name}`));
    await svc.from('skin_analyses').delete().eq('id', a.id);
    if (a.customer_id) await svc.from('customers').delete().eq('id', a.customer_id); // cascades to follow-ups
  }
  for (const id of userIds) await svc.auth.admin.deleteUser(id);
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

test('full flow: upload two LineVu PDFs, verify, link (direct and via review), compare, charts, WhatsApp follow-up, delete', async ({ page, browser }) => {
  const cspErrors: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) cspErrors.push(m.text()); });

  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: 'Halo, BA E2E' })).toBeVisible();

  await page.goto('/unggah-linevu'); // the old address forwards to the import page
  await expect(page).toHaveURL(/\/analisis-kulit\/tambah$/);
  await page.locator('input[type=file]').setInputFiles(FILES);
  // the first file is parsed and opened automatically
  await expect(page.getByText('Siap diverifikasi').first()).toBeVisible({ timeout: 5 * 60_000 });
  await expect(page.getByLabel('Tanggal ukur')).toHaveValue(golden['1.pdf'].measuredAt);
  await expect(page.getByLabel('Usia kulit')).toHaveValue(String(golden['1.pdf'].skinAge));
  await expect(page.getByAltText('Halaman 1 PDF LineVu')).toBeVisible();
  // spec §8.1: read time and sizes, focus on the phone, the OCR name always flagged, a photo with its size per metric
  await expect(page.getByText(/Selesai dibaca dalam [\d,]+ detik \(foto total \d+ KB, PDF \d+ KB\)/).first()).toBeVisible();
  await expect(page.getByLabel('No HP pelanggan')).toBeFocused();
  await expect(page.locator('[title*="nama hasil baca teks"]')).toHaveCount(1);
  await expect(page.getByAltText(/^Foto /)).toHaveCount(11);
  await expect(page.getByText(/^foto \d+ KB$/)).toHaveCount(11);

  // saving needs the phone and consent; the server's answer is shown next to the form
  await page.getByRole('button', { name: 'Simpan hasil terverifikasi' }).click();
  await expect(page.getByText('Isi nomor HP Indonesia yang valid')).toBeVisible();

  // 1.pdf → unknown phone → new customer
  await page.getByLabel('No HP pelanggan').fill(phone);
  await page.getByText('Customer menyetujui penyimpanan foto').click();
  await page.getByRole('button', { name: 'Simpan hasil terverifikasi' }).click();
  await expect(page.getByText('Tersimpan; pelanggan baru dibuat.')).toBeVisible({ timeout: 60_000 });

  // 2.pdf (same person) marked as a shared family number → review queue
  await expect(page.getByRole('button', { name: 'Sedang dibuka' })).toBeVisible({ timeout: 5 * 60_000 });
  await expect(page.getByLabel('Tanggal ukur')).toHaveValue(golden['2.pdf'].measuredAt);

  // leaving with an unsaved result asks first; "Batal" keeps the BA on the page
  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('link', { name: 'Pelanggan', exact: true }).first().click();
  await expect(page).toHaveURL(/\/analisis-kulit\/tambah$/);

  // the phone finds the customer created from 1.pdf: known customer, one earlier check, name kept
  await page.getByLabel('No HP pelanggan').fill(phone);
  await expect(page.getByText(/Pelanggan lama:/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('1 pemeriksaan sebelumnya:')).toBeVisible();
  await expect(page.getByLabel('Nama pelanggan')).not.toBeEditable();
  // same date as the earlier check → warning (not a block); back to the real date
  await page.getByLabel('Tanggal ukur').fill(golden['1.pdf'].measuredAt);
  await expect(page.getByText(/sudah punya pemeriksaan pada/)).toBeVisible();
  await page.getByLabel('Tanggal ukur').fill(golden['2.pdf'].measuredAt);
  await expect(page.getByText(/sudah punya pemeriksaan pada/)).toHaveCount(0);

  await page.getByText('Nomor ini milik anggota keluarga lain').click();
  await page.getByText('Customer menyetujui penyimpanan foto').click();
  await page.getByRole('button', { name: 'Simpan hasil terverifikasi' }).click();
  await expect(page.getByText('menunggu di Review karena nomor HP dipakai bersama')).toBeVisible({ timeout: 60_000 });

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
    for (const o of objs!) expect(o.name).toMatch(/^[0-9a-f-]{36}\.webp$/); // random names (spec §6.2)
    const kb = objs!.reduce((t, o) => t + (o.metadata?.size ?? 0), 0) / 1024;
    expect(kb).toBeLessThan(11 * 80); // re-encoded on the server (WebP q75, ≤ 720 px)
    console.log(`${a.measured_at}: 11 photos, ${kb.toFixed(0)} KB`);
  }
  const { data: cust } = await svc.from('customers').select('display_name, has_linevu, phone_normalized, gender, birth_date').eq('id', r1.analysis.customer_id).single();
  expect(cust).toMatchObject({ has_linevu: true, phone_normalized: `62${phone.slice(1)}` });

  // spec §8.2: the list has one row for this customer; it opens the latest check, compared with the one before
  const [older, latest] = [r1.analysis, r2.analysis].sort((a, b) => a.measured_at.localeCompare(b.measured_at));
  await page.goto(`/analisis-kulit?q=${phone}`);
  const row = page.getByRole('row').filter({ hasText: cust!.display_name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('2×');
  await row.getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`/analisis-kulit/${latest.id}$`));
  await expect(page.getByLabel('Bandingkan dengan')).toHaveValue(older.id);
  const metricOf = (a: any, m: string) => a.skin_metrics.find((x: any) => x.metric === m);
  const counts = verdictCounts(METRICS.map((m) => verdict(m, metricOf(older, m), metricOf(latest, m))));
  for (const [v, n] of Object.entries(counts)) await expect(page.getByLabel('Ringkasan perbandingan')).toContainText(`${n} ${v}`);
  await expect(page.getByRole('article')).toHaveCount(11);
  await expect(page.getByText(fitzpatrickLabel(latest.skin_tone_level)).first()).toBeVisible();
  const firstPhotos = page.getByRole('article').first().locator('img');
  await expect(firstPhotos).toHaveCount(2); // before and after, side by side
  await expect.poll(() => firstPhotos.evaluateAll((els) => els.every((e) => (e as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await expect(page.getByRole('button', { name: /^Hapus / })).toHaveCount(0); // BAs cannot delete
  await page.screenshot({ path: 'test-results/analisis-banding.png' }); // local only (test-results is ignored)
  // opening the older check shows the latest, compared with the older one
  await page.goto(`/analisis-kulit/${older.id}`);
  await expect(page).toHaveURL(new RegExp(`/analisis-kulit/${latest.id}\\?banding=${older.id}$`));
  await page.getByLabel('Bandingkan dengan').selectOption('');
  await expect(page.getByRole('article').first().locator('img')).toHaveCount(1);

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

  // an admin deletes the older check: its rows and photos are gone, the customer and the newer check stay
  const ctx = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const ap = await ctx.newPage();
  await ap.goto('/masuk');
  await ap.getByLabel('Username').fill(adminName);
  await ap.getByLabel('Password').fill(PW);
  await ap.getByRole('button', { name: 'Masuk' }).click();
  await expect(ap.getByRole('heading', { name: /Halo, Admin E2E/ })).toBeVisible({ timeout: 15_000 });
  await ap.goto(`/analisis-kulit/${older.id}`);
  await expect(ap).toHaveURL(new RegExp(`banding=${older.id}$`));
  ap.once('dialog', (d) => d.accept());
  await ap.getByRole('button', { name: /^Hapus / }).first().click(); // [before, latest]: the older one
  await expect(ap.getByText('Pemeriksaan dan fotonya dihapus.')).toBeVisible({ timeout: 30_000 });
  await expect(ap).toHaveURL(new RegExp(`/analisis-kulit/${latest.id}\\?banding=$`));
  expect((await svc.from('skin_analyses').select('id').eq('id', older.id)).data).toEqual([]);
  expect((await svc.storage.from('skin-photos').list(older.id)).data).toEqual([]);
  expect((await svc.from('skin_analyses').select('id').eq('id', latest.id)).data).toHaveLength(1);
  expect((await svc.from('customers').select('id').eq('id', latest.customer_id)).data).toHaveLength(1);
  await ctx.close();
});
