// §6.7 dashboard (FR-D1…D6) + sync warning (FR-S6). One RPC (dashboard_stats) does the aggregation in the database.
import { useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../../lib/supabase';
import { formatDate, formatDateTime, formatNumber, formatRupiah } from '../../lib/format';
import { CHANNEL_LABEL } from '../../lib/labels';
import { METRIC_LABEL, SKIN_TYPE_LABEL } from '../../lib/skin-labels';
import type { Channel } from '../../lib/jubelio-map';
import type { Metric, SkinType } from '../../pdf/types';
import { useAuth } from '../auth/AuthProvider';
import { syncWarning, useSyncRuns } from '../sync/useSyncRuns';

interface Stats {
  customers: { total: number; linked: number; with_linevu: number; new_this_month: number };
  sales: { month: string; channel: Channel; orders: number; revenue: number }[];
  repeat: { buyers: number; repeat_buyers: number };
  skin_types: Partial<Record<SkinType | 'unknown', number>>;
  problems: { metric: Metric; bad: number; normal: number }[];
  opportunities: { days: number; count: number; items: { customer_id: string; name: string; phone: string | null; measured_at: string; do_not_contact: boolean }[] };
  followups: { today: number; overdue: number; items: { id: string; customer_id: string; name: string; planned_date: string; product: string | null }[] };
  review_queue: number;
}

// Categorical slots (dataviz reference palette, validated light mode); colour follows the channel, never its rank.
const CHANNEL_COLOR: Record<Channel, string> = { shopee: '#257de0', tiktok: '#f47230', tokopedia: '#00b894', pos: '#f2a600', other: '#ee7fac' };
const CHANNELS = Object.keys(CHANNEL_COLOR) as Channel[];
const SINGLE = '#257de0';
const monthLabel = (m: string) => new Intl.DateTimeFormat('id-ID', { month: 'short', year: '2-digit' }).format(new Date(`${m}-01T00:00:00`));
const compactRp = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} M` : n >= 1e6 ? `${Math.round(n / 1e6)} jt` : n >= 1e3 ? `${Math.round(n / 1e3)} rb` : String(n));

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
      return data as Stats;
    },
  });
  const warning = syncWarning(runs.data);
  const lastOk = runs.data?.find((r) => r.status === 'succeeded');
  const s = q.data;

  // month × channel → one row per month for the stacked bars
  const months = [...new Set(s?.sales.map((x) => x.month) ?? [])].sort();
  const salesRows = months.map((m) => Object.fromEntries([
    ['month', m],
    ...CHANNELS.map((c) => [c, s?.sales.find((x) => x.month === m && x.channel === c)?.[measure] ?? 0]),
  ]));
  const presentChannels = CHANNELS.filter((c) => s?.sales.some((x) => x.channel === c));
  const repeatPct = s && s.repeat.buyers ? Math.round((100 * s.repeat.repeat_buyers) / s.repeat.buyers) : null;
  const skinRows = Object.entries(s?.skin_types ?? {}).filter(([k]) => k !== 'unknown')
    .map(([k, n]) => ({ label: SKIN_TYPE_LABEL[k as SkinType], n })).sort((a, b) => b.n - a.n);
  const problemRows = (s?.problems ?? []).filter((p) => p.bad > 0).slice(0, 6).map((p) => ({ label: METRIC_LABEL[p.metric], bad: p.bad, normal: p.normal }));

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Selamat datang, {profile?.full_name || profile?.username}</h1>
        <p className="text-sm text-stone-600">Sync Jubelio terakhir berhasil: {lastOk ? formatDateTime(lastOk.finished_at ?? lastOk.started_at) : 'belum ada'}</p>
      </div>
      {warning && !runs.isLoading && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{warning} <Link to="/sinkronisasi" className="font-medium underline">Lihat Sinkronisasi</Link></p>
      )}
      {q.error && <p className="text-red-700">Gagal memuat dashboard: {(q.error as Error).message}</p>}

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Ringkasan pelanggan">
        <Tile label="Pelanggan" value={s && formatNumber(s.customers.total)} />
        <Tile label="Tergabung Jubelio + LineVu" value={s && formatNumber(s.customers.linked)}
          hint={s && s.customers.with_linevu ? `${Math.round((100 * s.customers.linked) / s.customers.with_linevu)}% dari ${formatNumber(s.customers.with_linevu)} pelanggan LineVu` : undefined} />
        <Tile label="Pelanggan baru bulan ini" value={s && formatNumber(s.customers.new_this_month)} hint="order selesai atau cek kulit pertama" />
        <Tile label="Pembelian ulang" value={repeatPct === null ? (s ? '—' : undefined) : `${repeatPct}%`}
          hint={s ? `${formatNumber(s.repeat.repeat_buyers)} dari ${formatNumber(s.repeat.buyers)} pembeli order ≥ 2×` : undefined} />
      </section>

      <section className="grid gap-4 lg:grid-cols-3" aria-label="Pekerjaan hari ini">
        <Link to="/followup" className="card hover:border-brand-500">
          <div className="text-sm text-stone-600">Follow up hari ini</div>
          <div className="text-2xl font-semibold">{s ? formatNumber(s.followups.today) : '…'}</div>
          {!!s?.followups.overdue && <div className="text-sm font-medium text-red-700">{formatNumber(s.followups.overdue)} terlambat</div>}
        </Link>
        <Link to="/review" className="card hover:border-brand-500">
          <div className="text-sm text-stone-600">Antrean review penggabungan</div>
          <div className="text-2xl font-semibold">{s ? formatNumber(s.review_queue) : '…'}</div>
        </Link>
        <Link to="/sinkronisasi" className="card hover:border-brand-500">
          <div className="text-sm text-stone-600">Status sync terakhir</div>
          <div className="text-lg font-semibold">{runs.data?.[0] ? { queued: 'Menunggu', running: 'Berjalan', succeeded: 'Berhasil', failed: 'Gagal' }[runs.data[0].status] : '—'}</div>
          {runs.data?.[0] && <div className="text-sm text-stone-500">{formatDateTime(runs.data[0].started_at)}</div>}
        </Link>
      </section>

      <section className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{measure === 'revenue' ? 'Omzet' : 'Jumlah order'} per bulan per channel <span className="text-sm font-normal text-stone-500">(order selesai, 6 bulan)</span></h2>
          <div role="group" aria-label="Ukuran" className="flex gap-1">
            {(['revenue', 'orders'] as const).map((m) => (
              <button key={m} onClick={() => setMeasure(m)} className={measure === m ? 'btn-primary min-h-9' : 'btn-ghost min-h-9'}>{m === 'revenue' ? 'Omzet' : 'Order'}</button>
            ))}
          </div>
        </div>
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={salesRows} margin={{ left: 0, right: 8, top: 8 }}>
            <CartesianGrid vertical={false} stroke="#e7e5e4" />
            <XAxis dataKey="month" tickFormatter={monthLabel} fontSize={12} stroke="#a8a29e" />
            <YAxis fontSize={12} stroke="#a8a29e" tickFormatter={(v) => (measure === 'revenue' ? compactRp(v) : formatNumber(v))} width={56} />
            <Tooltip formatter={(v, name) => [measure === 'revenue' ? formatRupiah(Number(v)) : formatNumber(Number(v)), CHANNEL_LABEL[name as Channel] ?? name]}
              labelFormatter={(m) => monthLabel(String(m))} cursor={{ fill: '#f5f5f4' }} />
            <Legend itemSorter={null} formatter={(c) => <span className="text-stone-700">{CHANNEL_LABEL[c as Channel]}</span>} />
            {presentChannels.map((c, i) => (
              <Bar key={c} dataKey={c} stackId="s" fill={CHANNEL_COLOR[c]} stroke="#fff" strokeWidth={2} isAnimationActive={false}
                radius={i === presentChannels.length - 1 ? [4, 4, 0, 0] : 0} />
            ))}
          </BarChart>
        </ResponsiveContainer>
        <details className="text-sm">
          <summary className="cursor-pointer text-stone-600">Lihat sebagai tabel</summary>
          <table className="mt-2 w-full">
            <thead className="text-left text-stone-600"><tr><th className="pr-3">Bulan</th>{presentChannels.map((c) => <th key={c} className="pr-3 text-right">{CHANNEL_LABEL[c]}</th>)}<th className="text-right">Total</th></tr></thead>
            <tbody>{salesRows.map((r) => {
              const total = presentChannels.reduce((t, c) => t + Number(r[c]), 0);
              const fmt = (n: number) => (measure === 'revenue' ? formatRupiah(n) : formatNumber(n));
              return <tr key={String(r.month)} className="border-t border-stone-100"><td className="pr-3">{monthLabel(String(r.month))}</td>
                {presentChannels.map((c) => <td key={c} className="pr-3 text-right">{fmt(Number(r[c]))}</td>)}<td className="text-right font-medium">{fmt(total)}</td></tr>;
            })}</tbody>
          </table>
        </details>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-2">
          <h2 className="font-semibold">Tipe kulit <span className="text-sm font-normal text-stone-500">(hasil terakhir tiap pelanggan)</span></h2>
          {skinRows.length === 0 ? <p className="text-sm text-stone-600">Belum ada analisis kulit.</p> : (
            <HBar rows={skinRows.map((r) => ({ label: r.label, value: r.n }))} unit="pelanggan" />
          )}
        </section>
        <section className="card space-y-2">
          <h2 className="font-semibold">Masalah kulit terbanyak <span className="text-sm font-normal text-stone-500">(grade Bad)</span></h2>
          {problemRows.length === 0 ? <p className="text-sm text-stone-600">Belum ada metrik dengan grade Bad.</p> : (
            <HBar rows={problemRows.map((r) => ({ label: r.label, value: r.bad, note: `${r.normal} Normal` }))} unit="pelanggan" />
          )}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Peluang penjualan <span className="text-sm font-normal text-stone-500">({s ? formatNumber(s.opportunities.count) : '…'})</span></h2>
            <label className="flex items-center gap-2 text-sm">Cek kulit ≥
              <input className="input w-20 min-h-9" type="number" min={1} max={365} value={days} onChange={(e) => setDays(Math.max(1, Math.min(365, Number(e.target.value) || 14)))} />
              hari, belum order</label>
          </div>
          {s?.opportunities.items.length === 0 && <p className="text-sm text-stone-600">Tidak ada.</p>}
          <ul className="divide-y divide-stone-100 text-sm">
            {s?.opportunities.items.map((o) => (
              <li key={o.customer_id} className="flex items-center justify-between gap-2 py-2">
                <Link to={`/pelanggan/${o.customer_id}?tab=followup`} className="font-medium text-brand-700 hover:underline">{o.name}</Link>
                <span className="text-stone-600">cek {formatDate(o.measured_at)}{o.do_not_contact && <span className="ml-1 text-red-700">· jangan dihubungi</span>}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="card space-y-3">
          <h2 className="font-semibold">Follow up hari ini & terlambat</h2>
          {s?.followups.items.length === 0 && <p className="text-sm text-stone-600">Tidak ada.</p>}
          <ul className="divide-y divide-stone-100 text-sm">
            {s?.followups.items.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2 py-2">
                <Link to={`/pelanggan/${f.customer_id}?tab=followup`} className="font-medium text-brand-700 hover:underline">{f.name}</Link>
                <span className="text-stone-600">{f.product ?? 'Follow up'} · <span className={f.planned_date < new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10) ? 'text-red-700' : ''}>{formatDate(f.planned_date)}</span></span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string | undefined; hint?: string }) {
  return (
    <div className="card">
      <div className="text-sm text-stone-600">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value ?? '…'}</div>
      {hint && <div className="text-xs text-stone-500">{hint}</div>}
    </div>
  );
}

/** Horizontal magnitude bars, one hue, direct value labels (few rows, so every bar is labelled). */
function HBar({ rows, unit }: { rows: { label: string; value: number; note?: string }[]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2 text-sm">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[8rem_1fr] items-center gap-3" title={`${r.label}: ${r.value} ${unit}${r.note ? ` (${r.note})` : ''}`}>
          <span className="truncate text-stone-700">{r.label}</span>
          <span className="flex items-center gap-2">
            <span className="h-3 rounded-r" style={{ width: `${Math.max(2, (100 * r.value) / max)}%`, background: SINGLE }} />
            <span className="whitespace-nowrap text-stone-800">{formatNumber(r.value)}{r.note && <span className="ml-1 text-xs text-stone-500">· {r.note}</span>}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
