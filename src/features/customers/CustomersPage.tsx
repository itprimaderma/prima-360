// FR-C1/C2 + Sprint 1: customer list, store customers first (segment tabs), members, BA filter. State lives in the URL.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, Search, SlidersHorizontal, Store, Users, X } from 'lucide-react';
import { downloadText, toCsv } from '../../lib/csv';
import { useToast } from '../../components/toast';
import { supabase } from '../../lib/supabase';
import { formatDate, formatNumber, formatRupiah } from '../../lib/format';
import { CHANNEL_LABEL } from '../../lib/labels';
import { SKIN_TYPE_LABEL } from '../../lib/skin-labels';
import type { Channel } from '../../lib/jubelio-map';
import type { SkinType } from '../../pdf/types';
import { Badge, DataTable, EmptyState, Notice, PageHeader, Skeleton, Tabs, td, th } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { RFM, type RfmSegment } from '../../lib/recommend';

const PAGE = 50;

interface Row {
  id: string; display_name: string; phone: string | null; phone_status: string; has_jubelio: boolean; has_linevu: boolean;
  order_count: number; total_spend: number; last_order_at: string | null; channels: Channel[]; last_skin_at: string | null;
  skin_type: SkinType | null; next_followup: string | null; followup_overdue: boolean | null; do_not_contact: boolean;
  is_store: boolean; member_since: string | null; last_salesman: string | null; rfm_segment: RfmSegment | null; total_count: number;
}

export function SourceBadges({ jubelio, linevu }: { jubelio: boolean; linevu: boolean }) {
  return (
    <span className="inline-flex gap-1">
      {jubelio && <Badge tone="info">Jubelio</Badge>}
      {linevu && <Badge tone="violet">LineVu</Badge>}
    </span>
  );
}

export function useSalesmen() {
  return useQuery({
    queryKey: ['jubelio_salesmen'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('jubelio_salesmen').select('salesman_id, name, profile_id').order('name');
      if (error) throw error;
      return data as { salesman_id: number; name: string; profile_id: string | null }[];
    },
  });
}

const SEGMENTS = [['store', 'Pelanggan Toko', Store], ['marketplace', 'Marketplace', Users], ['all', 'Semua', Users]] as const;
type Segment = (typeof SEGMENTS)[number][0];

export function CustomersPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const page = Math.max(0, Number(params.get('hal') ?? 1) - 1);
  const segment = (['store', 'marketplace', 'all'].includes(get('segmen')) ? get('segmen') : 'store') as Segment;
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    if (!('hal' in patch)) next.delete('hal'); // any filter change goes back to page 1
    setParams(next, { replace: true });
  };
  const salesmen = useSalesmen();
  const { profile } = useAuth();
  const mine = salesmen.data?.find((s) => s.profile_id === profile?.id); // the BA's own Jubelio salesman, if linked

  // debounced search box; the top-bar quick search navigates here with ?q=…
  const [q, setQ] = useState(get('q'));
  useEffect(() => { const t = setTimeout(() => q !== get('q') && set({ q }), 300); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setQ(params.get('q') ?? ''); }, [params.get('q')]); // eslint-disable-line react-hooks/exhaustive-deps

  // undefined = parameter left out (its SQL default is null)
  const filters = {
    p_q: get('q') || undefined, p_segment: segment, p_source: get('sumber') || undefined, p_channel: get('channel') || undefined,
    p_has_skin: get('kulit') === 'ya' ? true : get('kulit') === 'tidak' ? false : undefined,
    p_skin_type: get('tipe') || undefined,
    p_min_spend: get('min') ? Number(get('min')) : undefined, p_max_spend: get('max') ? Number(get('max')) : undefined,
    p_last_from: get('dari') || undefined, p_last_to: get('sampai') || undefined,
    p_member: get('member') === 'ya' ? true : get('member') === 'tidak' ? false : undefined,
    p_salesman: get('ba') ? Number(get('ba')) : undefined,
    p_rfm: get('segmen_rfm') || undefined,
    p_sort: get('urut') || 'last_order', p_limit: PAGE, p_offset: page * PAGE,
  };
  const list = useQuery({
    queryKey: ['customers', filters],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('customer_search', filters);
      if (error) throw error;
      return data as Row[];
    },
    placeholderData: keepPreviousData,
  });
  const total = list.data?.[0]?.total_count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const filterKeys = ['sumber', 'channel', 'kulit', 'tipe', 'min', 'max', 'dari', 'sampai', 'member', 'ba', 'segmen_rfm'];
  const activeFilters = filterKeys.filter((k) => params.get(k)).length;
  const [showFilters, setShowFilters] = useState(activeFilters > 0);
  const toast = useToast();
  const [exporting, setExporting] = useState(false);

  /** C11 (admin): all rows of the current filter (max 10.000), Excel-friendly, recorded in the audit log. */
  const exportCsv = async () => {
    setExporting(true);
    try {
      const rows: Row[] = [];
      for (let offset = 0; offset < 10_000; offset += 200) {
        const { data, error } = await supabase.rpc('customer_search', { ...filters, p_limit: 200, p_offset: offset });
        if (error) throw error;
        rows.push(...(data as Row[]));
        if ((data as Row[]).length < 200) break;
      }
      const csv = toCsv(rows, [
        { header: 'Nama', value: (r) => r.display_name },
        { header: 'HP', value: (r) => r.phone, text: true },
        { header: 'Member sejak', value: (r) => r.member_since?.slice(0, 10) },
        { header: 'Segmen', value: (r) => (r.rfm_segment ? RFM[r.rfm_segment].label : '') },
        { header: 'Order selesai', value: (r) => r.order_count },
        { header: 'Total belanja (Rp)', value: (r) => r.total_spend },
        { header: 'Transaksi terakhir', value: (r) => r.last_order_at?.slice(0, 10) },
        { header: 'BA terakhir', value: (r) => r.last_salesman },
        { header: 'Channel', value: (r) => r.channels.map((c) => CHANNEL_LABEL[c]).join(', ') },
        { header: 'Cek kulit terakhir', value: (r) => r.last_skin_at },
        { header: 'Tipe kulit', value: (r) => (r.skin_type ? SKIN_TYPE_LABEL[r.skin_type] : '') },
        { header: 'Jangan dihubungi', value: (r) => (r.do_not_contact ? 'ya' : '') },
      ]);
      await supabase.rpc('log_export', { p_rows: rows.length, p_filters: Object.fromEntries(params.entries()) });
      downloadText(`pelanggan-${segment}-${new Date().toISOString().slice(0, 10)}.csv`, csv);
      toast(`${formatNumber(rows.length)} pelanggan diekspor`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setExporting(false);
    }
  };

  const sel = (key: string, label: string, options: [string, string][]) => (
    <label className="block"><span className="label">{label}</span>
      <select className="input" value={get(key)} onChange={(e) => set({ [key]: e.target.value })}>
        <option value="">Semua</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );

  return (
    <div className="space-y-5">
      <PageHeader icon={Users} title="Pelanggan"
        description={<>{list.data ? `${formatNumber(total)} pelanggan` : 'Memuat…'} · belanja dihitung dari order berstatus Selesai</>}
        actions={profile?.role === 'admin' && (
          <button className="btn-ghost" disabled={exporting || !total} onClick={exportCsv} title="Ekspor hasil filter ini ke CSV (Excel)">
            <Download className="size-4" aria-hidden />{exporting ? 'Mengekspor…' : 'Ekspor CSV'}
          </button>
        )} />

      <Tabs label="Segmen pelanggan" tabs={SEGMENTS} value={segment} onChange={(v) => set({ segmen: v === 'store' ? '' : v })} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <label htmlFor="customer-search" className="sr-only">Cari pelanggan</label>
          <input id="customer-search" className="input pl-9" type="search" placeholder="Cari nama atau nomor HP…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {mine && (
          <button className={get('ba') === String(mine.salesman_id) ? 'btn-secondary' : 'btn-ghost'} aria-pressed={get('ba') === String(mine.salesman_id)}
            onClick={() => set({ ba: get('ba') === String(mine.salesman_id) ? '' : String(mine.salesman_id) })}>
            <Store className="size-4" aria-hidden />Pelanggan saya
          </button>
        )}
        <button className="btn-ghost" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>
          <SlidersHorizontal className="size-4" aria-hidden />Filter{activeFilters ? <Badge tone="navy">{activeFilters}</Badge> : null}
        </button>
        <label className="sr-only" htmlFor="sort">Urutkan</label>
        <select id="sort" className="input w-auto" value={get('urut')} onChange={(e) => set({ urut: e.target.value })}>
          <option value="">Transaksi terbaru</option>
          <option value="spend">Belanja terbesar</option>
          <option value="member_since">Member terbaru</option>
          <option value="last_skin">Cek kulit terbaru</option>
          <option value="name">Nama A–Z</option>
        </select>
      </div>

      {showFilters && (
        <section className="card space-y-4" aria-label="Filter">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {sel('segmen_rfm', 'Segmen', Object.entries(RFM).map(([k, v]) => [k, `${v.label} (${v.hint})`]))}
            {sel('member', 'Member', [['ya', 'Member (pernah belanja di toko)'], ['tidak', 'Belum member']])}
            {sel('ba', 'Dilayani BA', (salesmen.data ?? []).map((s) => [String(s.salesman_id), s.name]))}
            {sel('kulit', 'Analisis kulit', [['ya', 'Sudah cek kulit'], ['tidak', 'Belum cek kulit']])}
            {sel('tipe', 'Tipe kulit (terakhir)', Object.entries(SKIN_TYPE_LABEL))}
            {sel('channel', 'Channel', Object.entries(CHANNEL_LABEL))}
            {sel('sumber', 'Sumber data', [['jubelio', 'Hanya Jubelio'], ['linevu', 'Hanya LineVu'], ['both', 'Jubelio + LineVu']])}
            <label className="block"><span className="label">Belanja minimal (Rp)</span>
              <input className="input" inputMode="numeric" value={get('min')} onChange={(e) => set({ min: e.target.value.replace(/\D/g, '') })} /></label>
            <label className="block"><span className="label">Belanja maksimal (Rp)</span>
              <input className="input" inputMode="numeric" value={get('max')} onChange={(e) => set({ max: e.target.value.replace(/\D/g, '') })} /></label>
            <label className="block"><span className="label">Transaksi terakhir dari</span>
              <input className="input" type="date" value={get('dari')} onChange={(e) => set({ dari: e.target.value })} /></label>
            <label className="block"><span className="label">sampai</span>
              <input className="input" type="date" value={get('sampai')} onChange={(e) => set({ sampai: e.target.value })} /></label>
          </div>
          {activeFilters > 0 && (
            <button className="btn-ghost btn-sm" onClick={() => set(Object.fromEntries(filterKeys.map((k) => [k, ''])))}>
              <X className="size-3.5" aria-hidden />Hapus filter
            </button>
          )}
        </section>
      )}

      {list.error && <Notice tone="danger">Gagal memuat: {(list.error as Error).message}</Notice>}
      {list.data?.length === 0 ? (
        <EmptyState icon={Search} title="Tidak ada pelanggan yang cocok" description="Ubah kata kunci atau filter, atau lihat segmen lain." />
      ) : (
        <>
        {/* phones: one card per customer (the table needs ~900px) */}
        <ul className={`divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white sm:hidden ${list.isFetching ? 'opacity-70' : ''}`}>
          {list.isLoading && Array.from({ length: 6 }, (_, i) => <li key={i} className="p-4"><Skeleton className="h-10 w-full" /></li>)}
          {list.data?.map((c) => (
            <li key={c.id}>
              <Link to={`/pelanggan/${c.id}`} className="block space-y-1.5 p-4 active:bg-slate-50">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block font-medium text-navy-600">{c.display_name}</span>
                    <span className="block text-xs text-slate-500 tabular-nums">{c.phone ?? (c.phone_status === 'masked' ? 'HP tersamar' : 'Tanpa HP')}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-medium whitespace-nowrap tabular-nums">{formatRupiah(c.total_spend)}</span>
                    <span className="block text-xs text-slate-500">{formatNumber(c.order_count)} order</span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {c.member_since && <Badge tone="brand">Member</Badge>}
                  {c.rfm_segment && <Badge tone={RFM[c.rfm_segment].tone}>{RFM[c.rfm_segment].label}</Badge>}
                  {c.has_linevu && <Badge tone="violet">LineVu</Badge>}
                  {c.do_not_contact && <Badge tone="danger">Jangan dihubungi</Badge>}
                  {c.followup_overdue && <Badge tone="danger">Follow up terlambat</Badge>}
                </div>
                <div className="text-xs text-slate-500">
                  Terakhir {formatDate(c.last_order_at)}{c.last_salesman ? ` · BA ${c.last_salesman}` : ''}{c.last_skin_at ? ` · cek kulit ${formatDate(c.last_skin_at)}` : ''}
                </div>
              </Link>
            </li>
          ))}
        </ul>
        <DataTable className={`hidden sm:block ${list.isFetching ? 'opacity-70' : ''}`}>
          <thead>
            <tr>
              <th className={th}>Pelanggan</th><th className={th}>Status</th>
              <th className={`${th} text-right`}>Order</th><th className={`${th} text-right`}>Total belanja</th>
              <th className={th}>Transaksi terakhir</th><th className={th}>Cek kulit</th><th className={th}>Follow up</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading && Array.from({ length: 6 }, (_, i) => (
              <tr key={i}><td className={td} colSpan={7}><Skeleton className="h-5 w-full" /></td></tr>
            ))}
            {list.data?.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50/70">
                <td className={td}>
                  <Link to={`/pelanggan/${c.id}`} className="font-medium text-navy-600 hover:underline">{c.display_name}</Link>
                  <div className="text-xs text-slate-500 tabular-nums">{c.phone ?? (c.phone_status === 'masked' ? 'HP tersamar' : 'Tanpa HP')}</div>
                </td>
                <td className={td}>
                  <div className="flex flex-wrap gap-1">
                    {c.member_since && <Badge tone="brand" title={`Member sejak ${formatDate(c.member_since)}`}>Member</Badge>}
                    {c.rfm_segment && <Badge tone={RFM[c.rfm_segment].tone} title={RFM[c.rfm_segment].hint}>{RFM[c.rfm_segment].label}</Badge>}
                    {c.has_linevu && <Badge tone="violet">LineVu</Badge>}
                    {c.do_not_contact && <Badge tone="danger">Jangan dihubungi</Badge>}
                  </div>
                </td>
                <td className={`${td} text-right tabular-nums`}>{formatNumber(c.order_count)}</td>
                <td className={`${td} text-right whitespace-nowrap tabular-nums`}>{formatRupiah(c.total_spend)}</td>
                <td className={`${td} whitespace-nowrap`}>
                  {formatDate(c.last_order_at)}
                  <div className="text-xs text-slate-500">{c.last_salesman ? `BA ${c.last_salesman}` : c.channels.map((x) => CHANNEL_LABEL[x]).join(', ')}</div>
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  {c.last_skin_at ? <>{formatDate(c.last_skin_at)}{c.skin_type && <div className="text-xs text-slate-500">{SKIN_TYPE_LABEL[c.skin_type]}</div>}</> : <span className="text-slate-400">—</span>}
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  {c.next_followup ? <Badge tone={c.followup_overdue ? 'danger' : 'neutral'}>{c.followup_overdue ? 'Terlambat · ' : ''}{formatDate(c.next_followup)}</Badge> : <span className="text-slate-400">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
        </>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-between gap-3" aria-label="Halaman">
          <button className="btn-ghost" disabled={page === 0} onClick={() => set({ hal: String(page) })}><ChevronLeft className="size-4" aria-hidden />Sebelumnya</button>
          <span className="text-sm text-slate-500 tabular-nums">Halaman {page + 1} dari {formatNumber(pages)}</span>
          <button className="btn-ghost" disabled={page + 1 >= pages} onClick={() => set({ hal: String(page + 2) })}>Berikutnya<ChevronRight className="size-4" aria-hidden /></button>
        </nav>
      )}
    </div>
  );
}
