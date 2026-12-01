// Notifications in the browser: the bell shows unread items for the BA, opening it marks them read, clicking goes there.
import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../src/domain/username';

const URL_ = process.env.E2E_SUPABASE_URL, SERVICE = process.env.E2E_SERVICE_KEY;
test.skip(!URL_, 'run through npm run test:e2e (local Supabase)');
const svc = createClient(URL_ ?? 'http://x', SERVICE ?? 'x', { auth: { persistSession: false } });
const run = Date.now().toString(36).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]);
const username = `e2e_nt_${run}`, PW = 'rahasia-e2e-123';
const yesterday = new Date(Date.now() + 7 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
let userId = '', custId = '';

test.beforeAll(async () => {
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: PW, email_confirm: true });
  if (error) throw error;
  userId = data.user.id;
  await svc.from('profiles').insert({ id: userId, username, role: 'ba', full_name: 'BA Lonceng' });
  custId = (await svc.from('customers').insert({ display_name: `Pelanggan Lonceng ${run}`, phone_status: 'missing', has_jubelio: true }).select('id').single()).data!.id;
  await svc.from('followups').insert({ customer_id: custId, planned_date: yesterday, status: 'planned', kind: 'manual', created_by: userId });
});
test.afterAll(async () => {
  await svc.from('followups').delete().eq('customer_id', custId);
  if (custId) await svc.from('customers').delete().eq('id', custId);
  if (userId) await svc.auth.admin.deleteUser(userId);
});

test('bell: unread badge, panel, mark read, go to the customer', async ({ page }) => {
  await page.goto('/masuk');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByRole('heading', { name: /Halo, BA Lonceng/ })).toBeVisible({ timeout: 20_000 });

  const bell = page.getByRole('button', { name: /^Pemberitahuan/ });
  await expect(bell).toHaveAccessibleName(/belum dibaca/);
  await bell.click();
  const panel = page.getByRole('region', { name: 'Pemberitahuan' });
  const item = panel.getByRole('button', { name: new RegExp(`Follow up terlambat: Pelanggan Lonceng ${run}`) });
  await expect(item).toBeVisible();
  await expect(bell).toHaveAccessibleName('Pemberitahuan'); // opened = read
  await item.click();
  await expect(page).toHaveURL(new RegExp(`/pelanggan/${custId}$`));
  await expect(panel).toHaveCount(0);
});
