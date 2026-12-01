// Sprint 5 in the browser: the customer fills the QR form (no login), a BA sees it, ticks it off, and the WhatsApp
// consent shows on the customer profile; the QR is shown for the till.
import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const run = Date.now().toString(36).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]);
const tail = String(Date.now() % 10_000_000).padStart(7, '0');
const CONTACT = 9_770_000 + (Date.now() % 100_000);
const PHONE = `62815${tail}`, PW = 'rahasia-e2e-123', username = `e2e_qr_${run}`;
let userId = '', custId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'ba', full_name: 'BA Formulir' });
  custId = (await svc.from('customers').insert({ display_name: `Pelanggan QR ${run}`, phone_normalized: PHONE, phone_status: 'valid', has_jubelio: true }).select('id').single()).data!.id;
  // a store customer (Jubelio contact in the store's category), so the store-only search finds them
  await svc.from('jubelio_contacts').insert({ jubelio_contact_id: CONTACT, customer_id: custId, name: 'Pelanggan QR', phone_status: 'valid', phone_normalized: PHONE, category: 'Primaderma Center' });
});
test.afterAll(async () => {
  await svc.from('customer_submissions').delete().eq('phone_normalized', PHONE);
  await svc.from('jubelio_contacts').delete().eq('jubelio_contact_id', CONTACT);
  if (custId) await svc.from('customers').delete().eq('id', custId);
  if (userId) await svc.auth.admin.deleteUser(userId);
});

test('QR form: customer fills it in, BA ticks it off, consent shows on the profile', async ({ browser, page }) => {
  const { data: setting } = await svc.from('app_settings').select('value').eq('key', 'qr_form_token').single();
  const customer = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const form = await customer.newPage();
  await form.goto(`/isi-data?t=${setting!.value}`);
  await form.getByLabel('Nama lengkap *').fill(`Pelanggan QR ${run}`);
  await form.getByLabel('Nomor WhatsApp *').fill(`0815${tail}`);
  await form.getByLabel('Tanggal lahir').fill('1996-03-21');
  await form.getByText('Perempuan', { exact: true }).click();
  await form.getByLabel(/Saya bersedia dihubungi/).check();
  await form.getByRole('button', { name: 'Kirim' }).click();
  await expect(form.getByRole('heading', { name: 'Terima kasih!' })).toBeVisible();
  await customer.close();

  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: /Halo, BA Formulir/ })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('navigation', { name: 'Menu utama' }).first().getByRole('link', { name: /Pelanggan/ }).click();
  await page.getByRole('navigation', { name: 'Pelanggan' }).getByRole('link', { name: /Isian QR/ }).click();
  await page.getByRole('button', { name: 'Tampilkan QR' }).click();
  await expect(page.getByRole('img', { name: 'QR formulir data pelanggan' })).toBeVisible();
  const row = page.locator('tbody tr', { hasText: `Pelanggan QR ${run}` });
  await expect(row).toContainText('Setuju');
  await row.getByRole('button', { name: 'Sudah di Jubelio' }).click();
  await expect(row).toHaveCount(0);

  await page.goto(`/pelanggan/${custId}`);
  await expect(page.getByLabel(/Setuju dihubungi lewat WhatsApp/)).toBeChecked();
  await expect(page.getByText('Data belum lengkap')).toHaveCount(0); // not a member (no store purchase): no member badge
});

test('manual follow-up from the Follow Up page: pick a customer, prepare the message, save', async ({ page }) => {
  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: /Halo, BA Formulir/ })).toBeVisible({ timeout: 20_000 });
  await page.goto('/followup');
  await page.getByRole('button', { name: 'Tambah follow up' }).click();
  const sheet = page.getByRole('dialog', { name: 'Tambah follow up' });
  await sheet.getByLabel('Cari pelanggan').fill(`Pelanggan QR ${run}`);
  await sheet.getByRole('button', { name: new RegExp(`Pelanggan QR ${run}`) }).click();
  await page.getByPlaceholder('Ketik nama produk…').fill('Serum Manual E2E');
  await expect(page.getByLabel(/Pesan WhatsApp/)).not.toHaveValue('');
  await page.getByRole('button', { name: 'Simpan follow up' }).click();
  await expect(page.getByText('Follow up dibuat')).toBeVisible();
  const { data } = await svc.from('followups').select('kind, created_by, product_text').eq('customer_id', custId);
  expect(data).toEqual([{ kind: 'manual', created_by: userId, product_text: 'Serum Manual E2E' }]);
  await svc.from('followups').delete().eq('customer_id', custId);
});
