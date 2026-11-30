// FR-X1: run history, duration, statistics, errors and the "Sync Sekarang" button (FR-S2).
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { callFunction } from '../../lib/supabase';
import { formatDateTime, formatDuration, formatNumber } from '../../lib/format';
import { useAuth } from '../auth/AuthProvider';
import { isActive, useSyncRuns, type SyncRun } from './useSyncRuns';

const STATUS: Record<SyncRun['status'], { label: string; cls: string }> = {
  queued: { label: 'Menunggu', cls: 'bg-stone-100 text-stone-700' },
  running: { label: 'Berjalan', cls: 'bg-amber-100 text-amber-800' },
  succeeded: { label: 'Berhasil', cls: 'bg-emerald-100 text-emerald-800' },
  failed: { label: 'Gagal', cls: 'bg-red-100 text-red-800' },
};

function progress(r: SyncRun): string {
  const s = r.stats;
  if (r.status === 'queued') return 'Menunggu proses dimulai…';
  if (s.phase === 'products' || !s.phase) return 'Membaca produk…';
  if (s.phase === 'contacts') return `Membaca kontak: halaman ${s.contacts?.page ?? 1}${s.contacts?.pages ? ` dari ${s.contacts.pages}` : ''}`;
  if (s.orders?.mode === 'backfill')
    return `Mengambil riwayat order (sekali saja): halaman ${s.orders.page}${s.orders.pages ? ` dari ${s.orders.pages}` : ''}`;
  return 'Membaca order yang berubah…';
}

function summary(r: SyncRun): string {
  const s = r.stats, parts: string[] = [];
  if (s.contacts) parts.push(`Kontak ${formatNumber(s.contacts.new)} baru, ${formatNumber(s.contacts.changed)} berubah`);
  if (s.contacts?.customers_new) parts.push(`${formatNumber(s.contacts.customers_new)} pelanggan baru`);
  if (s.orders) parts.push(`Order ${formatNumber(s.orders.new)} baru, ${formatNumber(s.orders.changed)} berubah`);
  if (s.orders?.failed) parts.push(`${formatNumber(s.orders.failed)} order gagal (dicoba lagi di sync berikutnya)`);
  return parts.join(' · ') || '—';
}

export function SyncPage() {
  const { profile } = useAuth();
  const canRun = profile?.role === 'admin' || profile?.role === 'ba';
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
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Sinkronisasi Jubelio</h1>
          <p className="text-sm text-stone-600">Otomatis setiap hari pukul 02.00 WIB. Kontak, produk, dan order yang berubah ikut diperbarui.</p>
        </div>
        {canRun && (
          <button className="btn-primary" disabled={active || start.isPending} onClick={() => { setMessage(null); start.mutate(); }}>
            {active ? 'Sync sedang berjalan…' : start.isPending ? 'Memulai…' : 'Sync Sekarang'}
          </button>
        )}
      </div>

      {message && (
        <p role="status" className={`rounded-lg p-3 text-sm ${message.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>{message.text}</p>
      )}
      {active && runs.data?.[0] && (
        <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{progress(runs.data[0])}</p>
      )}

      <section className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-stone-600">
            <tr><th className="p-3">Mulai</th><th className="p-3">Pemicu</th><th className="p-3">Status</th><th className="p-3">Durasi</th><th className="p-3">Hasil</th></tr>
          </thead>
          <tbody>
            {runs.isLoading && <tr><td className="p-3" colSpan={5}>Memuat…</td></tr>}
            {runs.error && <tr><td className="p-3 text-red-700" colSpan={5}>Gagal memuat riwayat: {(runs.error as Error).message}</td></tr>}
            {runs.data?.length === 0 && <tr><td className="p-3 text-stone-500" colSpan={5}>Belum pernah ada sync.</td></tr>}
            {runs.data?.map((r) => (
              <tr key={r.id} className="border-t border-stone-100 align-top">
                <td className="p-3 whitespace-nowrap">{formatDateTime(r.started_at)}</td>
                <td className="p-3">{r.trigger === 'manual' ? 'Manual' : 'Terjadwal'}</td>
                <td className="p-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span></td>
                <td className="p-3 whitespace-nowrap">{formatDuration(r.started_at, r.finished_at ?? (isActive(r) ? null : r.heartbeat_at))}</td>
                <td className="p-3">
                  <div>{summary(r)}</div>
                  {r.error_text && <div className="mt-1 text-red-700">{r.error_text}</div>}
                  {!r.error_text && !!r.stats.errors?.length && (
                    <details className="mt-1 text-stone-600"><summary className="cursor-pointer">Detail peringatan ({r.stats.errors.length})</summary>
                      <ul className="list-disc pl-5">{r.stats.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
