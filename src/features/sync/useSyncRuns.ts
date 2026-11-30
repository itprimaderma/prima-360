import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';

export interface SyncRun {
  id: string;
  trigger: 'scheduled' | 'manual' | 'hourly';
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  started_at: string;
  finished_at: string | null;
  heartbeat_at: string | null;
  error_text: string | null;
  requested_by: string | null;
  stats: {
    mode?: 'full' | 'light';
    phase?: 'products' | 'contacts' | 'contact_details' | 'orders' | 'new_contacts' | 'done';
    new_contacts?: { read: number; failed: number[] };
    products?: { new: number; changed: number };
    contacts?: { new: number; changed: number; customers_new: number; page: number; pages: number | null };
    contact_details?: { read: number; failed: number };
    orders?: { new: number; changed: number; items: number; failed: number; mode: 'refresh' | 'backfill' | 'incremental' | null; page: number; pages: number | null };
    errors?: string[];
  };
}

export const isActive = (r: SyncRun | undefined) => r?.status === 'queued' || r?.status === 'running';

/** Recent runs; polls every 3 s while one is active (FR-S2 status in the UI). */
export function useSyncRuns(limit = 20) {
  return useQuery({
    queryKey: ['sync_runs', limit],
    queryFn: async () => {
      const { data, error } = await supabase.from('sync_runs')
        .select('id, trigger, status, started_at, finished_at, heartbeat_at, error_text, requested_by, stats')
        .order('started_at', { ascending: false }).limit(limit);
      if (error) throw error;
      return data as SyncRun[];
    },
    refetchInterval: (q) => (isActive(q.state.data?.[0]) ? 3_000 : 60_000),
  });
}

/** FR-S6: warning text when the last sync failed or the last success is older than 36 hours. */
export function syncWarning(runs: SyncRun[] | undefined): string | null {
  if (!runs) return null;
  const done = runs.filter((r) => !isActive(r));
  const lastOk = done.find((r) => r.status === 'succeeded');
  if (done[0]?.status === 'failed') return 'Sync Jubelio terakhir gagal. Buka halaman Sinkronisasi untuk melihat penyebabnya.';
  if (!lastOk) return 'Belum ada sync Jubelio yang berhasil.';
  if (Date.now() - Date.parse(lastOk.finished_at ?? lastOk.started_at) > 36 * 3_600_000)
    return 'Data Jubelio sudah lebih dari 36 jam tidak diperbarui.';
  return null;
}
