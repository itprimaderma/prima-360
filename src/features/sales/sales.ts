// Sprint 4: sales export (Jubelio POS). Period presets in WIB and the summary sheet, as pure functions.

export type Preset = 'today' | 'yesterday' | 'this_week' | 'last_week' | 'this_month' | 'last_month' | 'this_year' | 'last_year' | 'custom';
export const PRESET_LABEL: Record<Preset, string> = {
  today: 'Hari ini', yesterday: 'Kemarin', this_week: 'Minggu ini', last_week: 'Minggu lalu',
  this_month: 'Bulan ini', last_month: 'Bulan lalu', this_year: 'Tahun ini', last_year: 'Tahun lalu', custom: 'Pilih tanggal',
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/** Today's date in WIB as YYYY-MM-DD. */
export const wibToday = (now = new Date()) => iso(new Date(now.getTime() + 7 * 3_600_000));

/** Inclusive [from, to] dates (YYYY-MM-DD) for a preset; weeks start on Monday. */
export function presetRange(p: Exclude<Preset, 'custom'>, today: string): { from: string; to: string } {
  const t = new Date(`${today}T00:00:00Z`);
  const y = t.getUTCFullYear(), m = t.getUTCMonth();
  const monday = addDays(t, -((t.getUTCDay() + 6) % 7));
  switch (p) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const d = iso(addDays(t, -1)); return { from: d, to: d }; }
    case 'this_week': return { from: iso(monday), to: today };
    case 'last_week': return { from: iso(addDays(monday, -7)), to: iso(addDays(monday, -1)) };
    case 'this_month': return { from: iso(new Date(Date.UTC(y, m, 1))), to: today };
    case 'last_month': return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
    case 'this_year': return { from: `${y}-01-01`, to: today };
    case 'last_year': return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  }
}

export interface SaleOrder {
  order_no: string; ordered_at: string; status: string; customer_id: string | null; customer: string | null; phone: string | null;
  salesman: string | null; cashier: string | null; payments: string[] | null; discount: number; total: number; points: number | null; items: number;
}
export interface SaleItem {
  order_no: string; ordered_at: string; status: string; customer: string | null; salesman: string | null; sku: string | null;
  product: string; qty: number; price: number; subtotal: number; free_gift: boolean; promotion: string | null;
}

export interface SalesSummary {
  orders: number; revenue: number; avg: number; customers: number; items: number; discount: number; cancelled: number;
  byDay: { day: string; orders: number; revenue: number }[];
  byBa: { name: string; orders: number; revenue: number; customers: number }[];
  byPayment: { name: string; orders: number }[];
  topProducts: { product: string; qty: number; revenue: number }[];
}

const done = (s: string) => s === 'COMPLETED';
const wibDay = (ts: string) => iso(new Date(new Date(ts).getTime() + 7 * 3_600_000));

/** Summary of completed transactions; cancelled ones are only counted. */
export function summarize(orders: SaleOrder[], items: SaleItem[]): SalesSummary {
  const ok = orders.filter((o) => done(o.status));
  const revenue = ok.reduce((s, o) => s + o.total, 0);
  const group = <K, V>(rows: K[], key: (r: K) => string, init: () => V, add: (v: V, r: K) => void) => {
    const m = new Map<string, V>();
    for (const r of rows) { const k = key(r); if (!m.has(k)) m.set(k, init()); add(m.get(k)!, r); }
    return m;
  };
  const days = group(ok, (o) => wibDay(o.ordered_at), () => ({ orders: 0, revenue: 0 }), (v, o) => { v.orders++; v.revenue += o.total; });
  const bas = group(ok, (o) => o.salesman ?? '(tanpa BA)', () => ({ orders: 0, revenue: 0, customers: new Set<string>() }),
    (v, o) => { v.orders++; v.revenue += o.total; if (o.customer_id) v.customers.add(o.customer_id); });
  const pays = new Map<string, number>();
  for (const o of ok) for (const p of o.payments?.length ? o.payments : ['(tidak tercatat)']) pays.set(p, (pays.get(p) ?? 0) + 1);
  const okItems = items.filter((i) => done(i.status) && !i.free_gift);
  const prods = group(okItems, (i) => i.product, () => ({ qty: 0, revenue: 0 }), (v, i) => { v.qty += i.qty; v.revenue += i.subtotal; });
  return {
    orders: ok.length, revenue, avg: ok.length ? Math.round(revenue / ok.length) : 0,
    customers: new Set(ok.map((o) => o.customer_id).filter(Boolean)).size,
    items: okItems.reduce((s, i) => s + i.qty, 0),
    discount: ok.reduce((s, o) => s + o.discount, 0),
    cancelled: orders.filter((o) => /CANCEL/.test(o.status)).length,
    byDay: [...days].map(([day, v]) => ({ day, ...v })).sort((a, b) => a.day.localeCompare(b.day)),
    byBa: [...bas].map(([name, v]) => ({ name, orders: v.orders, revenue: v.revenue, customers: v.customers.size })).sort((a, b) => b.revenue - a.revenue),
    byPayment: [...pays].map(([name, n]) => ({ name, orders: n })).sort((a, b) => b.orders - a.orders),
    topProducts: [...prods].map(([product, v]) => ({ product, ...v })).sort((a, b) => b.qty - a.qty || b.revenue - a.revenue),
  };
}
