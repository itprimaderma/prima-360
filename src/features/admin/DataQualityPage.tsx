// Sprint 1 (5): what to tidy up in the data that comes in from Jubelio POS. Each check says why and where to fix it.
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CalendarX2, CheckCircle2, ChevronDown, ClipboardCheck, PhoneOff, Receipt, UserRoundX, Users2, VenusAndMars, type LucideIcon } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate, formatDateTime, formatNumber, formatRupiah } from '../../lib/format';
import { Badge, DataTable, Notice, PageHeader, Spinner, td, th } from '../../components/ui';

interface Person { id: string; name: string; phone: string | null; last_order?: string | null; contacts?: string[] }
interface PosOrder { order_no: string; ordered_at: string; cashier: string | null; total: number }
interface DQ {
  store_customers: number;
  counts: Record<'no_birth_date' | 'no_gender' | 'no_phone' | 'shared_phone' | 'pos_no_customer' | 'pos_no_salesman' | 'pos_90d' | 'salesman_unlinked', number>;
  items: Partial<{ no_birth_date: Person[]; no_gender: Person[]; no_phone: Person[]; shared_phone: Person[];
    pos_no_customer: PosOrder[]; pos_no_salesman: PosOrder[]; salesman_unlinked: { salesman_id: number; name: string; last_seen_at: string }[] }>;
}

export function DataQualityPage() {
  const q = useQuery({
    queryKey: ['data_quality'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('data_quality', { p_limit: 50 });
      if (error) throw error;
      return data as DQ;
    },
  });
  const d = q.data;
  const pct = (n: number) => (d?.store_customers ? `${Math.round((100 * n) / d.store_customers)}%` : '');

  return (
    <div className="space-y-6">
      <PageHeader icon={ClipboardCheck} title="Kualitas Data"
        description="Data pelanggan toko dan transaksi Jubelio POS yang perlu dirapikan. Jubelio tetap sumber utama: perbaiki di sana, perubahan masuk lewat sync berikutnya." />
      {q.isLoading && <Spinner />}
      {q.error && <Notice tone="danger">{(q.error as Error).message}</Notice>}
      {d && (
        <div className="space-y-3">
          <Check icon={CalendarX2} title="Pelanggan toko tanpa tanggal lahir" count={d.counts.no_birth_date} of={`${pct(d.counts.no_birth_date)} dari ${formatNumber(d.store_customers)}`}
            why="Dibutuhkan untuk ucapan dan promo ulang tahun, serta usia pada analisis kulit."
            fix="Kasir mengisi Tanggal Lahir di kontak pelanggan Jubelio POS saat transaksi berikutnya.">
            <PeopleTable rows={d.items.no_birth_date ?? []} />
          </Check>
          <Check icon={VenusAndMars} title="Pelanggan toko tanpa jenis kelamin" count={d.counts.no_gender} of={`${pct(d.counts.no_gender)} dari ${formatNumber(d.store_customers)}`}
            why="Membantu memilih rekomendasi produk dan template pesan yang tepat."
            fix="Kasir mengisi Jenis Kelamin di kontak Jubelio POS.">
            <PeopleTable rows={d.items.no_gender ?? []} />
          </Check>
          <Check icon={PhoneOff} title="Pelanggan toko tanpa nomor HP valid" count={d.counts.no_phone}
            why="Tanpa nomor yang benar pelanggan tidak bisa dihubungi lewat WhatsApp dan tidak bisa digabung dengan hasil LineVu."
            fix="Perbaiki nomor HP di kontak Jubelio (format 08… atau 628…, tanpa tanda *).">
            <PeopleTable rows={d.items.no_phone ?? []} />
          </Check>
          <Check icon={Users2} title="Satu nomor HP dipakai beberapa kontak Jubelio" count={d.counts.shared_phone}
            why="Di aplikasi digabung menjadi satu pelanggan. Bila sebenarnya orang berbeda (mis. keluarga), riwayat belanja tercampur."
            fix="Bila orang yang sama: gabungkan kontak ganda di Jubelio. Bila berbeda: beri nomor masing-masing.">
            <PeopleTable rows={d.items.shared_phone ?? []} showContacts />
          </Check>
          <Check icon={Receipt} title="Transaksi toko tanpa BA (penjual)" count={d.counts.pos_no_salesman} of={`dari ${formatNumber(d.counts.pos_90d)} transaksi 90 hari terakhir`}
            why="Transaksi ini tidak masuk kinerja BA mana pun."
            fix="Ingatkan kasir untuk selalu memilih Penjual saat membuat transaksi di Jubelio POS.">
            <OrdersTable rows={d.items.pos_no_salesman ?? []} />
          </Check>
          <Check icon={UserRoundX} title="Transaksi toko tanpa pelanggan" count={d.counts.pos_no_customer} of="90 hari terakhir"
            why="Belanja tidak tercatat di pelanggan mana pun, jadi tidak dihitung sebagai member."
            fix="Kasir memilih atau membuat kontak pelanggan sebelum menyimpan transaksi.">
            <OrdersTable rows={d.items.pos_no_customer ?? []} />
          </Check>
          <Check icon={Users2} title="Penjual Jubelio belum ditautkan ke akun" count={d.counts.salesman_unlinked}
            why="BA belum bisa melihat 'Pelanggan saya' dan kinerjanya sendiri."
            fix={<>Tautkan di halaman <Link to="/pengguna" className="font-medium text-navy-600 underline">Pengguna</Link> (khusus admin).</>}>
            <ul className="flex flex-wrap gap-2 p-4">{(d.items.salesman_unlinked ?? []).map((s) => <li key={s.salesman_id}><Badge>{s.name}</Badge></li>)}</ul>
          </Check>
        </div>
      )}
    </div>
  );
}

function Check({ icon: I, title, count, of, why, fix, children }: { icon: LucideIcon; title: string; count: number; of?: string; why: string; fix: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ok = count === 0;
  return (
    <section className="card p-0">
      <button className="flex w-full cursor-pointer items-start gap-4 p-5 text-left" onClick={() => !ok && setOpen((v) => !v)} aria-expanded={open} disabled={ok}>
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${ok ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
          {ok ? <CheckCircle2 className="size-5" aria-hidden /> : <I className="size-5" aria-hidden />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink">{title}</span>
            <Badge tone={ok ? 'success' : 'warning'}>{ok ? 'Beres' : formatNumber(count)}</Badge>
            {of && !ok && <span className="text-xs text-slate-500">{of}</span>}
          </span>
          {!ok && <span className="mt-1 block text-sm text-slate-600">{why}</span>}
          {!ok && <span className="mt-1 block text-sm text-slate-800"><span className="font-medium">Cara memperbaiki:</span> {fix}</span>}
        </span>
        {!ok && <ChevronDown className={`mt-2 size-5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />}
      </button>
      {open && <div className="border-t border-slate-100">{children}</div>}
    </section>
  );
}

function PeopleTable({ rows, showContacts }: { rows: Person[]; showContacts?: boolean }) {
  if (!rows.length) return <p className="p-4 text-sm text-slate-500">Tidak ada.</p>;
  return (
    <DataTable className="rounded-none border-0">
      <thead><tr><th className={th}>Pelanggan</th><th className={th}>HP</th><th className={th}>{showContacts ? 'Kontak Jubelio' : 'Transaksi terakhir'}</th></tr></thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.id} className="hover:bg-slate-50/60">
            <td className={td}><Link to={`/pelanggan/${p.id}`} className="font-medium text-navy-600 hover:underline">{p.name}</Link></td>
            <td className={`${td} tabular-nums`}>{p.phone ?? '—'}</td>
            <td className={td}>{showContacts ? (p.contacts ?? []).join(' · ') : formatDate(p.last_order)}</td>
          </tr>
        ))}
      </tbody>
      {rows.length >= 50 && <tfoot><tr><td className={`${td} text-xs text-slate-500`} colSpan={3}>Menampilkan 50 teratas (transaksi terbaru dulu).</td></tr></tfoot>}
    </DataTable>
  );
}

function OrdersTable({ rows }: { rows: PosOrder[] }) {
  if (!rows.length) return <p className="p-4 text-sm text-slate-500">Tidak ada.</p>;
  return (
    <DataTable className="rounded-none border-0">
      <thead><tr><th className={th}>Tanggal</th><th className={th}>Nomor</th><th className={th}>Kasir</th><th className={`${th} text-right`}>Total</th></tr></thead>
      <tbody>
        {rows.map((o) => (
          <tr key={o.order_no} className="hover:bg-slate-50/60">
            <td className={`${td} whitespace-nowrap`}>{formatDateTime(o.ordered_at)}</td>
            <td className={`${td} font-mono text-xs`}>{o.order_no}</td>
            <td className={td}>{o.cashier ?? '—'}</td>
            <td className={`${td} text-right tabular-nums`}>{formatRupiah(o.total)}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}
