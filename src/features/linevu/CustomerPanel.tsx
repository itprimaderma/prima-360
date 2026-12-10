// Customer section of the import form (spec §8): phone first; a known number shows that customer (name kept as in
// Jubelio/the profile) with links to earlier results, an unknown number creates a new customer. Same-day warning.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { supabase } from '../../lib/supabase';
import { formatDate } from '../../lib/format';
import { Badge, Notice } from '../../components/ui';
import { localPhone, lookupKey, sameDayChecks, type CustomerMatch } from './customerLookup';

export interface CustomerInput { phone: string; customerName: string; sharedNumber: boolean }

export function CustomerPanel({ value, onChange, measuredAt, errors, autoFocus }: {
  value: CustomerInput;
  onChange: (v: CustomerInput) => void;
  measuredAt: string | null;
  errors: Record<string, string>;
  /** spec §8.1: the phone gets the focus once a PDF is read */
  autoFocus?: boolean;
}) {
  // look up 400 ms after the last keystroke, once the number is complete
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setKey(lookupKey(value.phone)), 400); return () => clearTimeout(t); }, [value.phone]);
  const lookup = useQuery({
    queryKey: ['customer_by_phone', key],
    enabled: !!key,
    staleTime: 0, // a customer may have been created by the previous import a moment ago
    queryFn: async () => {
      const { data, error } = await supabase.rpc('find_customer_by_phone', { p_phone: key! });
      if (error) throw error;
      return (data ?? null) as CustomerMatch | null;
    },
  });
  const match = key ? lookup.data : undefined;
  const sameDay = sameDayChecks(match, measuredAt);
  const set = (patch: Partial<CustomerInput>) => onChange({ ...value, ...patch });

  return (
    <section className="card space-y-3" aria-labelledby="customer-heading">
      <h3 id="customer-heading" className="font-semibold">Pelanggan</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">No HP pelanggan</span>
          <input className={`input ${errors.phone ? 'ring-2 ring-red-400' : ''}`} type="tel" inputMode="tel" autoComplete="off" name="phone" autoFocus={autoFocus}
            placeholder="0812…" value={value.phone} onChange={(e) => set({ phone: e.target.value })} aria-invalid={!!errors.phone} />
          {errors.phone && <span className="mt-0.5 block text-xs text-red-700">{errors.phone}</span>}
        </label>
        <label className="block"><span className="label">Nama pelanggan</span>
          <input className={`input ${errors.customer_name ? 'ring-2 ring-red-400' : ''}`} name="customer_name" maxLength={150}
            value={match ? match.display_name : value.customerName} readOnly={!!match}
            onChange={(e) => set({ customerName: e.target.value })} aria-invalid={!!errors.customer_name} />
          {errors.customer_name && <span className="mt-0.5 block text-xs text-red-700">{errors.customer_name}</span>}
        </label>
      </div>

      <div aria-live="polite">
        {key && lookup.isFetching && <p className="text-sm text-slate-500">Mencari pelanggan…</p>}
        {key && lookup.isError && <Notice tone="warning">Pelanggan belum bisa dicari. Simpan tetap bisa; server mencocokkan nomor ini.</Notice>}
        {match && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-medium">Pelanggan lama: {match.display_name}</span>
              <span className="tabular-nums text-emerald-800">{localPhone(match.phone_normalized)}</span>
              {match.has_jubelio && <Badge tone="success">Jubelio</Badge>}
            </p>
            <p className="mt-1">
              {match.analyses.length ? `${match.analyses.length} pemeriksaan sebelumnya: ` : 'Belum pernah analisis kulit. '}
              {match.analyses.slice(0, 5).map((a, i) => (
                <span key={a.id}>{i > 0 && ', '}
                  <Link className="underline" to={`/analisis-kulit/${a.id}`} target="_blank" rel="noopener">{formatDate(a.measured_at)}</Link>
                </span>
              ))}
              {match.analyses.length > 5 && ' …'}
            </p>
            <p className="mt-1 text-emerald-800">Hasil ini ditautkan ke pelanggan tersebut; namanya tidak diubah.</p>
          </div>
        )}
        {key && lookup.isSuccess && !match && (
          <p className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
            Nomor baru: pelanggan baru dibuat dengan nama di atas.
          </p>
        )}
        {sameDay.length > 0 && (
          <Notice tone="warning" className="mt-2">
            Pelanggan ini sudah punya pemeriksaan pada {formatDate(measuredAt)}. Pastikan ini bukan laporan yang sama;
            jika memang pemeriksaan ulang, lanjutkan saja.
          </Notice>
        )}
      </div>

      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
        <input type="checkbox" className="mt-0.5 size-5" checked={value.sharedNumber} onChange={(e) => set({ sharedNumber: e.target.checked })} />
        <span>Nomor ini milik anggota keluarga lain (dipakai bersama), jadi tautkan nanti lewat Review.</span>
      </label>
    </section>
  );
}
