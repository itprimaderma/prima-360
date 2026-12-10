// Sprint 5 (C5): what customers filled in through the QR form. Jubelio stays the source of truth: staff enter the
// data into the Jubelio contact, then tick it off here (WhatsApp consent is stored in the app at that moment).
import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardList, Printer, QrCode as QrIcon, RefreshCw, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { can } from '../../domain/permissions';
import { formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useAuth } from '../auth/AuthProvider';
import { useToast } from '../../components/toast';
import { QrCode } from '../../components/QrCode';
import { Badge, DataTable, EmptyState, Notice, PageHeader, Skeleton, Tabs, td, th } from '../../components/ui';
import { useFormLink } from '../followups/Followups';

interface Submission {
  id: string; created_at: string; full_name: string; phone_normalized: string; birth_date: string | null; gender: 'female' | 'male' | null;
  email: string | null; wa_consent: boolean; status: 'pending' | 'done' | 'rejected'; handled_at: string | null;
  customer_id: string | null; customers: { display_name: string; birth_date: string | null; gender: string | null } | null;
}
const GENDER = { female: 'Perempuan', male: 'Laki-laki' } as const;

export function SubmissionsPage() {
  const { profile } = useAuth();
  const [tab, setTab] = useState<'pending' | 'handled'>('pending');
  const [showQr, setShowQr] = useState(false);
  const canAct = can(profile?.role, 'serve');
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({
    queryKey: ['customer_submissions', tab],
    queryFn: async () => {
      let q = supabase.from('customer_submissions').select('*, customers(display_name, birth_date, gender)').order('created_at', { ascending: false }).limit(100);
      q = tab === 'pending' ? q.eq('status', 'pending') : q.neq('status', 'pending');
      const { data, error } = await q;
      if (error) throw error;
      return data as unknown as Submission[];
    },
  });
  const handle = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: 'done' | 'rejected' }) => {
      const { error } = await supabase.rpc('handle_submission', { p_id: id, p_status: status });
      if (error) throw error;
      return status;
    },
    onSuccess: (s) => { for (const k of ['customer_submissions', 'nav_counts', 'customer', 'tasks', 'notifications']) qc.invalidateQueries({ queryKey: [k] }); toast(s === 'done' ? 'Ditandai sudah dimasukkan ke Jubelio' : 'Isian ditolak'); },
    onError: (e: Error) => toast(e.message, 'error'),
  });

  return (
    <div className="space-y-3">
      <PageHeader icon={ClipboardList} title="Isian formulir pelanggan"
        description="Pelanggan mengisi sendiri lewat QR di kasir atau tautan WhatsApp. Masukkan datanya ke kontak Jubelio, lalu tandai di sini; sync berikutnya membawa perubahannya ke aplikasi."
        actions={<button className="btn-ghost" onClick={() => setShowQr((v) => !v)} aria-expanded={showQr}><QrIcon className="size-4" aria-hidden />{showQr ? 'Sembunyikan QR' : 'Tampilkan QR'}</button>} />
      {showQr && <QrPanel />}
      <Tabs label="Status isian" value={tab} onChange={setTab} tabs={[['pending', 'Menunggu'], ['handled', 'Sudah diproses']] as const} />
      {list.error && <Notice tone="danger">{(list.error as Error).message}</Notice>}
      {list.isLoading ? <Skeleton className="h-48 w-full" /> : !list.data?.length ? (
        <EmptyState icon={ClipboardList} title={tab === 'pending' ? 'Tidak ada isian baru' : 'Belum ada yang diproses'}
          description="Tampilkan QR di kasir atau kirim tautan formulir lewat follow up 'Lengkapi data member'." />
      ) : (
        <DataTable>
          <thead><tr>
            <th className={th}>Masuk</th><th className={th}>Nama & HP</th><th className={th}>Tgl lahir</th><th className={th}>Kelamin</th>
            <th className={th}>WhatsApp</th><th className={th}>Pelanggan</th><th className={th} />
          </tr></thead>
          <tbody>
            {list.data.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50/60">
                <td className={`${td} whitespace-nowrap text-xs text-slate-600`}>{formatDateTime(s.created_at)}</td>
                <td className={td}><div className="font-medium">{s.full_name}</div><div className="text-xs text-slate-500 tabular-nums">{formatPhone(s.phone_normalized)}{s.email ? ` · ${s.email}` : ''}</div></td>
                <td className={`${td} whitespace-nowrap`}>{s.birth_date ? formatDate(s.birth_date) : '—'}</td>
                <td className={td}>{s.gender ? GENDER[s.gender] : '—'}</td>
                <td className={td}>{s.wa_consent ? <Badge tone="success">Setuju</Badge> : <Badge>Tidak</Badge>}</td>
                <td className={td}>{s.customer_id && s.customers ? <Link to={`/pelanggan/${s.customer_id}`} className="text-navy-600 hover:underline">{s.customers.display_name}</Link>
                  : <span className="text-xs text-amber-700">Belum ada di data: buat kontak di Jubelio</span>}</td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  {s.status === 'pending' ? canAct && (
                    <div className="flex justify-end gap-1.5">
                      <button className="btn-primary btn-sm" disabled={handle.isPending} onClick={() => handle.mutate({ id: s.id, status: 'done' })}><Check className="size-3.5" aria-hidden />Sudah di Jubelio</button>
                      <button className="btn-ghost btn-sm" disabled={handle.isPending} onClick={() => handle.mutate({ id: s.id, status: 'rejected' })} aria-label="Tolak isian"><X className="size-3.5" aria-hidden /></button>
                    </div>
                  ) : <Badge tone={s.status === 'done' ? 'success' : 'neutral'}>{s.status === 'done' ? 'Selesai' : 'Ditolak'}</Badge>}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </div>
  );
}

/** The QR for the till: show on a tablet or print; admins can issue a new code (the old QR stops working). */
function QrPanel() {
  const { profile } = useAuth();
  const link = useFormLink();
  const qc = useQueryClient();
  const toast = useToast();
  const rotate = useMutation({
    mutationFn: async () => { const { error } = await supabase.rpc('rotate_qr_form_token'); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['qr_form_token'] }); toast('Kode QR baru dibuat. Cetak ulang QR di kasir.'); },
  });
  const print = () => {
    const svg = document.getElementById('form-qr')?.innerHTML ?? '';
    const w = window.open('', '_blank', 'width=480,height=640');
    if (!w) return;
    w.document.write(`<!doctype html><title>QR data pelanggan</title><body style="font-family:system-ui;text-align:center;padding:32px">
      <h2 style="margin:0 0 4px">Primaderma Center</h2><p style="margin:0 0 16px">Pindai untuk melengkapi data Kakak</p>${svg.replace(/width="\d+" height="\d+"/, 'width="320" height="320"')}
      <p style="font-size:12px;color:#475569">Ucapan ulang tahun &amp; saran perawatan yang sesuai</p></body>`);
    w.document.close();
    w.focus();
    w.print();
  };
  if (!link.data) return <Skeleton className="h-56 w-full" />;
  return (
    <section className="card flex flex-wrap items-center gap-4">
      <div id="form-qr"><QrCode text={link.data} size={176} label="QR formulir data pelanggan" /></div>
      <div className="min-w-0 flex-1 space-y-2 text-sm">
        <p className="font-medium">Tunjukkan di tablet atau cetak dan pasang di kasir.</p>
        <p className="break-all text-xs text-slate-500">{link.data}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost btn-sm" onClick={print}><Printer className="size-3.5" aria-hidden />Cetak</button>
          {can(profile?.role, 'settings.edit') && (
            <button className="btn-ghost btn-sm" disabled={rotate.isPending} onClick={() => window.confirm('Buat kode QR baru? QR lama tidak bisa dipakai lagi.') && rotate.mutate()}>
              <RefreshCw className="size-3.5" aria-hidden />Ganti kode</button>
          )}
        </div>
      </div>
    </section>
  );
}
