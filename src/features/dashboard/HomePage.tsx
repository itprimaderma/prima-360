// §6.7 dashboard + Sprint 1: the store (Primaderma Center) first — members, POS this month, BAs, work for today —
// then channels and skin. Aggregation runs in the database (store_stats, dashboard_stats).
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  ArrowRight, BadgeCheck, CalendarClock, ClipboardCheck, GitMerge, Receipt, ShoppingBag, Sparkles, Store, TrendingUp, Wallet,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate, formatDateTime, formatNumber, formatRupiah } from '../../lib/format';
import { CHANNEL_LABEL } from '../../lib/labels';
import { METRIC_LABEL, SKIN_TYPE_LABEL } from '../../lib/skin-labels';
import type { Channel } from '../../lib/jubelio-map';
import type { Metric, SkinType } from '../../pdf/types';
import { Avatar, Badge, Notice, StatTile } from '../../components/ui';
import { RFM, type RfmSegment } from '../../lib/recommend';
import { useOpenCustomer } from '../customers/QuickView';
import { useAuth } from '../auth/AuthProvider';
import { syncWarning, useSyncRuns } from '../sync/useSyncRuns';

interface Stats {
  sales: { month: string; channel: Channel; orders: number; revenue: number }[];
  skin_types: Partial<Record<SkinType | 'unknown', number>>;
  problems: { metric: Metric; bad: number; normal: number }[];
  opportunities: { days: number; count: number; items: { customer_id: string; name: string; phone: string | null; measured_at: string; do_not_contact: boolean }[] };
  followups: { today: number; overdue: number; items: { id: string; customer_id: string; name: string; planned_date: string; product: string | null }[] };
  review_queue: number;
}
interface Period { orders: number; revenue: number; customers: number }
interface StoreStats {
  customers: number; members: number; new_members_month: number; new_members_prev: number; repeat_members: number;
  month: Period; prev: Period; without_phone: number; without_birth_date: number;
  salesmen_month: { salesman_id: number; name: string; orders: number; revenue: number; customers: number }[];
}

// Categorical slots (dataviz reference palette, validated light mode); colour follows the channel, never its rank.
const CHANNEL_COLOR: Record<Channel, string> = { shopee: '#257de0', tiktok: '#f47230', tokopedia: '#00b894', pos: '#f2a600', other: '#ee7fac' };
const CHANNELS = Object.keys(CHANNEL_COLOR) as Channel[];
const BAR = '#293681'; // single-series bars: brand navy
const monthLabel = (m: string) => new Intl.DateTimeFormat('id-ID', { month: 'short', year: '2-digit' }).format(new Date(`${m}-01T00:00:00`));
const monthName = (offset: number) => new Intl.DateTimeFormat('id-ID', { month: 'long', timeZone: 'Asia/Jakarta' })
  .format(new Date(new Date().getFullYear(), new Date().getMonth() + offset, 15));
const compactRp = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} M` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} jt` : n >= 1e3 ? `${Math.round(n / 1e3)} rb` : String(n));
const todayWib = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

function Section({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-ink">{title}{hint && <span className="ml-2 text-sm font-normal text-slate-500">{hint}</span>}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function HomePage() {
  const { profile } = useAuth();
  const runs = useSyncRuns(10);
  const [days, setDays] = useState(14);
  const [measure, setMeasure] = useState<'revenue' | 'orders'>('revenue');
  const q = useQuery({
    queryKey: ['dashboard', days],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('dashboard_stats', { p_months: 6, p_days: days });
      if (error) throw error;
      return data as unknown as Stats;
    },
  });
  const store = useQuery({
    queryKey: ['dashboard', 'store'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('store_stats');
      if (error) throw error;
      return data as unknown as StoreStats;
    },
  });
  const rfm = useQuery({
    queryKey: ['dashboard', 'rfm'],
    queryFn: async () => {
      const [a, b] = await Promise.all([supabase.rpc('rfm_summary'), supabase.rpc('followup_conversion', { p_days: 30 })]);
      if (a.error) throw a.error;
      if (b.error) throw b.error;
      return { segments: a.data as Partial<Record<RfmSegment, number>>, conversion: b.data as { sent: number; converted: number; revenue: number } };
    },
  });
  const openCustomer = useOpenCustomer();
  const warning = syncWarning(runs.data);
  const lastOk = runs.data?.find((r) => r.status === 'succeeded');
  const s = q.data, t = store.data;
  const isStaff = profile?.role === 'admin' || profile?.role === 'developer';

  const months = [...new Set(s?.sales.map((x) => x.month) ?? [])].sort();
  const salesRows = months.map((m) => Object.fromEntries([
    ['month', m],
    ...CHANNELS.map((c) => [c, s?.sales.find((x) => x.month === m && x.channel === c)?.[measure] ?? 0]),
  ]));
  const presentChannels = CHANNELS.filter((c) => s?.sales.some((x) => x.channel === c));
  const skinRows = Object.entries(s?.skin_types ?? {}).filter(([k]) => k !== 'unknown')
    .map(([k, n]) => ({ label: SKIN_TYPE_LABEL[k as SkinType], value: n })).sort((a, b) => b.value - a.value);
  const problemRows = (s?.problems ?? []).filter((p) => p.bad > 0).slice(0, 6).map((p) => ({ label: METRIC_LABEL[p.metric], value: p.bad, note: `${p.normal} Normal` }));
  const repeatPct = t && t.members ? Math.round((100 * t.repeat_members) / t.members) : null;
  const avgTicket = t && t.month.orders ? t.month.revenue / t.month.orders : null;
  const today = todayWib();

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-slate-500">{new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date())}</p>
          <h1 className="text-2xl font-semibold tracking-tight">Halo, {profile?.full_name || profile?.username}</h1>
        </div>
        <span className="text-sm text-slate-500">Data Jubelio: {lastOk ? formatDateTime(lastOk.finished_at ?? lastOk.started_at) : 'belum pernah sync'}</span>
      </header>

      {warning && !runs.isLoading && (
        <Notice tone="danger">{warning} <Link to="/sinkronisasi" className="font-medium underline">Lihat Sinkronisasi</Link></Notice>
      )}
      {(q.error || store.error) && <Notice tone="danger">Gagal memuat dashboard: {((q.error ?? store.error) as Error).message}</Notice>}

      {/* store first */}
      <section aria-label="Primaderma Center" className="space-y-3">
        <h2 className="eyebrow flex items-center gap-2"><Store className="size-4" aria-hidden />Primaderma Center · {monthName(0)}</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile icon={Receipt} label="Transaksi toko" value={t && formatNumber(t.month.orders)}
            hint={t && `${formatNumber(t.month.customers)} pelanggan · ${monthName(-1)}: ${formatNumber(t.prev.orders)}`} />
          <StatTile icon={Wallet} tone="emerald" label="Omzet toko" value={t && formatRupiah(t.month.revenue)}
            hint={t && `rata-rata ${avgTicket ? formatRupiah(avgTicket) : '—'}/transaksi · ${monthName(-1)}: ${compactRp(t.prev.revenue)}`} />
          <StatTile icon={BadgeCheck} tone="brand" label="Member" value={t && formatNumber(t.members)}
            hint={t && `+${formatNumber(t.new_members_month)} bulan ini · ${monthName(-1)}: +${formatNumber(t.new_members_prev)}`} />
          <StatTile icon={TrendingUp} tone="amber" label="Belanja ulang" value={repeatPct === null ? (t ? '—' : undefined) : `${repeatPct}%`}
            hint={t && `${formatNumber(t.repeat_members)} dari ${formatNumber(t.members)} member belanja ≥ 2×`} />
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-3">
        <WorkCard to="/tugas" icon={CalendarClock} label="Tugas hari ini" value={s ? s.followups.today + s.followups.overdue : undefined}
          extra={s?.followups.overdue ? <Badge tone="danger">{formatNumber(s.followups.overdue)} follow up terlambat</Badge> : <span className="text-xs text-slate-500">lihat semua tugas</span>} />
        <WorkCard to="/review" icon={GitMerge} label="Review LineVu" value={s?.review_queue} />
        {isStaff
          ? <WorkCard to="/kualitas-data" icon={ClipboardCheck} label="Tanpa tanggal lahir" value={t?.without_birth_date}
              extra={t ? <span className="text-xs text-slate-500">dari {formatNumber(t.customers)} pelanggan toko</span> : null} />
          : <WorkCard to="/pelanggan" icon={Store} label="Pelanggan toko" value={t?.customers} />}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <div className="xl:col-span-2">
          <Section title="Kinerja BA" hint={`transaksi toko ${monthName(0)}`}>
            {!t ? <p className="text-sm text-slate-500">Memuat…</p> : t.salesmen_month.length === 0 ? <p className="text-sm text-slate-600">Belum ada transaksi bulan ini.</p> : (
              <ul className="space-y-3">
                {t.salesmen_month.map((b) => {
                  const max = Math.max(...t.salesmen_month.map((x) => x.revenue), 1);
                  return (
                    <li key={b.salesman_id} className="flex items-center gap-3">
                      <Avatar name={b.name} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2 text-sm">
                          <Link to={`/pelanggan?ba=${b.salesman_id}`} className="truncate font-medium text-navy-600 hover:underline">{b.name}</Link>
                          <span className="tabular-nums text-slate-700">{formatRupiah(b.revenue)}</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-300" style={{ width: `${(100 * b.revenue) / max}%` }} /></div>
                        <div className="mt-0.5 text-xs text-slate-500">{formatNumber(b.orders)} transaksi · {formatNumber(b.customers)} pelanggan</div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        </div>
        <div className="xl:col-span-3">
          <Section title={measure === 'revenue' ? 'Omzet per bulan' : 'Order per bulan'} hint="semua channel, order selesai"
            action={(
              <div role="group" aria-label="Ukuran" className="flex rounded-lg border border-slate-200 p-0.5">
                {(['revenue', 'orders'] as const).map((m) => (
                  <button key={m} onClick={() => setMeasure(m)} aria-pressed={measure === m}
                    className={`min-h-9 cursor-pointer rounded-md px-3 text-sm font-medium transition-colors ${measure === m ? 'bg-navy-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                    {m === 'revenue' ? 'Omzet' : 'Order'}
                  </button>
                ))}
              </div>
            )}>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={salesRows} margin={{ left: 0, right: 8, top: 8 }}>
                <CartesianGrid vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="month" tickFormatter={monthLabel} fontSize={12} stroke="#94a3b8" tickLine={false} />
                <YAxis fontSize={12} stroke="#94a3b8" tickLine={false} axisLine={false} width={52} tickFormatter={(v) => (measure === 'revenue' ? compactRp(v) : formatNumber(v))} />
                <Tooltip formatter={(v, name) => [measure === 'revenue' ? formatRupiah(Number(v)) : formatNumber(Number(v)), CHANNEL_LABEL[name as Channel] ?? name]}
                  labelFormatter={(m) => monthLabel(String(m))} cursor={{ fill: '#f1f5f9' }} />
                <Legend itemSorter={null} iconType="circle" formatter={(c) => <span className="text-slate-700">{CHANNEL_LABEL[c as Channel]}</span>} />
                {presentChannels.map((c, i) => (
                  <Bar key={c} dataKey={c} stackId="s" fill={CHANNEL_COLOR[c]} stroke="#fff" strokeWidth={2} isAnimationActive={false}
                    radius={i === presentChannels.length - 1 ? [4, 4, 0, 0] : 0} />
                ))}
              </BarChart>
            </ResponsiveContainer>
            <details className="text-sm">
              <summary className="cursor-pointer text-slate-600">Lihat sebagai tabel</summary>
              <table className="mt-2 w-full">
                <thead className="text-left text-slate-500"><tr><th className="pr-3 font-medium">Bulan</th>{presentChannels.map((c) => <th key={c} className="pr-3 text-right font-medium">{CHANNEL_LABEL[c]}</th>)}<th className="text-right font-medium">Total</th></tr></thead>
                <tbody>{salesRows.map((r) => {
                  const total = presentChannels.reduce((sum, c) => sum + Number(r[c]), 0);
                  const fmt = (n: number) => (measure === 'revenue' ? formatRupiah(n) : formatNumber(n));
                  return <tr key={String(r.month)} className="border-t border-slate-100 tabular-nums"><td className="py-1 pr-3">{monthLabel(String(r.month))}</td>
                    {presentChannels.map((c) => <td key={c} className="pr-3 text-right">{fmt(Number(r[c]))}</td>)}<td className="text-right font-medium">{fmt(total)}</td></tr>;
                })}</tbody>
              </table>
            </details>
          </Section>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title="Segmen pelanggan toko" hint="berdasarkan kapan & seberapa sering belanja">
          {!rfm.data ? <p className="text-sm text-slate-500">Memuat…</p> : (
            <ul className="space-y-2.5 text-sm">
              {(Object.keys(RFM) as RfmSegment[]).map((k) => {
                const n = rfm.data.segments[k] ?? 0;
                const max = Math.max(1, ...Object.values(rfm.data.segments).map(Number));
                return (
                  <li key={k}>
                    <Link to={`/pelanggan?segmen_rfm=${k}`} className="grid grid-cols-[9rem_1fr] items-center gap-3 hover:underline" title={RFM[k].hint}>
                      <span className="flex items-center gap-2"><Badge tone={RFM[k].tone}>{RFM[k].label}</Badge></span>
                      <span className="flex items-center gap-2">
                        <span className="h-2.5 rounded-r-full" style={{ width: `${Math.max(2, (90 * n) / max)}%`, background: BAR }} />
                        <span className="tabular-nums text-slate-800">{formatNumber(n)}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
        <Section title="Follow up → pembelian" hint="30 hari terakhir">
          {!rfm.data ? <p className="text-sm text-slate-500">Memuat…</p> : (
            <dl className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-lg bg-slate-50 p-3"><dt className="text-xs text-slate-500">Terkirim</dt><dd className="text-2xl font-semibold tabular-nums">{formatNumber(rfm.data.conversion.sent)}</dd></div>
              <div className="rounded-lg bg-emerald-50 p-3"><dt className="text-xs text-emerald-800">Membeli ≤ 14 hari</dt><dd className="text-2xl font-semibold text-emerald-900 tabular-nums">
                {formatNumber(rfm.data.conversion.converted)}{rfm.data.conversion.sent > 0 && <span className="ml-1 text-sm font-normal">({Math.round((100 * rfm.data.conversion.converted) / rfm.data.conversion.sent)}%)</span>}</dd></div>
              <div className="rounded-lg bg-slate-50 p-3"><dt className="text-xs text-slate-500">Omzet terkait</dt><dd className="text-lg font-semibold tabular-nums">{compactRp(rfm.data.conversion.revenue)}</dd></div>
            </dl>
          )}
          <p className="text-xs text-slate-500">Dihitung dari pembelian pertama pelanggan dalam 14 hari setelah follow up ditandai terkirim.</p>
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title="Peluang penjualan" hint={s ? `${formatNumber(s.opportunities.count)} pelanggan` : undefined}
          action={(
            <label className="flex items-center gap-2 text-sm text-slate-600">Cek kulit ≥
              <input className="input min-h-9 w-20" type="number" min={1} max={365} value={days} onChange={(e) => setDays(Math.max(1, Math.min(365, Number(e.target.value) || 14)))} />
              hari, belum order</label>
          )}>
          <PersonList onOpen={openCustomer} empty="Tidak ada." items={(s?.opportunities.items ?? []).map((o) => ({
            key: o.customer_id, customerId: o.customer_id, name: o.name,
            right: <>cek {formatDate(o.measured_at)}{o.do_not_contact && <Badge tone="danger">jangan dihubungi</Badge>}</>,
          }))} />
        </Section>
        <Section title="Follow up hari ini & terlambat">
          <PersonList onOpen={openCustomer} empty="Tidak ada follow up yang jatuh tempo." items={(s?.followups.items ?? []).map((f) => ({
            key: f.id, customerId: f.customer_id, name: f.name,
            right: <>{f.product ?? 'Follow up'} · <span className={f.planned_date < today ? 'font-medium text-red-700' : ''}>{formatDate(f.planned_date)}</span></>,
          }))} />
        </Section>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title="Tipe kulit" hint="hasil terakhir tiap pelanggan">
          {skinRows.length === 0 ? <p className="text-sm text-slate-600">Belum ada analisis kulit.</p> : <HBar rows={skinRows} unit="pelanggan" />}
        </Section>
        <Section title="Masalah kulit terbanyak" hint="grade Bad">
          {problemRows.length === 0 ? <p className="text-sm text-slate-600">Belum ada metrik dengan grade Bad.</p> : <HBar rows={problemRows} unit="pelanggan" />}
        </Section>
      </div>
    </div>
  );
}

function WorkCard({ to, icon: I, label, value, extra }: { to: string; icon: typeof ShoppingBag; label: string; value: number | undefined; extra?: ReactNode }) {
  return (
    <Link to={to} className="card group flex items-center gap-4 transition-colors hover:border-navy-200">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><I className="size-5" aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <div className="text-sm text-slate-500">{label}</div>
        <div className="flex flex-wrap items-center gap-2"><span className="text-2xl font-semibold tabular-nums">{value === undefined ? '…' : formatNumber(value)}</span>{extra}</div>
      </div>
      <ArrowRight className="size-4 text-slate-300 transition-colors group-hover:text-navy-600" aria-hidden />
    </Link>
  );
}

function PersonList({ items, empty, onOpen }: { items: { key: string; customerId: string; name: string; right: ReactNode }[]; empty: string; onOpen: (id: string) => void }) {
  if (items.length === 0) return <p className="flex items-center gap-2 text-sm text-slate-500"><Sparkles className="size-4" aria-hidden />{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {items.map((i) => (
        <li key={i.key} className="flex items-center justify-between gap-3 py-2.5">
          <button onClick={() => onOpen(i.customerId)} className="flex min-w-0 cursor-pointer items-center gap-2.5 text-left font-medium text-navy-600 hover:underline"><Avatar name={i.name} size="sm" /><span className="truncate">{i.name}</span></button>
          <span className="flex shrink-0 items-center gap-1.5 text-slate-600">{i.right}</span>
        </li>
      ))}
    </ul>
  );
}

/** Horizontal magnitude bars, one hue, every bar labelled (few rows). */
function HBar({ rows, unit }: { rows: { label: string; value: number; note?: string }[]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2.5 text-sm">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[8.5rem_1fr] items-center gap-3" title={`${r.label}: ${r.value} ${unit}${r.note ? ` (${r.note})` : ''}`}>
          <span className="truncate text-slate-700">{r.label}</span>
          <span className="flex items-center gap-2">
            <span className="h-2.5 rounded-r-full" style={{ width: `${Math.max(2, (90 * r.value) / max)}%`, background: BAR }} />
            <span className="whitespace-nowrap text-slate-800 tabular-nums">{formatNumber(r.value)}{r.note && <span className="ml-1 text-xs text-slate-500">· {r.note}</span>}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

