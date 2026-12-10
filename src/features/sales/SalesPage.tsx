// Sprint 4: store sales (Jubelio POS) for a period, summarised on screen and downloadable as an Excel workbook.
// Supervisor and up see it; downloading is admin and up and every download is written to the audit log.
import { can } from '../../domain/permissions';
import { useAuth } from '../auth/AuthProvider';
import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BadgeCheck, CalendarRange, Download, FileSpreadsheet, Package, Percent, Receipt, Users, Wallet } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate, formatNumber, formatRupiah } from '../../lib/format';
import { orderStatusLabel } from '../../domain/labels';
import { downloadXlsx, type Sheet } from '../../lib/xlsx';
import { useToast } from '../../components/toast';
import { DataTable, EmptyState, Notice, PageHeader, Skeleton, StatTile, td, th } from '../../components/ui';
import { PRESET_LABEL, presetRange, summarize, wibToday, type Preset, type SaleItem, type SaleOrder, type SalesSummary } from './sales';

const PRESETS: Preset[] = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'this_year', 'last_year', 'custom'];

export function SalesPage() {
  const { profile } = useAuth();
  const toast = useToast();
  const today = wibToday();
  const [preset, setPreset] = useState<Preset>('this_month');
  const [custom, setCustom] = useState(() => presetRange('this_month', today));
  const range = preset === 'custom' ? custom : presetRange(preset, today);
  const valid = range.from <= range.to;
  const [busy, setBusy] = useState(false);

  const data = useQuery({
    queryKey: ['sales_export', range.from, range.to],
    enabled: valid,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('sales_export', { p_from: range.from, p_to: range.to });
      if (error) throw error;
      const d = data as unknown as { orders: SaleOrder[]; items: SaleItem[] };
      return { ...d, summary: summarize(d.orders, d.items) };
    },
  });
  const s = data.data?.summary;
  const label = range.from === range.to ? formatDate(range.from) : `${formatDate(range.from)} – ${formatDate(range.to)}`;

  const download = async () => {
    if (!data.data) return;
    setBusy(true);
    try {
      downloadXlsx(`penjualan-toko-${range.from}_${range.to}.xlsx`, workbook(data.data.orders, data.data.items, data.data.summary, label));
      await supabase.rpc('log_sales_export', { p_from: range.from, p_to: range.to, p_orders: data.data.orders.length });
      toast(`${formatNumber(data.data.orders.length)} transaksi diekspor ke Excel`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <PageHeader icon={FileSpreadsheet} title="Penjualan Toko" description={<>Transaksi Jubelio POS per periode · {label}</>}
        actions={can(profile?.role, 'export') && (
          <button className="btn-primary" disabled={busy || !data.data?.orders.length} onClick={download}>
            <Download className="size-4" aria-hidden />{busy ? 'Menyiapkan…' : 'Unduh Excel'}
          </button>
        )} />

      <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Periode">
        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {PRESETS.map((p) => (
            <button key={p} onClick={() => setPreset(p)} aria-pressed={preset === p}
              className={`min-h-8 cursor-pointer rounded-lg px-2.5 text-xs font-medium transition-colors pointer-coarse:min-h-10 ${preset === p ? 'bg-navy-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
              {p === 'custom' && <CalendarRange className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />}{PRESET_LABEL[p]}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex items-end gap-2">
            <label><span className="label">Dari</span><input type="date" className="input w-auto" value={custom.from} max={today} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} /></label>
            <label><span className="label">Sampai</span><input type="date" className="input w-auto" value={custom.to} max={today} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} /></label>
          </div>
        )}
      </div>

      {!valid && <Notice tone="warning">Tanggal "dari" harus sebelum atau sama dengan "sampai".</Notice>}
      {data.error && <Notice tone="danger">{(data.error as Error).message}</Notice>}

      <div className={`grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6 ${data.isFetching ? 'opacity-70' : ''}`}>
        <StatTile icon={Wallet} tone="emerald" label="Omzet" value={s && formatRupiah(s.revenue)} />
        <StatTile icon={Receipt} label="Transaksi selesai" value={s && formatNumber(s.orders)} hint={s?.cancelled ? `${formatNumber(s.cancelled)} batal` : undefined} />
        <StatTile icon={BadgeCheck} tone="navy" label="Rata-rata" value={s && formatRupiah(s.avg)} hint="per transaksi" />
        <StatTile icon={Users} tone="navy" label="Pelanggan" value={s && formatNumber(s.customers)} />
        <StatTile icon={Package} tone="amber" label="Item terjual" value={s && formatNumber(s.items)} hint="tanpa hadiah" />
        <StatTile icon={Percent} label="Diskon" value={s && formatRupiah(s.discount)} />
      </div>

      {data.isLoading ? <Skeleton className="h-64 w-full" /> : s && s.orders === 0 && !data.data?.orders.length ? (
        <EmptyState icon={Receipt} title="Belum ada transaksi" description={`Tidak ada transaksi toko pada ${label}.`}
          action={preset === 'this_month' ? <button className="btn-ghost btn-sm" onClick={() => setPreset('last_month')}>Lihat bulan lalu</button> : undefined} />
      ) : s && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Card title="Per BA">
            <MiniTable head={['BA', 'Trx', 'Omzet']} rows={s.byBa.map((b) => [b.name, formatNumber(b.orders), formatRupiah(b.revenue)])} />
          </Card>
          <Card title="Metode bayar">
            <MiniTable head={['Metode', 'Trx', '%']} rows={s.byPayment.map((p) => [p.name, formatNumber(p.orders), `${Math.round((100 * p.orders) / Math.max(1, s.orders))}%`])} />
          </Card>
          <Card title="Produk terlaris" hint={`${formatNumber(s.topProducts.length)} produk`} className="md:col-span-2">
            <MiniTable head={['Produk', 'Qty', 'Omzet']} rows={s.topProducts.slice(0, 10).map((p) => [p.product, formatNumber(p.qty), formatRupiah(p.revenue)])} />
          </Card>
          <Card title="Per hari" hint={`${formatNumber(s.byDay.length)} hari`} className="md:col-span-2 xl:col-span-4">
            <div className="max-h-72 overflow-auto" tabIndex={0} role="region" aria-label="Penjualan per hari">
              <MiniTable head={['Tanggal', 'Transaksi', 'Omzet']} rows={[...s.byDay].reverse().map((d) => [formatDate(d.day), formatNumber(d.orders), formatRupiah(d.revenue)])} />
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function Card({ title, hint, className = '', children }: { title: string; hint?: string; className?: string; children: ReactNode }) {
  return (
    <section className={`card flex flex-col gap-2 p-0 sm:p-0 ${className}`}>
      <h2 className="px-3.5 pt-3 text-sm font-semibold">{title}{hint && <span className="ml-1.5 text-xs font-normal text-slate-500">{hint}</span>}</h2>
      {children}
    </section>
  );
}

function MiniTable({ head, rows }: { head: string[]; rows: string[][] }) {
  if (!rows.length) return <p className="px-3.5 pb-3 text-sm text-slate-500">Tidak ada.</p>;
  return (
    <DataTable className="rounded-none rounded-b-xl border-0 border-t border-slate-100">
      <thead className="sticky top-0"><tr>{head.map((h, i) => <th key={h} className={`${th} ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, n) => (
        <tr key={n} className="hover:bg-slate-50/60">{r.map((c, i) => <td key={i} className={`${td} ${i ? 'text-right whitespace-nowrap tabular-nums' : ''}`}>{c}</td>)}</tr>
      ))}</tbody>
    </DataTable>
  );
}

/** Seven sheets: summary first, then the breakdowns, then every transaction and every item. */
function workbook(orders: SaleOrder[], items: SaleItem[], s: SalesSummary, label: string): Sheet<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const summary: [string, string | number][] = [
    ['Periode', label], ['Omzet (Rp)', s.revenue], ['Transaksi selesai', s.orders], ['Rata-rata per transaksi (Rp)', s.avg],
    ['Pelanggan', s.customers], ['Item terjual (tanpa hadiah)', s.items], ['Total diskon (Rp)', s.discount], ['Transaksi batal', s.cancelled],
    ['Sumber', 'Jubelio POS (Primaderma Center), transaksi berstatus Selesai'], ['Dibuat', new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })],
  ];
  return [
    { name: 'Ringkasan', rows: summary, columns: [{ header: 'Keterangan', width: 30, value: (r) => r[0] }, { header: 'Nilai', type: 'number', width: 48, value: (r) => r[1] }] },
    { name: 'Per hari', rows: s.byDay, columns: [
      { header: 'Tanggal', type: 'date', width: 12, value: (r) => `${r.day}T00:00:00+07:00` },
      { header: 'Transaksi', type: 'number', value: (r) => r.orders }, { header: 'Omzet', type: 'rupiah', width: 16, value: (r) => r.revenue }] },
    { name: 'Per BA', rows: s.byBa, columns: [
      { header: 'BA', width: 28, value: (r) => r.name }, { header: 'Transaksi', type: 'number', value: (r) => r.orders },
      { header: 'Pelanggan', type: 'number', value: (r) => r.customers }, { header: 'Omzet', type: 'rupiah', width: 16, value: (r) => r.revenue }] },
    { name: 'Metode bayar', rows: s.byPayment, columns: [
      { header: 'Metode', width: 20, value: (r) => r.name }, { header: 'Transaksi', type: 'number', value: (r) => r.orders }] },
    { name: 'Produk', rows: s.topProducts, columns: [
      { header: 'Produk', width: 50, value: (r) => r.product }, { header: 'Qty', type: 'number', value: (r) => r.qty },
      { header: 'Omzet', type: 'rupiah', width: 16, value: (r) => r.revenue }] },
    { name: 'Transaksi', rows: orders, columns: [
      { header: 'Waktu', type: 'datetime', width: 17, value: (r) => r.ordered_at }, { header: 'Nomor', width: 22, value: (r) => r.order_no },
      { header: 'Status', width: 12, value: (r) => orderStatusLabel(r.status) }, { header: 'Pelanggan', width: 28, value: (r) => r.customer },
      { header: 'HP', width: 16, value: (r) => r.phone }, { header: 'BA', width: 22, value: (r) => r.salesman }, { header: 'Kasir', width: 16, value: (r) => r.cashier },
      { header: 'Metode bayar', width: 16, value: (r) => r.payments?.join(', ') }, { header: 'Item', type: 'number', value: (r) => r.items },
      { header: 'Diskon', type: 'rupiah', width: 14, value: (r) => r.discount }, { header: 'Total', type: 'rupiah', width: 16, value: (r) => r.total },
      { header: 'Poin', type: 'number', value: (r) => r.points }] },
    { name: 'Item', rows: items, columns: [
      { header: 'Waktu', type: 'datetime', width: 17, value: (r) => r.ordered_at }, { header: 'Nomor', width: 22, value: (r) => r.order_no },
      { header: 'Status', width: 12, value: (r) => orderStatusLabel(r.status) }, { header: 'Pelanggan', width: 28, value: (r) => r.customer },
      { header: 'BA', width: 22, value: (r) => r.salesman }, { header: 'SKU', width: 14, value: (r) => r.sku }, { header: 'Produk', width: 48, value: (r) => r.product },
      { header: 'Qty', type: 'number', value: (r) => r.qty }, { header: 'Harga', type: 'rupiah', width: 14, value: (r) => r.price },
      { header: 'Subtotal', type: 'rupiah', width: 16, value: (r) => r.subtotal }, { header: 'Hadiah', width: 8, value: (r) => (r.free_gift ? 'ya' : '') },
      { header: 'Promo', width: 24, value: (r) => r.promotion }] },
  ];
}
