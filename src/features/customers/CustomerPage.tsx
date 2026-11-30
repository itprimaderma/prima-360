// §6.6: customer 360° — Ringkasan, Transaksi, Analisis Kulit, Follow Up. Tab in the URL (?tab=).
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { formatDate, formatDateTime, formatNumber, formatRupiah } from '../../lib/format';
import { CHANNEL_LABEL, orderStatusLabel } from '../../lib/labels';
import { GENDER_LABEL, METRIC_LABEL, SKIN_TYPE_LABEL } from '../../lib/skin-labels';
import type { Channel } from '../../lib/jubelio-map';
import { useAuth } from '../auth/AuthProvider';
import { SourceBadges } from './CustomersPage';
import { SkinTab, useAnalyses } from './SkinTab';
import { ageOn, badMetrics } from './skin';
import { FOLLOWUP_COLUMNS, FollowupCard, FollowupForm, type Followup } from '../followups/Followups';

interface Detail {
  customer: {
    id: string; display_name: string; phone: string | null; phone_status: string; email: string | null; gender: 'female' | 'male' | null;
    birth_date: string | null; address_text: string | null; has_jubelio: boolean; has_linevu: boolean; do_not_contact: boolean;
    notes: string | null; first_seen_at: string;
  };
  contacts: { jubelio_contact_id: number; name: string; category: string | null; phone_status: string; phone: string | null }[];
  stats: { order_count: number; all_orders: number; total_spend: number; first_order_at: string | null; last_order_at: string | null };
  channels: { channel: Channel; orders: number; spend: number }[];
}

const TABS = [['ringkasan', 'Ringkasan'], ['transaksi', 'Transaksi'], ['kulit', 'Analisis Kulit'], ['followup', 'Follow Up']] as const;
type Tab = (typeof TABS)[number][0];

export function CustomerPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some(([t]) => t === params.get('tab')) ? params.get('tab') : 'ringkasan') as Tab;
  const detail = useQuery({
    queryKey: ['customer', id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('customer_detail', { p_id: id });
      if (error) throw error;
      return data as Detail | null;
    },
  });

  if (detail.isLoading) return <p className="text-stone-500">Memuat…</p>;
  if (detail.error) return <p className="text-red-700">Gagal memuat: {(detail.error as Error).message}</p>;
  if (!detail.data) return <p>Pelanggan tidak ditemukan. <Link to="/pelanggan" className="underline">Kembali ke daftar</Link></p>;
  const { customer: c } = detail.data;

  return (
    <div className="max-w-6xl space-y-5">
      <div>
        <Link to="/pelanggan" className="text-sm text-brand-700 hover:underline">← Daftar pelanggan</Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{c.display_name}</h1>
          <SourceBadges jubelio={c.has_jubelio} linevu={c.has_linevu} />
          {c.do_not_contact && <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-800">Jangan dihubungi</span>}
        </div>
        <p className="text-sm text-stone-600">
          {c.phone ?? (c.phone_status === 'masked' ? 'HP tersamar (marketplace)' : 'Tanpa HP')}
          {c.gender && ` · ${GENDER_LABEL[c.gender]}`}
          {c.birth_date && ` · ${ageOn(c.birth_date, new Date().toISOString().slice(0, 10))} tahun`}
        </p>
      </div>

      <div role="tablist" aria-label="Bagian profil" className="flex gap-1 overflow-x-auto border-b border-stone-200">
        {TABS.map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setParams({ tab: t }, { replace: true })}
            className={`min-h-11 border-b-2 px-4 text-sm font-medium whitespace-nowrap ${tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-stone-600 hover:text-stone-900'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'ringkasan' && <SummaryTab d={detail.data} onTab={(t) => setParams({ tab: t }, { replace: true })} />}
      {tab === 'transaksi' && <OrdersTab customerId={c.id} />}
      {tab === 'kulit' && <SkinTab customerId={c.id} />}
      {tab === 'followup' && <FollowupsTab customer={c} />}
    </div>
  );
}

function useFollowups(customerId: string) {
  return useQuery({
    queryKey: ['followups', customerId],
    queryFn: async () => {
      const { data, error } = await supabase.from('followups').select(FOLLOWUP_COLUMNS)
        .eq('customer_id', customerId).order('planned_date', { ascending: false });
      if (error) throw error;
      return data as unknown as Followup[];
    },
  });
}

function SummaryTab({ d, onTab }: { d: Detail; onTab: (t: Tab) => void }) {
  const { customer: c, stats, channels, contacts } = d;
  const analyses = useAnalyses(c.id);
  const followups = useFollowups(c.id);
  const last = analyses.data?.[analyses.data.length - 1];
  const upcoming = followups.data?.filter((f) => f.status === 'planned').slice(0, 3) ?? [];
  const fav = channels[0];

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <section className="card space-y-2 lg:col-span-2">
        <h2 className="font-semibold">Belanja</h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Order selesai" value={formatNumber(stats.order_count)} hint={stats.all_orders > stats.order_count ? `dari ${formatNumber(stats.all_orders)} order` : undefined} />
          <Stat label="Total belanja" value={formatRupiah(stats.total_spend)} />
          <Stat label="Transaksi pertama" value={formatDate(stats.first_order_at)} />
          <Stat label="Transaksi terakhir" value={formatDate(stats.last_order_at)} />
        </dl>
        {channels.length > 0 && (
          <p className="text-sm text-stone-600">Channel favorit: <b>{CHANNEL_LABEL[fav.channel]}</b>
            {channels.length > 1 && ` · ${channels.map((x) => `${CHANNEL_LABEL[x.channel]} ${x.orders}`).join(', ')}`}</p>
        )}
        <button className="btn-ghost" onClick={() => onTab('transaksi')}>Lihat transaksi</button>
      </section>

      <section className="card space-y-2">
        <h2 className="font-semibold">Identitas</h2>
        <dl className="space-y-1 text-sm">
          <Row label="Tanggal lahir" value={c.birth_date ? formatDate(c.birth_date) : '—'} />
          <Row label="Email" value={c.email ?? '—'} />
          <Row label="Alamat" value={c.address_text ?? '—'} />
          <Row label="Tercatat sejak" value={formatDate(c.first_seen_at)} />
        </dl>
        {contacts.length > 0 && (
          <div className="text-sm">
            <div className="font-medium text-stone-700">Kontak Jubelio ({contacts.length})</div>
            <ul className="text-stone-600">{contacts.map((k) => <li key={k.jubelio_contact_id}>{k.name}{k.category ? ` · ${k.category.replace(/^[A-Z-]+\d* - /, '')}` : ''}</li>)}</ul>
          </div>
        )}
      </section>

      <section className="card space-y-2 lg:col-span-2">
        <h2 className="font-semibold">Hasil kulit terakhir</h2>
        {analyses.isLoading ? <p className="text-sm text-stone-500">Memuat…</p> : !last ? <p className="text-sm text-stone-600">Belum pernah cek kulit LineVu.</p> : (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Tanggal" value={formatDate(last.measured_at)} />
              <Stat label="Usia kulit" value={last.skin_age ?? '—'} hint={ageOn(last.linevu_birth_date, last.measured_at) !== null ? `usia asli ${ageOn(last.linevu_birth_date, last.measured_at)}` : undefined} />
              <Stat label="Tipe kulit" value={last.skin_type ? SKIN_TYPE_LABEL[last.skin_type] : '—'} />
              <Stat label="Kelembapan" value={last.moisture_total !== null ? `${last.moisture_total}%` : '—'} />
            </dl>
            <p className="text-sm">{badMetrics(last).length
              ? <>Perlu perhatian (Bad): <b>{badMetrics(last).map((m) => METRIC_LABEL[m]).join(', ')}</b></>
              : 'Tidak ada metrik dengan grade Bad.'}</p>
            <button className="btn-ghost" onClick={() => onTab('kulit')}>Lihat perkembangan ({analyses.data!.length} pengecekan)</button>
          </>
        )}
      </section>

      <section className="card space-y-2">
        <h2 className="font-semibold">Follow up aktif</h2>
        {upcoming.length === 0 ? <p className="text-sm text-stone-600">Tidak ada.</p> : (
          <ul className="space-y-1 text-sm">{upcoming.map((f) => <li key={f.id}>{formatDate(f.planned_date)} · {f.products?.name ?? f.product_text ?? 'Follow up'}</li>)}</ul>
        )}
      </section>

      <NotesCard customer={c} />
      <EraseCard customer={c} />
    </div>
  );
}

/** FR-X3: permanent deletion on the customer's request (admin). Photos first, then the data. */
function EraseCard({ customer: c }: { customer: Detail['customer'] }) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const erase = useMutation({
    mutationFn: async () => {
      const { data: rows, error } = await supabase.from('skin_analyses').select('skin_metrics(photo_path)').eq('customer_id', c.id);
      if (error) throw error;
      const paths = (rows ?? []).flatMap((a: any) => a.skin_metrics.map((m: any) => m.photo_path)).filter(Boolean) as string[];
      for (let i = 0; i < paths.length; i += 100) {
        const { error: rmErr } = await supabase.storage.from('skin-photos').remove(paths.slice(i, i + 100));
        if (rmErr) throw new Error(`Foto gagal dihapus: ${rmErr.message}`);
      }
      const { error: rpcErr } = await supabase.rpc('erase_customer', { p_id: c.id });
      if (rpcErr) throw rpcErr;
    },
    onSuccess: () => { qc.invalidateQueries(); navigate('/pelanggan', { replace: true }); },
  });
  if (profile?.role !== 'admin') return null;
  return (
    <section className="card space-y-3 border-red-200 lg:col-span-3">
      <h2 className="font-semibold text-red-800">Hapus data pelanggan</h2>
      {!open ? (
        <button className="btn-ghost text-red-700" onClick={() => setOpen(true)}>Hapus permanen atas permintaan pelanggan…</button>
      ) : (
        <div className="space-y-3 text-sm">
          <p>Menghapus <b>{c.display_name}</b> beserta semua analisis kulit, foto, follow up, dan catatan. Order Jubelio tetap ada sebagai data penjualan tanpa nama, dan kontaknya tidak akan diimpor lagi oleh sync. <b>Tidak bisa dibatalkan.</b></p>
          <label className="block"><span className="label">Ketik HAPUS untuk melanjutkan</span>
            <input className="input max-w-xs" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
          {erase.error && <p role="alert" className="text-red-700">{(erase.error as Error).message}</p>}
          <div className="flex gap-2">
            <button className="btn bg-red-700 text-white hover:bg-red-800" disabled={confirm !== 'HAPUS' || erase.isPending} onClick={() => erase.mutate()}>
              {erase.isPending ? 'Menghapus…' : 'Hapus permanen'}</button>
            <button className="btn-ghost" onClick={() => { setOpen(false); setConfirm(''); }}>Batal</button>
          </div>
        </div>
      )}
    </section>
  );
}

function NotesCard({ customer: c }: { customer: Detail['customer'] }) {
  const { profile } = useAuth();
  const canEdit = profile?.role === 'admin' || profile?.role === 'ba';
  const qc = useQueryClient();
  const [notes, setNotes] = useState(c.notes ?? '');
  useEffect(() => setNotes(c.notes ?? ''), [c.notes]);
  const save = useMutation({
    mutationFn: async (patch: { notes?: string | null; do_not_contact?: boolean }) => {
      const { error } = await supabase.from('customers').update(patch).eq('id', c.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customer', c.id] }),
  });
  return (
    <section className="card space-y-3 lg:col-span-3">
      <h2 className="font-semibold">Catatan internal</h2>
      {canEdit ? (
        <>
          <textarea className="input min-h-24 py-2" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Mis. alergi, preferensi produk, waktu yang nyaman dihubungi…" />
          <div className="flex flex-wrap items-center gap-3">
            <button className="btn-primary" disabled={save.isPending || notes === (c.notes ?? '')} onClick={() => save.mutate({ notes: notes.trim() || null })}>Simpan catatan</button>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="size-5" checked={c.do_not_contact} disabled={save.isPending} onChange={(e) => save.mutate({ do_not_contact: e.target.checked })} />
              Jangan dihubungi (pelanggan menolak follow up)
            </label>
            {save.isSuccess && <span className="text-sm text-emerald-700">Tersimpan.</span>}
            {save.error && <span className="text-sm text-red-700">{(save.error as Error).message}</span>}
          </div>
        </>
      ) : <p className="text-sm whitespace-pre-wrap text-stone-700">{c.notes || '—'}</p>}
    </section>
  );
}

const Stat = ({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) => (
  <div><dt className="text-xs text-stone-500">{label}</dt><dd className="text-lg font-semibold">{value}</dd>{hint && <dd className="text-xs text-stone-500">{hint}</dd>}</div>
);
const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex gap-2"><dt className="w-28 shrink-0 text-stone-500">{label}</dt><dd className="text-stone-800">{value}</dd></div>
);

const ORDERS_PAGE = 20;
function OrdersTab({ customerId }: { customerId: string }) {
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const orders = useQuery({
    queryKey: ['orders', customerId, page],
    queryFn: async () => {
      const { data, error, count } = await supabase.from('orders')
        .select('id, order_no, channel, ordered_at, status, grand_total, order_items(sku, product_name, qty, unit_price)', { count: 'exact' })
        .eq('customer_id', customerId).order('ordered_at', { ascending: false })
        .range(page * ORDERS_PAGE, page * ORDERS_PAGE + ORDERS_PAGE - 1);
      if (error) throw error;
      return { rows: data as { id: string; order_no: string; channel: Channel; ordered_at: string; status: string; grand_total: number;
        order_items: { sku: string | null; product_name: string; qty: number; unit_price: number }[] }[], count: count ?? 0 };
    },
    placeholderData: keepPreviousData,
  });
  const pages = Math.max(1, Math.ceil((orders.data?.count ?? 0) / ORDERS_PAGE));
  return (
    <div className="space-y-3">
      <section className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-stone-600">
            <tr><th className="p-3">Tanggal</th><th className="p-3">Nomor</th><th className="p-3">Channel</th><th className="p-3">Status</th><th className="p-3 text-right">Total</th><th className="p-3" /></tr>
          </thead>
          <tbody>
            {orders.isLoading && <tr><td className="p-3" colSpan={6}>Memuat…</td></tr>}
            {orders.data?.rows.length === 0 && <tr><td className="p-3 text-stone-500" colSpan={6}>Belum ada transaksi.</td></tr>}
            {orders.data?.rows.map((o) => (
              <Fragment key={o.id}>
                <tr className="border-t border-stone-100">
                  <td className="p-3 whitespace-nowrap">{formatDateTime(o.ordered_at)}</td>
                  <td className="p-3 font-mono text-xs">{o.order_no}</td>
                  <td className="p-3">{CHANNEL_LABEL[o.channel]}</td>
                  <td className="p-3"><span className={o.status === 'COMPLETED' ? 'text-emerald-700' : o.status === 'CANCELED' ? 'text-stone-400' : ''}>{orderStatusLabel(o.status)}</span></td>
                  <td className="p-3 text-right whitespace-nowrap">{formatRupiah(o.grand_total)}</td>
                  <td className="p-3 text-right"><button className="btn-ghost min-h-9 px-3 text-xs" onClick={() => setOpen(open === o.id ? null : o.id)}>{open === o.id ? 'Tutup' : `${o.order_items.length} item`}</button></td>
                </tr>
                {open === o.id && (
                  <tr className="bg-stone-50"><td colSpan={6} className="px-3 pb-3">
                    <ul className="space-y-1">{o.order_items.map((i, n) => (
                      <li key={n} className="flex justify-between gap-3"><span>{formatNumber(i.qty)} × {i.product_name}{i.sku && <span className="ml-2 text-xs text-stone-500">{i.sku}</span>}</span><span>{formatRupiah(i.unit_price)}</span></li>
                    ))}</ul>
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </section>
      {pages > 1 && (
        <nav className="flex items-center justify-between" aria-label="Halaman transaksi">
          <button className="btn-ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>← Lebih baru</button>
          <span className="text-sm text-stone-600">Halaman {page + 1} dari {pages}</span>
          <button className="btn-ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Lebih lama →</button>
        </nav>
      )}
    </div>
  );
}

function FollowupsTab({ customer }: { customer: Detail['customer'] }) {
  const { profile } = useAuth();
  const f = useFollowups(customer.id);
  const analyses = useAnalyses(customer.id);
  const [creating, setCreating] = useState(false);
  const last = analyses.data?.[analyses.data.length - 1];
  const lastCheck = last ? { measured_at: last.measured_at, skin_type: last.skin_type, moisture_total: last.moisture_total, bad: badMetrics(last) } : null;
  const card = { id: customer.id, name: customer.display_name, phone: customer.phone, do_not_contact: customer.do_not_contact };
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const canCreate = profile?.role === 'admin' || profile?.role === 'ba';
  return (
    <div className="max-w-3xl space-y-4">
      {canCreate && !creating && <button className="btn-primary" onClick={() => setCreating(true)}>Buat follow up</button>}
      {creating && <FollowupForm customer={card} lastCheck={lastCheck} onDone={() => setCreating(false)} />}
      {f.isLoading && <p className="text-stone-500">Memuat…</p>}
      {f.data?.length === 0 && !creating && <p className="card text-stone-600">Belum ada follow up.</p>}
      <ul className="space-y-3">{f.data?.map((x) => <FollowupCard key={x.id} f={x} customer={card} today={today} />)}</ul>
    </div>
  );
}
