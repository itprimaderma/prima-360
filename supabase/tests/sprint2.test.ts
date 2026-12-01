// Sprint 2 (database side): tasks for today (rule suggestions, new members, birthdays, at risk, skip), timeline,
// follow-up → purchase attribution, RFM segments, rules permissions. Fictional data scoped to a test BA ("mine").
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { usernameToEmail } from '../../src/domain/username.ts';

function localEnv(): Record<string, string> | null {
  try {
    const out = execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return Object.fromEntries(out.split(/\r?\n/).map((l) => l.match(/^(\w+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m![1], m![2]]));
  } catch { return null; }
}
const env = localEnv();
const URL_ = env?.API_URL, ANON = env?.ANON_KEY, SERVICE = env?.SERVICE_ROLE_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
vi.setConfig({ hookTimeout: 60_000, testTimeout: 60_000 });

const run = Date.now().toString(36);
const SALESMAN = 9_510_000 + (Date.now() % 100_000);
const ORDER = 9_610_000_000 + (Date.now() % 1_000_000) * 10;
const DAY = 86_400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString();
const wibDate = (offsetDays: number) => new Date(Date.now() + 7 * 3_600_000 + offsetDays * DAY).toISOString().slice(0, 10);
let svc: SupabaseClient, admin: SupabaseClient, ba: SupabaseClient;
const users: Record<string, string> = {};
const cust: Record<string, string> = {};
let ruleId = '';

async function makeUser(role: 'admin' | 'ba') {
  const username = `${role}_s2_${run}`;
  const { data, error } = await svc.auth.admin.createUser({ email: usernameToEmail(username), password: 'rahasia-uji-123', email_confirm: true });
  if (error) throw error;
  users[role] = data.user.id;
  await svc.from('profiles').insert({ id: data.user.id, username, role });
  const c = createClient(URL_!, ANON!, opts);
  await c.auth.signInWithPassword({ email: usernameToEmail(username), password: 'rahasia-uji-123' });
  return c;
}
const tasks = async () => (await ba.rpc('tasks_today', { p_mine: true })).data;

describe.skipIf(!URL_)('Sprint 2: tasks, timeline, attribution, RFM (local Supabase)', () => {
  beforeAll(async () => {
    svc = createClient(URL_!, SERVICE!, opts);
    admin = await makeUser('admin');
    ba = await makeUser('ba');
    await svc.from('jubelio_salesmen').insert({ salesman_id: SALESMAN, name: `BA S2 ${run}`, profile_id: users.ba });
    const mk = async (key: string, extra: Record<string, unknown> = {}) => {
      const { data } = await svc.from('customers').insert({ display_name: `${key} S2 ${run}`, phone_status: 'missing', has_jubelio: true, ...extra }).select('id').single();
      cust[key] = data!.id;
    };
    await mk('rule');        // bought 7 days ago → "Tanya kabar" suggestion (H+7)
    await mk('fresh');       // first store purchase 3 days ago → new member
    const bday = new Date(Date.now() + 7 * 3_600_000 + 2 * DAY);
    await mk('bday', { birth_date: `1990-${String(bday.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(bday.getUTCDate(), 28)).padStart(2, '0')}` });
    await mk('risk');        // last purchase 90 days ago → at risk
    await mk('loyal');       // 4 purchases in the last 60 days → loyal
    let n = 0;
    const order = (key: string, daysAgo: number) => ({
      jubelio_order_id: ORDER + n++, customer_id: cust[key], channel: 'pos', order_no: `S2-${run}-${n}`, ordered_at: ago(daysAgo),
      status: 'COMPLETED', grand_total: 100_000, salesman_id: SALESMAN, salesman_name: `BA S2 ${run}`,
    });
    // Sprint 4: the after-purchase rule is H+7
    const rows = [order('rule', 7), order('rule', 300), order('fresh', 3), order('bday', 200), order('risk', 90), order('risk', 400),
      order('loyal', 5), order('loyal', 20), order('loyal', 35), order('loyal', 50)];
    const { data: os, error } = await svc.from('orders').insert(rows).select('id, customer_id');
    if (error) throw error;
    await svc.from('order_items').insert(os!.map((o) => ({ order_id: o.id, product_name: 'Krim Uji', qty: 1, unit_price: 100_000 })));
    ruleId = (await svc.from('followup_rules').select('id').eq('name', 'Tanya kabar setelah belanja').single()).data!.id;
    await svc.from('followup_rules').update({ is_active: true }).eq('id', ruleId);
  });

  afterAll(async () => {
    if (!svc) return;
    await svc.from('orders').delete().gte('jubelio_order_id', ORDER).lt('jubelio_order_id', ORDER + 100);
    await svc.from('customers').delete().in('id', Object.values(cust));
    await svc.from('jubelio_salesmen').delete().eq('salesman_id', SALESMAN);
    for (const id of Object.values(users)) await svc.auth.admin.deleteUser(id);
  });

  it('tasks (mine): rule suggestion, new member, birthday, at risk — scoped to the BA\'s customers', async () => {
    const t = await tasks();
    expect(t.linked_salesman).toBe(true);
    expect(t.rules.map((r: any) => r.customer_id)).toEqual([cust.rule]);
    expect(t.rules[0]).toMatchObject({ rule_id: ruleId, product: 'Krim Uji' });
    expect(t.new_members.map((m: any) => m.customer_id)).toEqual([cust.fresh]);
    expect(t.birthdays.map((b: any) => b.customer_id)).toEqual([cust.bday]);
    expect(t.birthdays[0].days_until).toBeLessThanOrEqual(6);
    expect(t.at_risk.map((r: any) => r.customer_id)).toEqual([cust.risk]);
    const counts = (await ba.rpc('nav_counts', { p_mine: true })).data;
    expect(counts.tasks).toBe(t.due.length + t.birthdays.length + t.new_members.length + t.rules.length + t.opportunities.length + t.at_risk.length);
  });

  it('acting on a suggestion removes it: follow-up from the rule, "Lewati" for the birthday', async () => {
    const t = await tasks();
    const r = t.rules[0];
    const { error } = await ba.from('followups').insert({ customer_id: cust.rule, planned_date: wibDate(0), kind: 'rule', followup_rule_id: r.rule_id, source_order_id: r.order_id });
    expect(error).toBeNull();
    expect((await ba.from('task_dismissals').insert({ customer_id: cust.bday, kind: 'birthday', ref: t.birthdays[0].next_bday.slice(0, 4), dismissed_by: users.ba })).error).toBeNull();
    const after = await tasks();
    expect(after.rules).toEqual([]);
    expect(after.birthdays).toEqual([]);
    expect(after.due.map((d: any) => d.customer_id)).toContain(cust.rule); // the new follow-up is due today
  });

  it('timeline lists orders and follow-ups newest first', async () => {
    const { data } = await ba.rpc('customer_timeline', { p_id: cust.rule });
    expect(data.map((e: any) => e.type)).toEqual(['followup', 'order', 'order']);
    const times = data.map((e: any) => Date.parse(e.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('attribution: a purchase within 14 days after sending counts; conversion is reported', async () => {
    const { data: f } = await ba.from('followups').insert({ customer_id: cust.risk, planned_date: wibDate(0) }).select('id').single();
    await ba.from('followups').update({ status: 'sent' }).eq('id', f!.id);
    await svc.from('orders').insert({ jubelio_order_id: ORDER + 50, customer_id: cust.risk, channel: 'pos', order_no: `S2-${run}-x`,
      ordered_at: new Date(Date.now() + 60_000).toISOString(), status: 'COMPLETED', grand_total: 77_000 });
    const { data: a } = await ba.from('followup_attribution').select('followup_id, grand_total').eq('followup_id', f!.id);
    expect(a).toEqual([{ followup_id: f!.id, grand_total: 77_000 }]);
    const { data: conv } = await ba.rpc('followup_conversion', { p_days: 30 });
    expect(conv.converted).toBeGreaterThanOrEqual(1);
  });

  it('RFM segments through customer_search', async () => {
    const seg = async (key: string) => (await ba.rpc('customer_search', { p_q: `${key} S2 ${run}`, p_segment: 'all' })).data[0]?.rfm_segment;
    expect(await seg('loyal')).toBe('loyal');
    expect(await seg('fresh')).toBe('new');
    expect(await seg('bday')).toBe('almost_lost');
    expect((await ba.rpc('customer_search', { p_segment: 'all', p_salesman: SALESMAN, p_rfm: 'loyal' })).data.map((r: any) => r.id)).toEqual([cust.loyal]);
  });

  it('only admins manage rules; everyone reads them', async () => {
    // own product: a fresh database (CI) has no synced products
    const { data: p, error: pe } = await svc.from('products').insert({ jubelio_item_id: 9_800_000_000 + (Date.now() % 1_000_000), name: `Produk Uji ${run}` }).select('id').single();
    if (pe) throw pe;
    expect((await ba.from('product_rules').insert({ kind: 'moisture', max_value: 25, product_id: p!.id })).error).not.toBeNull();
    const { data, error } = await admin.from('product_rules').insert({ kind: 'moisture', max_value: 25, product_id: p!.id, note: `uji ${run}` }).select('id').single();
    expect(error).toBeNull();
    expect((await ba.from('product_rules').select('id').eq('id', data!.id)).data).toHaveLength(1);
    await admin.from('product_rules').delete().eq('id', data!.id);
    await svc.from('products').delete().eq('id', p!.id);
    expect((await ba.from('followup_rules').update({ days_after: 3 }).eq('id', ruleId).select('id')).data ?? []).toEqual([]);
  });
});
