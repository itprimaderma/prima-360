// Spec docs/fitur-linevu-import §6.4 / §8.2: the skin analysis list, one row per customer (latest check + number of
// checks), search by name or phone, paged. A row opens the latest check; older ones are compared from there.
// State lives in the URL.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, FileUp, ScanFace, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate, formatNumber, formatPhone } from '../../lib/format';
import { SKIN_TYPE_LABEL } from '../../domain/skin-labels';
import { can } from '../../domain/permissions';
import type { SkinType } from '../../pdf/types';
import { Badge, DataTable, EmptyState, Notice, PageHeader, Skeleton, td, th } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';

const PAGE = 25;

interface Row {
  customer_id: string; display_name: string; phone: string | null; has_jubelio: boolean;
  latest_id: string; measured_at: string; skin_age: number | null; skin_type: SkinType | null; checks: number;
}

export function AnalysesPage() {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const page = Math.max(0, Number(params.get('hal') ?? 1) - 1);
  const [q, setQ] = useState(params.get('q') ?? '');
  useEffect(() => {
    const t = setTimeout(() => {
      if (q === (params.get('q') ?? '')) return;
      const next = new URLSearchParams(params);
      if (q) next.set('q', q); else next.delete('q');
      next.delete('hal');
      setParams(next, { replace: true });
    }, 300);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const args = { p_q: params.get('q') || undefined, p_limit: PAGE, p_offset: page * PAGE };
  const list = useQuery({
    queryKey: ['skin_analysis_list', args],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('skin_analysis_list', args);
      if (error) throw error;
      return data as unknown as { total: number; rows: Row[] };
    },
    placeholderData: keepPreviousData,
  });
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const goPage = (n: number) => { const next = new URLSearchParams(params); next.set('hal', String(n)); setParams(next, { replace: true }); };
  const rows = list.data?.rows;

  return (
    <div className="space-y-4">
      <PageHeader icon={ScanFace} title="Analisis Kulit"
        description={list.data ? `${formatNumber(total)} pelanggan dengan hasil LineVu · satu baris per pelanggan, pemeriksaan terakhir` : 'Memuat…'}
        actions={can(profile?.role, 'linevu.upload') && (
          <Link to="/analisis-kulit/tambah" className="btn-primary"><FileUp className="size-4" aria-hidden />Impor PDF</Link>
        )} />

      <div className="relative max-w-xl">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <label htmlFor="skin-search" className="sr-only">Cari nama atau nomor HP</label>
        <input id="skin-search" className="input pl-9" type="search" placeholder="Cari nama atau nomor HP…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {list.error && <Notice tone="danger">Gagal memuat: {(list.error as Error).message}</Notice>}
      {rows?.length === 0 ? (
        <EmptyState icon={Search} title={params.get('q') ? 'Tidak ada yang cocok' : 'Belum ada hasil analisis kulit'}
          description={params.get('q') ? 'Ubah kata kunci.' : 'Hasil yang sudah tertaut ke pelanggan muncul di sini.'} />
      ) : (
        <>
          {/* phones: one card per customer */}
          <ul className={`divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white sm:hidden ${list.isFetching ? 'opacity-70' : ''}`}>
            {list.isLoading && Array.from({ length: 6 }, (_, i) => <li key={i} className="p-3.5"><Skeleton className="h-10 w-full" /></li>)}
            {rows?.map((r) => (
              <li key={r.customer_id}>
                <Link to={`/analisis-kulit/${r.latest_id}`} className="flex min-h-11 items-start justify-between gap-3 p-3.5 active:bg-slate-50">
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-navy-600">{r.display_name}</span>
                    <span className="block text-xs text-slate-500 tabular-nums">{formatPhone(r.phone) ?? 'Tanpa HP'}</span>
                  </span>
                  <span className="shrink-0 text-right text-sm">
                    <span className="block whitespace-nowrap">{formatDate(r.measured_at)}</span>
                    <span className="block text-xs text-slate-500">{r.checks}× pemeriksaan</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <DataTable className={`hidden sm:block ${list.isFetching ? 'opacity-70' : ''}`}>
            <thead>
              <tr>
                <th className={th}>Pelanggan</th><th className={`${th} whitespace-nowrap`}>Pemeriksaan terakhir</th>
                <th className={th}>Usia kulit</th><th className={th}>Tipe kulit</th><th className={`${th} text-right`}>Jumlah</th>
              </tr>
            </thead>
            <tbody>
              {list.isLoading && Array.from({ length: 6 }, (_, i) => <tr key={i}><td className={td} colSpan={5}><Skeleton className="h-5 w-full" /></td></tr>)}
              {rows?.map((r) => (
                <tr key={r.customer_id} className="hover:bg-slate-50/70">
                  <td className={td}>
                    <span className="flex items-center gap-1.5">
                      <Link to={`/analisis-kulit/${r.latest_id}`} className="font-medium text-navy-600 hover:underline">{r.display_name}</Link>
                      {r.has_jubelio && <Badge tone="info">Jubelio</Badge>}
                    </span>
                    <div className="text-xs text-slate-500 tabular-nums">{formatPhone(r.phone) ?? 'Tanpa HP'}</div>
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{formatDate(r.measured_at)}</td>
                  <td className={`${td} tabular-nums`}>{r.skin_age ?? '—'}</td>
                  <td className={td}>{r.skin_type ? SKIN_TYPE_LABEL[r.skin_type] : '—'}</td>
                  <td className={`${td} text-right tabular-nums`}>{r.checks}×</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-between gap-3" aria-label="Halaman">
          <button className="btn-ghost" disabled={page === 0} onClick={() => goPage(page)}><ChevronLeft className="size-4" aria-hidden />Sebelumnya</button>
          <span className="text-sm text-slate-500 tabular-nums">Halaman {page + 1} dari {formatNumber(pages)}</span>
          <button className="btn-ghost" disabled={page + 1 >= pages} onClick={() => goPage(page + 2)}>Berikutnya<ChevronRight className="size-4" aria-hidden /></button>
        </nav>
      )}
    </div>
  );
}
