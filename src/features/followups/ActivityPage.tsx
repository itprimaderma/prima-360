// Sprint 5 (B4): follow-up activity per BA for supervisors (no targets): created, sent, replied, bought, and store
// purchases within 14 days of a sent message.
import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatNumber, formatRupiah } from '../../lib/format';
import { ROLE_LABEL, type Role } from '../../domain/username';
import { DataTable, EmptyState, Notice, PageHeader, Skeleton, td, th } from '../../components/ui';
import { PRESET_LABEL, presetRange, wibToday, type Preset } from '../sales/sales';

interface Row { user_id: string; name: string; role: Role; created: number; sent: number; replied: number; bought: number; converted: number; revenue: number }
const PRESETS: Exclude<Preset, 'custom' | 'last_year'>[] = ['this_week', 'last_week', 'this_month', 'last_month', 'this_year'];
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '—');

export function ActivityPage() {
  const [preset, setPreset] = useState<(typeof PRESETS)[number]>('this_month');
  const range = presetRange(preset, wibToday());
  const q = useQuery({
    queryKey: ['followup_activity', range.from, range.to],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('followup_activity', { p_from: range.from, p_to: range.to });
      if (error) throw error;
      return data as unknown as Row[];
    },
  });
  const rows = q.data ?? [];
  const sum = (k: keyof Row) => rows.reduce((s, r) => s + Number(r[k]), 0);

  return (
    <div className="space-y-3">
      <PageHeader icon={Activity} title="Aktivitas follow up per BA"
        description="Berapa follow up yang dibuat, dikirim, dibalas, dan berujung pembelian. Bukan target: untuk melihat siapa yang perlu dibantu." />
      <div role="group" aria-label="Periode" className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:inline-flex">
        {PRESETS.map((p) => (
          <button key={p} onClick={() => setPreset(p)} aria-pressed={preset === p}
            className={`min-h-8 cursor-pointer rounded-lg px-2.5 text-xs font-medium transition-colors pointer-coarse:min-h-10 ${preset === p ? 'bg-navy-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{PRESET_LABEL[p]}</button>
        ))}
      </div>
      {q.error && <Notice tone="danger">{(q.error as Error).message}</Notice>}
      {q.isLoading ? <Skeleton className="h-48 w-full" /> : rows.length === 0 ? (
        <EmptyState icon={Activity} title="Belum ada aktivitas" description="Tidak ada follow up pada periode ini." />
      ) : (
        <DataTable className={q.isFetching ? 'opacity-70' : ''}>
          <thead><tr>
            <th className={th}>Pengguna</th><th className={`${th} text-right`}>Dibuat</th><th className={`${th} text-right`}>Terkirim</th>
            <th className={`${th} text-right`}>Dibalas</th><th className={`${th} text-right`}>Membeli</th>
            <th className={`${th} text-right whitespace-nowrap`}>Belanja ≤ 14 hr</th><th className={`${th} text-right`}>Omzet terkait</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.user_id} className="hover:bg-slate-50/60">
                <td className={td}><div className="font-medium">{r.name}</div><div className="text-xs text-slate-500">{ROLE_LABEL[r.role]}</div></td>
                <td className={`${td} text-right tabular-nums`}>{formatNumber(r.created)}</td>
                <td className={`${td} text-right tabular-nums`}>{formatNumber(r.sent)}</td>
                <td className={`${td} text-right tabular-nums`}>{formatNumber(r.replied)} <span className="text-xs text-slate-500">{pct(r.replied, r.sent)}</span></td>
                <td className={`${td} text-right tabular-nums`}>{formatNumber(r.bought)}</td>
                <td className={`${td} text-right tabular-nums`}>{formatNumber(r.converted)} <span className="text-xs text-slate-500">{pct(r.converted, r.sent)}</span></td>
                <td className={`${td} text-right whitespace-nowrap tabular-nums`}>{formatRupiah(r.revenue)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="bg-slate-50 font-medium">
            <td className={td}>Total</td>
            {(['created', 'sent', 'replied', 'bought', 'converted'] as const).map((k) => <td key={k} className={`${td} text-right tabular-nums`}>{formatNumber(sum(k))}</td>)}
            <td className={`${td} text-right whitespace-nowrap tabular-nums`}>{formatRupiah(sum('revenue'))}</td>
          </tr></tfoot>
        </DataTable>
      )}
      <p className="text-xs text-slate-500">Dihitung per tanggal kejadian: dibuat, dikirim, dibalas, atau ditutup "membeli" di periode ini. "Belanja ≤ 14 hr" = transaksi pertama pelanggan dalam 14 hari setelah pesan terkirim.</p>
    </div>
  );
}
