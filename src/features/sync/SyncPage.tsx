// FR-X1: run history, duration, statistics, errors and the "Sync Sekarang" button (FR-S2).
import { can } from '../../domain/permissions';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Clock, Hand, Loader2, RefreshCw } from 'lucide-react';
import { callFunction } from '../../lib/supabase';
import { formatDateTime, formatDuration, formatNumber } from '../../lib/format';
import { Badge, DataTable, EmptyState, Notice, PageHeader, Spinner, td, th, type Tone } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { isActive, useSyncRuns, type SyncRun } from './useSyncRuns';

const STATUS: Record<SyncRun['status'], { label: string; tone: Tone }> = {
  queued: { label: 'Menunggu', tone: 'neutral' },
  running: { label: 'Berjalan', tone: 'warning' },
  succeeded: { label: 'Berhasil', tone: 'success' },
  failed: { label: 'Gagal', tone: 'danger' },
};

function progress(r: SyncRun): string {
  const s = r.stats;
  if (r.status === 'queued') return 'Menunggu proses dimulai…';
  if (s.phase === 'products' || !s.phase) return 'Membaca produk…';
  if (s.phase === 'contacts') return `Membaca kontak: halaman ${s.contacts?.page ?? 1}${s.contacts?.pages ? ` dari ${s.contacts.pages}` : ''}`;
  if (s.phase === 'new_contacts') return 'Membaca kontak pelanggan baru…';
  if (s.phase === 'contact_details') return `Membaca detail kontak pelanggan toko (${formatNumber(s.contact_details?.read ?? 0)} selesai)…`;
  if (s.orders?.mode === 'refresh') return 'Melengkapi data order POS lama (penjual, kasir, pembayaran)…';
  if (s.orders?.mode === 'backfill')
    return `Mengambil riwayat order (sekali saja): halaman ${s.orders.page}${s.orders.pages ? ` dari ${s.orders.pages}` : ''}`;
  return 'Membaca order yang berubah…';
}

function summary(r: SyncRun): string {
  const s = r.stats, parts: string[] = [];
  if (s.contacts) parts.push(`Kontak ${formatNumber(s.contacts.new)} baru, ${formatNumber(s.contacts.changed)} berubah`);
  if (s.contacts?.customers_new) parts.push(`${formatNumber(s.contacts.customers_new)} pelanggan baru`);
  if (s.contact_details?.read) parts.push(`${formatNumber(s.contact_details.read)} detail kontak`);
  if (s.new_contacts?.read) parts.push(`${formatNumber(s.new_contacts.read)} kontak baru dari kasir`);
  if (s.orders) parts.push(`Order ${formatNumber(s.orders.new)} baru, ${formatNumber(s.orders.changed)} berubah`);
  if (s.orders?.failed) parts.push(`${formatNumber(s.orders.failed)} order gagal (dicoba lagi di sync berikutnya)`);
  return parts.join(' · ') || '—';
}

export function SyncPage() {
  const { profile } = useAuth();
  const canRun = can(profile?.role, 'sync.run');
  const runs = useSyncRuns();
  const qc = useQueryClient();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const active = isActive(runs.data?.[0]);

  const start = useMutation({
    mutationFn: () => callFunction('sync-run', {}),
    onSuccess: () => { setMessage({ ok: true, text: 'Sync dimulai. Status diperbarui otomatis.' }); qc.invalidateQueries({ queryKey: ['sync_runs'] }); },
    onError: (e: Error) => setMessage({ ok: false, text: e.message }),
  });

  return (
    <div className="space-y-4">
      <PageHeader icon={RefreshCw} title="Sinkronisasi Jubelio"
        description="Lengkap setiap hari pukul 02.00 WIB; ringan setiap jam pukul 09.00–18.00 WIB (order yang berubah dan pelanggan baru dari kasir)."
        actions={canRun && (
          <button className="btn-primary" disabled={active || start.isPending} onClick={() => { setMessage(null); start.mutate(); }}>
            {active || start.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
            {active ? 'Sync sedang berjalan…' : start.isPending ? 'Memulai…' : 'Sync Sekarang'}
          </button>
        )} />

      {message && <Notice tone={message.ok ? 'success' : 'danger'}>{message.text}</Notice>}
      {active && runs.data?.[0] && <Notice tone="warning">{progress(runs.data[0])}</Notice>}

      {runs.isLoading ? <Spinner /> : runs.error ? <Notice tone="danger">Gagal memuat riwayat: {(runs.error as Error).message}</Notice>
        : runs.data?.length === 0 ? <EmptyState icon={RefreshCw} title="Belum pernah ada sync" description="Sync pertama berjalan otomatis pukul 02.00 WIB, atau tekan Sync Sekarang." />
        : (
          <DataTable>
            <thead><tr><th className={th}>Mulai</th><th className={th}>Pemicu</th><th className={th}>Status</th><th className={th}>Durasi</th><th className={th}>Hasil</th></tr></thead>
            <tbody>
              {runs.data?.map((r) => (
                <tr key={r.id} className="align-top hover:bg-slate-50/60">
                  <td className={`${td} whitespace-nowrap`}>{formatDateTime(r.started_at)}</td>
                  <td className={`${td} whitespace-nowrap`}>
                    <span className="inline-flex items-center gap-1.5 text-slate-600">
                      {r.trigger === 'manual' ? <Hand className="size-4" aria-hidden /> : <Clock className="size-4" aria-hidden />}
                      {r.trigger === 'manual' ? 'Manual' : r.trigger === 'hourly' ? 'Per jam' : 'Terjadwal'}
                    </span>
                  </td>
                  <td className={td}><Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge></td>
                  <td className={`${td} whitespace-nowrap tabular-nums`}>{formatDuration(r.started_at, r.finished_at ?? (isActive(r) ? null : r.heartbeat_at))}</td>
                  <td className={td}>
                    {(!r.error_text || summary(r) !== '—') && <div className="text-slate-700">{summary(r)}</div>}
                    {r.error_text && <div className="text-red-700">{r.error_text}</div>}
                    {!r.error_text && !!r.stats.errors?.length && (
                      <details className="mt-1 text-slate-600"><summary className="cursor-pointer">Detail peringatan ({r.stats.errors.length})</summary>
                        <ul className="list-disc pl-5">{r.stats.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
    </div>
  );
}
