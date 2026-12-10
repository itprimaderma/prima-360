// §6.6: customer 360° — Ringkasan, Transaksi, Analisis Kulit, Follow Up. Tab in the URL (?tab=).
import { useToast } from '../../components/toast';
import { can } from '../../domain/permissions';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CalendarPlus, CheckCircle2, CircleDashed, History, LayoutGrid, Pencil, ScanFace, ShoppingBag, Sparkles, UserRound } from 'lucide-react';
import { recommendProducts, RFM } from '../../domain/recommend';
import { latestCheck, useCustomerDetail, useLastOrder, useProductRules, type Detail } from './data';
import { TimelineTab } from './TimelineTab';
import { MergeHistory } from './MergeSheet';
import { EditCustomerSheet } from './EditCustomerSheet';
import { supabase } from '../../lib/supabase';
import { Avatar, Badge, Notice, Sheet, Spinner, Tabs, td, th } from '../../components/ui';
import { FOCUS_CHANNELS } from '../../domain/focus';
import { formatDate, formatDateTime, formatNumber, formatRupiah, formatPhone } from '../../lib/format';
import { orderStatusLabel } from '../../domain/labels';
import { GENDER_LABEL, METRIC_LABEL, SKIN_TYPE_LABEL } from '../../domain/skin-labels';
import { useAuth } from '../auth/AuthProvider';
import { SkinTab, useAnalyses } from './SkinTab';
import { ageOn, badMetrics } from './skin';
import { FOLLOWUP_COLUMNS, FollowupCard, FollowupForm, useAttribution, type Followup } from '../followups/Followups';


// three tabs (simplified, Dec 2026); follow-ups live on the summary and open in a sheet
const TABS = [['ringkasan', 'Ringkasan', LayoutGrid], ['riwayat', 'Riwayat', History], ['kulit', 'Analisis Kulit', ScanFace]] as const;
type Tab = (typeof TABS)[number][0];
/** Old links (?tab=linimasa / transaksi / followup) keep working. */
const OLD_TAB: Record<string, Tab> = { linimasa: 'riwayat', transaksi: 'riwayat', followup: 'ringkasan' };

export function CustomerPage() {
  const { profile } = useAuth();
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab') ?? '';
  const tab: Tab = TABS.some(([t]) => t === raw) ? (raw as Tab) : OLD_TAB[raw] ?? 'ringkasan';
  const composing = params.get('baru') === '1';
  const setTab = (t: Tab) => setParams(t === 'riwayat' && raw === 'transaksi' ? { tab: t, lihat: 'transaksi' } : { tab: t }, { replace: true });
  const detail = useCustomerDetail(id);
  const [editing, setEditing] = useState(false);

  if (detail.isLoading) return <Spinner />;
  if (detail.error) return <Notice tone="danger">Gagal memuat: {(detail.error as Error).message}</Notice>;
  if (!detail.data) return <Notice tone="warning">Pelanggan tidak ditemukan. <Link to="/pelanggan" className="font-medium underline">Kembali ke daftar</Link></Notice>;
  const { customer: c, stats } = detail.data;
  const canWrite = can(profile?.role, 'serve');

  return (
    <div className="space-y-3">
      <header className="card flex flex-wrap items-center gap-3">
        <Avatar name={c.display_name} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">{c.display_name}</h1>
            {stats.member_since && <Badge tone="navy"><BadgeCheck className="size-3.5" aria-hidden />Member sejak {formatDate(stats.member_since)}</Badge>}
            {c.is_store && !stats.member_since && <Badge tone="navy">Pelanggan toko</Badge>}
            {c.rfm_segment && <Badge tone={RFM[c.rfm_segment].tone} title={RFM[c.rfm_segment].hint}>{RFM[c.rfm_segment].label}</Badge>}
            {stats.member_since && (c.data_complete ? <Badge tone="success">Data lengkap</Badge> : <Badge tone="warning">Data belum lengkap</Badge>)}
            {c.do_not_contact && <Badge tone="danger">Jangan dihubungi</Badge>}
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-slate-500">
            <span className="tabular-nums">{formatPhone(c.phone) ?? (c.phone_status === 'masked' ? 'HP tersamar (marketplace)' : 'Tanpa HP')}</span>
            {c.gender && <span>{GENDER_LABEL[c.gender]}</span>}
            {c.birth_date && <span>{ageOn(c.birth_date, new Date().toISOString().slice(0, 10))} tahun</span>}
            {detail.data.salesmen[0] && <span>BA utama: {detail.data.salesmen[0].name}</span>}
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost" onClick={() => setEditing(true)}><Pencil className="size-4" aria-hidden />Ubah data</button>
            <button className="btn-primary" onClick={() => setParams({ tab, baru: '1' }, { replace: true })}>
              <CalendarPlus className="size-4" aria-hidden />Buat follow up
            </button>
          </div>
        )}
        {editing && <EditCustomerSheet customer={c} onClose={() => setEditing(false)} />}
      </header>

      <Tabs label="Bagian profil" tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'ringkasan' && <SummaryTab d={detail.data} onTab={(t, view) => setParams(view ? { tab: t, lihat: view } : { tab: t }, { replace: true })}
        onCompose={() => setParams({ tab, baru: '1' }, { replace: true })} />}
      {tab === 'riwayat' && <HistoryTab customerId={c.id} view={params.get('lihat') === 'transaksi' || raw === 'transaksi' ? 'orders' : 'timeline'}
        onView={(v) => setParams(v === 'orders' ? { tab, lihat: 'transaksi' } : { tab }, { replace: true })} />}
      {tab === 'kulit' && <SkinTab customerId={c.id} />}
      {composing && canWrite && <ComposeSheet customer={c} onClose={() => setParams({ tab }, { replace: true })}
        onSaved={() => setParams({ tab: 'ringkasan' }, { replace: true })} />}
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

function SummaryTab({ d, onTab, onCompose }: { d: Detail; onTab: (t: Tab, view?: 'transaksi') => void; onCompose: () => void }) {
  const { customer: c, stats, contacts, salesmen } = d;
  const { profile } = useAuth();
  const canMerge = can(profile?.role, 'customers.merge');
  const analyses = useAnalyses(c.id);
  const last = analyses.data?.[analyses.data.length - 1];

  // two stacked columns (no row-height gaps): shopping & skin on the left; identity, follow-ups & notes on the right
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <section className="card space-y-2.5">
            <h2 className="text-sm font-semibold">Belanja di toko</h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Order selesai" value={formatNumber(stats.order_count)} hint={stats.all_orders > stats.order_count ? `dari ${formatNumber(stats.all_orders)} order` : undefined} />
          <Stat label="Total belanja" value={formatRupiah(stats.total_spend)} />
          <Stat label="Transaksi pertama" value={formatDate(stats.first_order_at)} />
          <Stat label="Transaksi terakhir" value={formatDate(stats.last_order_at)} />
        </dl>
        {salesmen.length > 0 && (
          <div className="border-t border-slate-100 pt-2.5">
            <div className="eyebrow mb-1.5">Dilayani BA</div>
            <ul className="flex flex-wrap gap-1.5">
              {salesmen.map((b) => (
                <li key={b.name} className="flex items-center gap-2 rounded-full border border-slate-200 py-1 pr-3 pl-1 text-sm">
                  <Avatar name={b.name} size="sm" /><span>{b.name}</span><span className="text-slate-500 tabular-nums">{b.orders}×</span>
                </li>
              ))}
            </ul>
          </div>
        )}
            <LastPurchase customerId={c.id} onAll={() => onTab('riwayat', 'transaksi')} />
          </section>
          <section className="card space-y-2">
            <h2 className="text-sm font-semibold">Hasil kulit terakhir</h2>
        {analyses.isLoading ? <p className="text-sm text-slate-500">Memuat…</p> : !last ? <p className="text-sm text-slate-600">Belum pernah cek kulit LineVu.</p> : (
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
            <Recommendations analyses={analyses.data} />
            <button className="btn-ghost btn-sm" onClick={() => onTab('kulit')}>Lihat perkembangan ({analyses.data!.length} pengecekan)</button>
          </>
        )}
          </section>
          <MergeHistory customerId={c.id} canUndo={canMerge} />
        </div>
        {/* tablets: identity | follow-ups + notes side by side; desktop: one column */}
        <div className="gap-3 md:columns-2 lg:columns-1 [&>*]:mb-3 [&>*]:break-inside-avoid">
          <section className="card space-y-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><UserRound className="size-4 text-slate-400" aria-hidden />Identitas</h2>
        <dl className="space-y-1.5 text-sm">
          <Row label="Tanggal lahir" value={c.birth_date ? formatDate(c.birth_date) : '—'} />
          <Row label="Email" value={c.email ?? '—'} />
          <Row label="Alamat" value={c.address_text?.trim() && c.address_text.trim() !== '-' ? c.address_text : '—'} />
          <Row label="Terdaftar di toko" value={c.registered_at ? formatDate(c.registered_at) : '—'} />
          {stats.member_since && <Row label="Member sejak" value={formatDate(stats.member_since)} />}
        </dl>
        <Completeness customer={c} />
        {contacts.length > 0 && (
          <div className="text-sm">
            <div className="font-medium text-slate-700">Kontak Jubelio ({contacts.length})</div>
            <ul className="text-slate-600">{contacts.map((k) => <li key={k.jubelio_contact_id}>{k.name}{k.category ? ` · ${k.category.replace(/^[A-Z-]+\d* - /, '')}` : ''}</li>)}</ul>
          </div>
        )}
          </section>
          <FollowupList customer={c} onCompose={onCompose} />
          <NotesCard customer={c} />
        </div>
      </div>
      <EraseCard customer={c} />
    </div>
  );
}

/** Products of the latest store purchase (gives the shopping card something a BA can act on). */
function LastPurchase({ customerId, onAll }: { customerId: string; onAll: () => void }) {
  const last = useLastOrder(customerId);
  return (
    <div className="border-t border-slate-100 pt-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="eyebrow">Belanja terakhir{last.data ? ` · ${formatDate(last.data.ordered_at)}` : ''}</span>
        <button className="btn-ghost btn-sm" onClick={onAll}><ShoppingBag className="size-3.5" aria-hidden />Semua transaksi</button>
      </div>
      {last.isLoading ? <p className="text-sm text-slate-500">Memuat…</p> : !last.data ? <p className="text-sm text-slate-500">Belum ada transaksi selesai di toko.</p> : (
        <ul className="grid gap-x-4 gap-y-0.5 text-sm sm:grid-cols-2">
          {last.data.order_items.map((i, n) => (
            <li key={n} className="flex min-w-0 items-center gap-1.5"><span className="shrink-0 tabular-nums text-slate-500">{formatNumber(i.qty)}×</span>
              <span className="truncate">{i.product_name}</span>{i.is_free_gift && <Badge tone="success">hadiah</Badge>}</li>
          ))}
        </ul>
      )}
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
  if (!can(profile?.role, 'customers.erase')) return null;
  return (
    <section className={`card border-red-200 ${open ? 'space-y-3' : 'flex flex-wrap items-center justify-between gap-2 py-2.5 sm:py-2.5'}`}>
      <h2 className="text-sm font-semibold text-red-800">Hapus data pelanggan</h2>
      {!open ? (
        <button className="btn-ghost btn-sm text-red-700" onClick={() => setOpen(true)}>Hapus permanen atas permintaan pelanggan…</button>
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
  const canEdit = can(profile?.role, 'serve');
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
    <section className="card space-y-2">
      <h2 className="text-sm font-semibold">Catatan internal</h2>
      {canEdit ? (
        <>
          <textarea className="input min-h-20 py-2" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Mis. alergi, preferensi produk, waktu yang nyaman dihubungi…" />
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary btn-sm" disabled={save.isPending || notes === (c.notes ?? '')} onClick={() => save.mutate({ notes: notes.trim() || null })}>Simpan catatan</button>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 pointer-coarse:size-5" checked={c.do_not_contact} disabled={save.isPending} onChange={(e) => save.mutate({ do_not_contact: e.target.checked })} />
              Jangan dihubungi (pelanggan menolak follow up)
            </label>
            {save.isSuccess && <span className="text-sm text-emerald-700">Tersimpan.</span>}
            {save.error && <span className="text-sm text-red-700">{(save.error as Error).message}</span>}
          </div>
        </>
      ) : <p className="text-sm whitespace-pre-wrap text-slate-700">{c.notes || '—'}</p>}
    </section>
  );
}

const Stat = ({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) => (
  <div><dt className="text-xs text-slate-500">{label}</dt><dd className="text-base font-semibold tabular-nums sm:text-lg">{value}</dd>{hint && <dd className="text-xs text-slate-500">{hint}</dd>}</div>
);
const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex gap-2"><dt className="w-28 shrink-0 text-slate-500">{label}</dt><dd className="text-slate-800">{value}</dd></div>
);

const ORDERS_PAGE = 20;
function OrdersTab({ customerId }: { customerId: string }) {
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const orders = useQuery({
    queryKey: ['orders', customerId, page],
    queryFn: async () => {
      const { data, error, count } = await supabase.from('orders')
        .select('id, order_no, ordered_at, status, grand_total, salesman_name, payment_methods, order_items(sku, product_name, qty, unit_price, is_free_gift)', { count: 'exact' })
        .eq('customer_id', customerId).in('channel', FOCUS_CHANNELS).order('ordered_at', { ascending: false })
        .range(page * ORDERS_PAGE, page * ORDERS_PAGE + ORDERS_PAGE - 1);
      if (error) throw error;
      return { rows: data as { id: string; order_no: string; ordered_at: string; status: string; grand_total: number; salesman_name: string | null;
        payment_methods: string[] | null; order_items: { sku: string | null; product_name: string; qty: number; unit_price: number; is_free_gift: boolean }[] }[], count: count ?? 0 };
    },
    placeholderData: keepPreviousData,
  });
  const pages = Math.max(1, Math.ceil((orders.data?.count ?? 0) / ORDERS_PAGE));
  return (
    <div className="space-y-3">
      <section className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead>
            <tr><th className={th}>Tanggal</th><th className={th}>Nomor</th><th className={th}>BA</th><th className={th}>Bayar</th><th className={th}>Status</th><th className={`${th} text-right`}>Total</th><th className={th} /></tr>
          </thead>
          <tbody>
            {orders.isLoading && <tr><td className={td} colSpan={7}>Memuat…</td></tr>}
            {orders.data?.rows.length === 0 && <tr><td className={`${td} text-slate-500`} colSpan={7}>Belum ada transaksi di toko.</td></tr>}
            {orders.data?.rows.map((o) => (
              <Fragment key={o.id}>
                <tr className="hover:bg-slate-50/60">
                  <td className={`${td} whitespace-nowrap`}>{formatDateTime(o.ordered_at)}</td>
                  <td className={`${td} font-mono text-xs`}>{o.order_no}</td>
                  <td className={td}>{o.salesman_name ?? <span className="text-slate-500">—</span>}</td>
                  <td className={`${td} text-slate-600`}>{o.payment_methods?.join(', ') || '—'}</td>
                  <td className={td}><span className={o.status === 'COMPLETED' ? 'text-emerald-700' : o.status === 'CANCELED' ? 'text-slate-400' : ''}>{orderStatusLabel(o.status)}</span></td>
                  <td className={`${td} text-right whitespace-nowrap tabular-nums`}>{formatRupiah(o.grand_total)}</td>
                  <td className={`${td} text-right`}><button className="btn-ghost btn-sm" onClick={() => setOpen(open === o.id ? null : o.id)}>{open === o.id ? 'Tutup' : `${o.order_items.length} item`}</button></td>
                </tr>
                {open === o.id && (
                  <tr className="bg-slate-50"><td colSpan={7} className="px-3 pb-2">
                    <ul className="space-y-1">{o.order_items.map((i, n) => (
                      <li key={n} className="flex justify-between gap-3"><span>{formatNumber(i.qty)} × {i.product_name}{i.is_free_gift && <Badge tone="success">hadiah</Badge>}{i.sku && <span className="ml-2 text-xs text-slate-500">{i.sku}</span>}</span><span className="tabular-nums">{formatRupiah(i.unit_price)}</span></li>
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
          <span className="text-sm text-slate-600">Halaman {page + 1} dari {pages}</span>
          <button className="btn-ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Lebih lama →</button>
        </nav>
      )}
    </div>
  );
}

/** Follow-ups of this customer on the summary: newest first, status buttons on each card. */
function FollowupList({ customer, onCompose }: { customer: Detail['customer']; onCompose: () => void }) {
  const { profile } = useAuth();
  const f = useFollowups(customer.id);
  const [all, setAll] = useState(false);
  const attr = useAttribution((f.data ?? []).filter((x) => x.sent_at).map((x) => x.id));
  const card = { id: customer.id, name: customer.display_name, phone: customer.phone, do_not_contact: customer.do_not_contact };
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const canCreate = can(profile?.role, 'serve');
  const rows = f.data ?? [];
  const shown = all ? rows : rows.slice(0, 3);
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Follow up{rows.length > 0 && <span className="ml-1.5 text-xs font-normal text-slate-500">{rows.length}</span>}</h2>
      </div>
      {f.isLoading ? <p className="text-sm text-slate-500">Memuat…</p> : rows.length === 0 ? (
        <div className="card flex items-center justify-between gap-2 text-sm text-slate-500">Belum ada follow up.
          {canCreate && <button className="btn-ghost btn-sm" onClick={onCompose}><CalendarPlus className="size-3.5" aria-hidden />Buat</button>}</div>
      ) : (
        <ul className="space-y-2">{shown.map((x) => <FollowupCard key={x.id} f={x} customer={card} today={today} attribution={attr.data?.[x.id]} />)}</ul>
      )}
      {rows.length > 3 && <button className="btn-ghost btn-sm w-full" onClick={() => setAll((v) => !v)}>{all ? 'Tampilkan lebih sedikit' : `Lihat semua (${rows.length})`}</button>}
    </section>
  );
}

/** New follow-up in a side sheet (header button, customer card, tasks). */
function ComposeSheet({ customer, onClose, onSaved }: { customer: Detail['customer']; onClose: () => void; onSaved: () => void }) {
  const analyses = useAnalyses(customer.id);
  const last = analyses.data?.[analyses.data.length - 1];
  const lastCheck = last ? { measured_at: last.measured_at, skin_type: last.skin_type, moisture_total: last.moisture_total, bad: badMetrics(last) } : null;
  return (
    <Sheet open onClose={onClose} title={`Follow up · ${customer.display_name}`}>
      <FollowupForm customer={{ id: customer.id, name: customer.display_name, do_not_contact: customer.do_not_contact }}
        lastCheck={lastCheck} check={latestCheck(analyses.data)} onDone={onClose} onSaved={onSaved} />
    </Sheet>
  );
}

/** Timeline (orders, skin checks, follow-ups) with a switch to the detailed order table. */
function HistoryTab({ customerId, view, onView }: { customerId: string; view: 'timeline' | 'orders'; onView: (v: 'timeline' | 'orders') => void }) {
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Tampilan riwayat" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
        {([['timeline', 'Linimasa'], ['orders', 'Transaksi']] as const).map(([v, label]) => (
          <button key={v} onClick={() => onView(v)} aria-pressed={view === v}
            className={`min-h-8 cursor-pointer rounded-md px-3 text-xs font-medium transition-colors pointer-coarse:min-h-10 sm:text-sm ${view === v ? 'bg-navy-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{label}</button>
        ))}
      </div>
      {view === 'timeline' ? <TimelineTab customerId={customerId} /> : <OrdersTab customerId={customerId} />}
    </div>
  );
}

/** Sprint 2 (B6): products suggested by the admin's rules for the latest skin result. */
function Recommendations({ analyses }: { analyses: Parameters<typeof latestCheck>[0] }) {
  const rules = useProductRules();
  const list = recommendProducts(latestCheck(analyses), rules.data ?? [], 4);
  if (!list.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="eyebrow mb-2 flex items-center gap-1.5"><Sparkles className="size-3.5" aria-hidden />Saran produk</div>
      <ul className="space-y-1.5 text-sm">
        {list.map((s) => (
          <li key={s.product_id}><span className="font-medium">{s.name}</span> <span className="text-slate-500">· {s.reasons.join(', ')}</span>
            {s.notes.length > 0 && <span className="block text-xs text-slate-500">{s.notes.join(' · ')}</span>}</li>
        ))}
      </ul>
    </div>
  );
}

/** C6: what a member's data still misses (filled in here with "Lengkapi") and the WhatsApp consent (kept in the app). */
function Completeness({ customer: c }: { customer: Detail['customer'] }) {
  const { profile } = useAuth();
  const [editing, setEditing] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const consent = useMutation({
    mutationFn: async (on: boolean) => {
      const { error } = await supabase.from('customers').update({ wa_consent_at: on ? new Date().toISOString() : null }).eq('id', c.id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['customer', c.id] }); toast('Persetujuan WhatsApp diperbarui'); },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  const items: [string, boolean, 'phone' | 'birth_date' | 'gender'][] = [['Nomor HP valid', c.phone_status === 'valid', 'phone'], ['Tanggal lahir', !!c.birth_date, 'birth_date'], ['Jenis kelamin', !!c.gender, 'gender']];
  const firstMissing = items.find(([, ok]) => !ok)?.[2];
  return (
    <div className="space-y-1.5 rounded-lg bg-slate-50 p-2.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-slate-700">Kelengkapan data</span>
        {!c.data_complete && firstMissing && can(profile?.role, 'serve') && (
          <button className="btn-ghost btn-sm" onClick={() => setEditing(true)}><Pencil className="size-3.5 text-navy-600" aria-hidden />Lengkapi</button>
        )}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {items.map(([label, ok]) => (
          <li key={label} className={`flex items-center gap-1 ${ok ? 'text-emerald-700' : 'text-amber-700'}`}>
            {ok ? <CheckCircle2 className="size-3.5" aria-hidden /> : <CircleDashed className="size-3.5" aria-hidden />}{label}<span className="sr-only">{ok ? ' (ada)' : ' (belum)'}</span>
          </li>
        ))}
      </ul>
      <label className="flex cursor-pointer items-center gap-2 border-t border-slate-200 pt-1.5">
        <input type="checkbox" className="size-4 pointer-coarse:size-5" checked={!!c.wa_consent_at} disabled={!can(profile?.role, 'serve') || consent.isPending}
          onChange={(e) => consent.mutate(e.target.checked)} />
        <span>Setuju dihubungi lewat WhatsApp{c.wa_consent_at && <span className="text-xs text-slate-500"> · sejak {formatDate(c.wa_consent_at)}</span>}</span>
      </label>
      {editing && <EditCustomerSheet customer={c} focus={firstMissing} onClose={() => setEditing(false)} />}
    </div>
  );
}
