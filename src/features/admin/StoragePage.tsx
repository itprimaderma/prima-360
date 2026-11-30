// FR-X2 / R3: photo storage usage against the free 1 GB, and the compression budget currently in force.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { formatNumber } from '../../lib/format';
import { policyForUsage } from '../../lib/photo';

interface Stats { bytes: number; photos: number; analyses_with_photos: number; analyses: number; limit_bytes: number }
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;

export function StoragePage() {
  const q = useQuery({
    queryKey: ['storage_stats'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('storage_stats');
      if (error) throw error;
      return data as Stats;
    },
  });
  const s = q.data;
  const pct = s ? (100 * s.bytes) / s.limit_bytes : 0;
  const policy = s ? policyForUsage(s.bytes, s.limit_bytes) : null;
  const perCheck = s && s.analyses_with_photos ? s.bytes / s.analyses_with_photos : null;

  return (
    <div className="max-w-3xl space-y-5">
      <h1 className="text-2xl font-semibold">Penyimpanan</h1>
      {q.error && <p className="text-red-700">{(q.error as Error).message}</p>}
      <section className="card space-y-3">
        <div className="flex items-baseline justify-between">
          <span className="font-semibold">Foto kulit</span>
          <span className="text-sm text-stone-600">{s ? `${mb(s.bytes)} dari ${mb(s.limit_bytes)} (${pct.toFixed(1)}%)` : 'Memuat…'}</span>
        </div>
        <div className="h-3 overflow-hidden rounded-full bg-stone-100" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full ${pct >= 85 ? 'bg-red-600' : pct >= 70 ? 'bg-amber-500' : 'bg-brand-600'}`} style={{ width: `${Math.min(100, Math.max(pct, 0.5))}%` }} />
        </div>
        {s && (
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div><dt className="text-stone-500">Foto</dt><dd className="text-lg font-semibold">{formatNumber(s.photos)}</dd></div>
            <div><dt className="text-stone-500">Analisis (berfoto)</dt><dd className="text-lg font-semibold">{formatNumber(s.analyses)} ({formatNumber(s.analyses_with_photos)})</dd></div>
            <div><dt className="text-stone-500">Rata-rata per cek</dt><dd className="text-lg font-semibold">{perCheck ? `${Math.round(perCheck / 1024)} KB` : '—'}</dd></div>
            <div><dt className="text-stone-500">Perkiraan sisa</dt><dd className="text-lg font-semibold">{perCheck ? `±${formatNumber(Math.floor((s.limit_bytes - s.bytes) / perCheck))} cek` : '—'}</dd></div>
          </dl>
        )}
      </section>
      {policy && (
        <section className="card space-y-1 text-sm">
          <div className="font-semibold">Kompresi otomatis saat ini</div>
          <p>Maksimal {Math.round(policy.budgetBytes / 1000)} KB per foto, sisi terpanjang {policy.sides.join(' / ')} px.</p>
          <p className="text-stone-600">Batas mengetat otomatis saat pemakaian mencapai 70% (30 KB) dan 85% (22 KB, 640 px). Paket gratis Supabase: 1 GB.</p>
        </section>
      )}
    </div>
  );
}
