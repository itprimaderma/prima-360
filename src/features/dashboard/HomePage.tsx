// §6.7 dashboard, Sprint 1 + 4: the store (Primaderma Center, Jubelio POS only) — this month, members, coming back,
// BAs and work for today, then customer segments and follow-up results (skin only when there is data). Dense grid: 3 columns on desktop, 2 on tablets. Aggregation runs in
// the database (store_stats, dashboard_stats).
import { can } from '../../domain/permissions';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  ArrowRight, BadgeCheck, CalendarClock, ClipboardCheck, GitMerge, Receipt, Repeat, ShoppingBag, Store, TrendingUp, Wallet,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDateTime, formatNumber, formatRupiah } from '../../lib/format';
import { METRIC_LABEL, SKIN_TYPE_LABEL } from '../../domain/skin-labels';
import type { Channel } from '../../domain/jubelio-map';
import type { Metric, SkinType } from '../../pdf/types';
import { Avatar, Badge, Notice, StatTile } from '../../components/ui';
import { RFM, type RfmSegment } from '../../domain/recommend';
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
interface BaRow { salesman_id: number; name: string; orders: number; revenue: number; customers: number }
interface StoreStats {
  customers: number; members: number; new_members_month: number; new_members_prev: number; repeat_members: number;
  returning: { cohort: number; returned: number };
  complete_members: number;
  month: Period; prev: Period; without_phone: number; without_birth_date: number;
  salesmen_month: BaRow[];
  salesmen_prev: BaRow[];
}

const BAR = '#293681'; // single-series bars: brand navy
const monthLabel = (m: string) => new Intl.DateTimeFormat('id-ID', { month: 'short', year: '2-digit' }).format(new Date(`${m}-01T00:00:00`));
const monthName = (offset: number) => new Intl.DateTimeFormat('id-ID', { month: 'long', timeZone: 'Asia/Jakarta' })
  .format(new Date(new Date().getFullYear(), new Date().getMonth() + offset, 15));
const compactRp = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} M` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} jt` : n >= 1e3 ? `${Math.round(n / 1e3)} rb` : String(n));

function Section({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{title}{hint && <span className="ml-1.5 text-xs font-normal text-slate-500">{hint}</span>}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function HomePage() {
  const { profile } = useAuth();
  const runs = useSyncRuns(10);
  const [measure, setMeasure] = useState<'revenue' | 'orders'>('revenue');
  const q = useQuery({
    queryKey: ['dashboard'],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('dashboard_stats', { p_months: 6 });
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
  const warning = syncWarning(runs.data);
  const lastOk = runs.data?.find((r) => r.status === 'succeeded');
  const s = q.data, t = store.data;
  const isStaff = can(profile?.role, 'quality.view');

  // Sprint 4: dashboard_stats returns the focus channel (POS) only: one series
  const months = [...new Set(s?.sales.map((x) => x.month) ?? [])].sort();
  const salesRows = months.map((m) => ({ month: m, value: s?.sales.find((x) => x.month === m && x.channel === 'pos')?.[measure] ?? 0 }));
  const skinRows = Object.entries(s?.skin_types ?? {}).filter(([k]) => k !== 'unknown')
    .map(([k, n]) => ({ label: SKIN_TYPE_LABEL[k as SkinType], value: n })).sort((a, b) => b.value - a.value);
  const problemRows = (s?.problems ?? []).filter((p) => p.bad > 0).slice(0, 6).map((p) => ({ label: METRIC_LABEL[p.metric], value: p.bad, note: `${p.normal} Normal` }));
  const repeatPct = t && t.members ? Math.round((100 * t.repeat_members) / t.members) : null;
  const returningPct = t && t.returning.cohort ? Math.round((100 * t.returning.returned) / t.returning.cohort) : null;
  const avgTicket = t && t.month.orders ? t.month.revenue / t.month.orders : null;
  // early in a month there are no store transactions yet: show last month's BA ranking instead of an empty card
  const baPrev = !!t && t.salesmen_month.length === 0 && t.salesmen_prev.length > 0;
  const baRows = t ? (baPrev ? t.salesmen_prev : t.salesmen_month) : [];

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Halo, {profile?.full_name || profile?.username}</h1>
        <p className="text-xs text-slate-500">
          {new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }).format(new Date())}
          {' · '}Data Jubelio: {lastOk ? formatDateTime(lastOk.finished_at ?? lastOk.started_at) : 'belum pernah sync'}
        </p>
      </header>

      {warning && !runs.isLoading && (
        <Notice tone="danger">{warning} <Link to="/sinkronisasi" className="font-medium underline">Lihat Sinkronisasi</Link></Notice>
      )}
      {(q.error || store.error) && <Notice tone="danger">Gagal memuat dashboard: {((q.error ?? store.error) as Error).message}</Notice>}

      {/* the store this month */}
      <section aria-label={`Primaderma Center ${monthName(0)}`} className="space-y-2">
        <h2 className="eyebrow flex items-center gap-1.5"><Store className="size-3.5" aria-hidden />Primaderma Center · {monthName(0)}</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <StatTile icon={Receipt} label="Transaksi toko" value={t && formatNumber(t.month.orders)}
            hint={t && `${formatNumber(t.month.customers)} pelanggan · ${monthName(-1)}: ${formatNumber(t.prev.orders)}`} />
          <StatTile icon={Wallet} tone="emerald" label="Omzet toko" value={t && compactRp(t.month.revenue)}
            hint={t && `${avgTicket ? `${compactRp(avgTicket)}/transaksi · ` : ''}${monthName(-1)}: ${compactRp(t.prev.revenue)}`} />
          <StatTile icon={BadgeCheck} tone="brand" label="Member" value={t && formatNumber(t.members)}
            hint={t && `+${formatNumber(t.new_members_month)} bulan ini · ${monthName(-1)}: +${formatNumber(t.new_members_prev)}`} />
          <StatTile icon={TrendingUp} tone="amber" label="Belanja ulang" value={repeatPct === null ? (t ? '—' : undefined) : `${repeatPct}%`}
            hint={t && `${formatNumber(t.repeat_members)} dari ${formatNumber(t.members)} member belanja ≥ 2×`} />
          <StatTile icon={Repeat} tone="navy" className="col-span-2 md:col-span-1" label="Pelanggan baru kembali" value={returningPct === null ? (t ? '—' : undefined) : `${returningPct}%`}
            hint={t && `${formatNumber(t.returning.returned)} dari ${formatNumber(t.returning.cohort)} belanja lagi ≤ 60 hari (12 bln)`} />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <WorkCard to="/tugas" icon={CalendarClock} label="Tugas hari ini" value={s ? s.followups.today + s.followups.overdue : undefined}
            extra={s?.followups.overdue ? <Badge tone="danger">{formatNumber(s.followups.overdue)} terlambat</Badge> : null} />
          <WorkCard to="/review" icon={GitMerge} label="Review LineVu" value={s?.review_queue} />
          {isStaff
            ? <WorkCard to="/pelanggan?member=ya&data=belum" icon={ClipboardCheck} label="Member data lengkap" value={t?.complete_members}
                extra={t ? <span className="text-xs text-slate-500">/ {formatNumber(t.members)}</span> : null} />
            : <WorkCard to="/pelanggan" icon={Store} label="Pelanggan toko" value={t?.customers} />}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        <div className="md:col-span-2">
          <Section title={measure === 'revenue' ? 'Omzet toko per bulan' : 'Transaksi toko per bulan'} hint="Jubelio POS, selesai"
            action={(
              <div role="group" aria-label="Ukuran" className="flex rounded-lg border border-slate-200 p-0.5">
                {(['revenue', 'orders'] as const).map((m) => (
                  <button key={m} onClick={() => setMeasure(m)} aria-pressed={measure === m}
                    className={`min-h-7 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors pointer-coarse:min-h-9 ${measure === m ? 'bg-navy-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                    {m === 'revenue' ? 'Omzet' : 'Transaksi'}
                  </button>
                ))}
              </div>
            )}>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={salesRows} margin={{ left: 0, right: 4, top: 16 }}>
                <CartesianGrid vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="month" tickFormatter={monthLabel} fontSize={12} stroke="#94a3b8" tickLine={false} />
                <YAxis fontSize={12} stroke="#94a3b8" tickLine={false} axisLine={false} width={48} tickFormatter={(v) => (measure === 'revenue' ? compactRp(v) : formatNumber(v))} />
                <Tooltip formatter={(v) => [measure === 'revenue' ? formatRupiah(Number(v)) : formatNumber(Number(v)), measure === 'revenue' ? 'Omzet' : 'Transaksi']}
                  labelFormatter={(m) => monthLabel(String(m))} cursor={{ fill: '#f1f5f9' }} />
                <Bar dataKey="value" fill={BAR} radius={[4, 4, 0, 0]} maxBarSize={56} isAnimationActive={false}
                  label={{ position: 'top', fontSize: 11, fill: '#475569', formatter: (v: unknown) => (measure === 'revenue' ? compactRp(Number(v)) : formatNumber(Number(v))) }} />
              </BarChart>
            </ResponsiveContainer>
            <details className="text-sm">
              <summary className="cursor-pointer text-xs text-slate-600">Lihat sebagai tabel</summary>
              <table className="mt-2 w-full">
                <thead className="text-left text-slate-500"><tr><th className="pr-3 font-medium">Bulan</th><th className="pr-3 text-right font-medium">Transaksi</th><th className="text-right font-medium">Omzet</th></tr></thead>
                <tbody>{months.map((m) => {
                  const r = s?.sales.find((x) => x.month === m && x.channel === 'pos');
                  return <tr key={m} className="border-t border-slate-100 tabular-nums"><td className="py-1 pr-3">{monthLabel(m)}</td>
                    <td className="pr-3 text-right">{formatNumber(r?.orders ?? 0)}</td><td className="text-right">{formatRupiah(r?.revenue ?? 0)}</td></tr>;
                })}</tbody>
              </table>
            </details>
          </Section>
        </div>
        <Section title={can(profile?.role, 'team.all') ? 'Kinerja BA' : 'Kinerja saya'} hint={baPrev ? `${monthName(-1)} (bulan ini belum ada transaksi)` : monthName(0)}>
          {!t ? <p className="text-sm text-slate-500">Memuat…</p> : baRows.length === 0 ? <p className="text-sm text-slate-600">Belum ada transaksi.</p> : (
            <ul className="space-y-2.5">
              {baRows.map((b) => {
                const max = Math.max(...baRows.map((x) => x.revenue), 1);
                return (
                  <li key={b.salesman_id} className="flex items-center gap-2.5">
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

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Section title="Segmen pelanggan toko" hint="kapan & seberapa sering belanja">
          {!rfm.data ? <p className="text-sm text-slate-500">Memuat…</p> : (
            <ul className="space-y-1 text-sm">
              {(Object.keys(RFM) as RfmSegment[]).map((k) => {
                const n = rfm.data.segments[k] ?? 0;
                const max = Math.max(1, ...Object.values(rfm.data.segments).map(Number));
                return (
                  <li key={k}>
                    <Link to={`/pelanggan?segmen_rfm=${k}`} className="grid grid-cols-[7.5rem_1fr] items-center gap-2 rounded-md px-1 py-0.5 hover:bg-slate-50" title={RFM[k].hint}>
                      <span><Badge tone={RFM[k].tone}>{RFM[k].label}</Badge></span>
                      <span className="flex items-center gap-2">
                        <span className="h-2 rounded-r-full" style={{ width: `${Math.max(2, (85 * n) / max)}%`, background: BAR }} />
                        <span className="tabular-nums text-slate-800">{formatNumber(n)}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
        <Section title="Follow up → pembelian" hint="30 hari">
          {!rfm.data ? <p className="text-sm text-slate-500">Memuat…</p> : (
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-slate-50 p-2"><dt className="text-xs text-slate-500">Terkirim</dt><dd className="text-xl font-semibold tabular-nums">{formatNumber(rfm.data.conversion.sent)}</dd></div>
              <div className="rounded-lg bg-emerald-50 p-2"><dt className="text-xs text-emerald-800">Membeli ≤ 14 hr</dt><dd className="text-xl font-semibold text-emerald-900 tabular-nums">
                {formatNumber(rfm.data.conversion.converted)}{rfm.data.conversion.sent > 0 && <span className="ml-1 text-xs font-normal">({Math.round((100 * rfm.data.conversion.converted) / rfm.data.conversion.sent)}%)</span>}</dd></div>
              <div className="rounded-lg bg-slate-50 p-2"><dt className="text-xs text-slate-500">Omzet terkait</dt><dd className="text-xl font-semibold tabular-nums">{compactRp(rfm.data.conversion.revenue)}</dd></div>
            </dl>
          )}
          <p className="text-xs text-slate-500">Pembelian pertama dalam 14 hari setelah follow up ditandai terkirim.</p>
        </Section>
        {skinRows.length > 0 && <Section title="Tipe kulit" hint="hasil LineVu terakhir"><HBar rows={skinRows} unit="pelanggan" /></Section>}
        {problemRows.length > 0 && <Section title="Masalah kulit terbanyak" hint="grade Bad"><HBar rows={problemRows} unit="pelanggan" /></Section>}
      </div>
    </div>
  );
}

function WorkCard({ to, icon: I, label, value, extra }: { to: string; icon: typeof ShoppingBag; label: string; value: number | undefined; extra?: ReactNode }) {
  return (
    <Link to={to} className="group flex min-h-11 items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2 transition-colors hover:border-navy-200">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-600"><I className="size-4" aria-hidden /></span>
      <span className="min-w-0 flex-1 truncate text-sm text-slate-600">{label}</span>
      <span className="flex items-center gap-1.5"><span className="text-base font-semibold tabular-nums">{value === undefined ? '…' : formatNumber(value)}</span>{extra}</span>
      <ArrowRight className="size-4 text-slate-300 transition-colors group-hover:text-navy-600" aria-hidden />
    </Link>
  );
}


/** Horizontal magnitude bars, one hue, every bar labelled (few rows). */
function HBar({ rows, unit }: { rows: { label: string; value: number; note?: string }[]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-1.5 text-sm">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[8rem_1fr] items-center gap-2" title={`${r.label}: ${r.value} ${unit}${r.note ? ` (${r.note})` : ''}`}>
          <span className="truncate text-slate-700">{r.label}</span>
          <span className="flex items-center gap-2">
            <span className="h-2 rounded-r-full" style={{ width: `${Math.max(2, (85 * r.value) / max)}%`, background: BAR }} />
            <span className="whitespace-nowrap text-slate-800 tabular-nums">{formatNumber(r.value)}{r.note && <span className="ml-1 text-xs text-slate-500">· {r.note}</span>}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

