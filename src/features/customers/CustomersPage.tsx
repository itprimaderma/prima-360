// FR-C1/C2: server-side paginated customer list with search (name / phone) and filters; state lives in the URL.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { formatDate, formatNumber, formatRupiah } from '../../lib/format';
import { CHANNEL_LABEL } from '../../lib/labels';
import { SKIN_TYPE_LABEL } from '../../lib/skin-labels';
import type { Channel } from '../../lib/jubelio-map';
import type { SkinType } from '../../pdf/types';

const PAGE = 50;

interface Row {
  id: string; display_name: string; phone: string | null; phone_status: string; has_jubelio: boolean; has_linevu: boolean;
  order_count: number; total_spend: number; last_order_at: string | null; channels: Channel[]; last_skin_at: string | null;
  skin_type: SkinType | null; next_followup: string | null; followup_overdue: boolean | null; do_not_contact: boolean; total_count: number;
}

export function SourceBadges({ jubelio, linevu }: { jubelio: boolean; linevu: boolean }) {
  return (
    <span className="inline-flex gap-1">
      {jubelio && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-800">Jubelio</span>}
      {linevu && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-xs text-violet-800">LineVu</span>}
    </span>
  );
}

export function CustomersPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const page = Math.max(0, Number(params.get('hal') ?? 1) - 1);
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    if (!('hal' in patch)) next.delete('hal'); // any filter change goes back to page 1
    setParams(next, { replace: true });
  };

  // debounce the search box
  const [q, setQ] = useState(get('q'));
  useEffect(() => { const t = setTimeout(() => q !== get('q') && set({ q }), 300); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const filters = {
    p_q: get('q') || null, p_source: get('sumber') || null, p_channel: get('channel') || null,
    p_has_skin: get('kulit') === 'ya' ? true : get('kulit') === 'tidak' ? false : null,
    p_skin_type: get('tipe') || null,
    p_min_spend: get('min') ? Number(get('min')) : null, p_max_spend: get('max') ? Number(get('max')) : null,
    p_last_from: get('dari') || null, p_last_to: get('sampai') || null,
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
  const active = [...params.keys()].filter((k) => k !== 'hal' && k !== 'urut').length;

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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Pelanggan</h1>
          <p className="text-sm text-stone-600">{list.data ? `${formatNumber(total)} pelanggan` : 'Memuat…'} · belanja dihitung dari order berstatus Selesai</p>
        </div>
        <label className="block w-full sm:w-80"><span className="sr-only">Cari</span>
          <input className="input" type="search" placeholder="Cari nama atau nomor HP…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>

      <details className="card" open={active > (get('q') ? 1 : 0)}>
        <summary className="cursor-pointer font-medium">Filter{active > (get('q') ? 1 : 0) ? ` (${active - (get('q') ? 1 : 0)} aktif)` : ''}</summary>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {sel('sumber', 'Sumber', [['jubelio', 'Hanya Jubelio'], ['linevu', 'Hanya LineVu'], ['both', 'Tergabung']])}
          {sel('channel', 'Channel', Object.entries(CHANNEL_LABEL))}
          {sel('kulit', 'Analisis kulit', [['ya', 'Sudah cek kulit'], ['tidak', 'Belum cek kulit']])}
          {sel('tipe', 'Tipe kulit (terakhir)', Object.entries(SKIN_TYPE_LABEL))}
          <label className="block"><span className="label">Belanja minimal (Rp)</span>
            <input className="input" inputMode="numeric" value={get('min')} onChange={(e) => set({ min: e.target.value.replace(/\D/g, '') })} /></label>
          <label className="block"><span className="label">Belanja maksimal (Rp)</span>
            <input className="input" inputMode="numeric" value={get('max')} onChange={(e) => set({ max: e.target.value.replace(/\D/g, '') })} /></label>
          <label className="block"><span className="label">Transaksi terakhir dari</span>
            <input className="input" type="date" value={get('dari')} onChange={(e) => set({ dari: e.target.value })} /></label>
          <label className="block"><span className="label">sampai</span>
            <input className="input" type="date" value={get('sampai')} onChange={(e) => set({ sampai: e.target.value })} /></label>
          {sel('urut', 'Urutkan', [['spend', 'Belanja terbesar'], ['name', 'Nama A–Z'], ['last_skin', 'Cek kulit terbaru']])}
        </div>
        {active > 0 && <button className="btn-ghost mt-3" onClick={() => { setQ(''); setParams(new URLSearchParams(), { replace: true }); }}>Hapus semua filter</button>}
      </details>

      {list.error && <p className="text-red-700">Gagal memuat: {(list.error as Error).message}</p>}
      <section className={`card overflow-x-auto p-0 ${list.isFetching ? 'opacity-70' : ''}`}>
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-stone-600">
            <tr>
              <th className="p-3">Nama</th><th className="p-3">HP</th><th className="p-3">Sumber</th>
              <th className="p-3 text-right">Order</th><th className="p-3 text-right">Total belanja</th><th className="p-3">Transaksi terakhir</th>
              <th className="p-3">Cek kulit terakhir</th><th className="p-3">Follow up</th>
            </tr>
          </thead>
          <tbody>
            {list.data?.length === 0 && <tr><td className="p-3 text-stone-500" colSpan={8}>Tidak ada pelanggan yang cocok.</td></tr>}
            {list.data?.map((c) => (
              <tr key={c.id} className="border-t border-stone-100 hover:bg-stone-50">
                <td className="p-3"><Link to={`/pelanggan/${c.id}`} className="font-medium text-brand-700 hover:underline">{c.display_name}</Link>
                  {c.do_not_contact && <span className="ml-2 text-xs text-red-700">jangan dihubungi</span>}</td>
                <td className="p-3 whitespace-nowrap">{c.phone ?? <span className="text-stone-400">{c.phone_status === 'masked' ? 'tersamar' : '—'}</span>}</td>
                <td className="p-3"><SourceBadges jubelio={c.has_jubelio} linevu={c.has_linevu} /></td>
                <td className="p-3 text-right">{formatNumber(c.order_count)}</td>
                <td className="p-3 text-right whitespace-nowrap">{formatRupiah(c.total_spend)}</td>
                <td className="p-3 whitespace-nowrap">{formatDate(c.last_order_at)}{c.channels.length > 0 && <span className="block text-xs text-stone-500">{c.channels.map((x) => CHANNEL_LABEL[x]).join(', ')}</span>}</td>
                <td className="p-3 whitespace-nowrap">{c.last_skin_at ? <>{formatDate(c.last_skin_at)}{c.skin_type && <span className="block text-xs text-stone-500">{SKIN_TYPE_LABEL[c.skin_type]}</span>}</> : '—'}</td>
                <td className="p-3 whitespace-nowrap">{c.next_followup ? <span className={c.followup_overdue ? 'text-red-700' : ''}>{c.followup_overdue ? 'Terlambat · ' : ''}{formatDate(c.next_followup)}</span> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <nav className="flex items-center justify-between gap-3" aria-label="Halaman">
        <button className="btn-ghost" disabled={page === 0} onClick={() => set({ hal: String(page) })}>← Sebelumnya</button>
        <span className="text-sm text-stone-600">Halaman {page + 1} dari {pages}</span>
        <button className="btn-ghost" disabled={page + 1 >= pages} onClick={() => set({ hal: String(page + 2) })}>Berikutnya →</button>
      </nav>
    </div>
  );
}
