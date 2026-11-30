// Sprint 2 (A4): everything that happened with a customer, newest first — purchases, skin checks, follow-ups.
import { useQuery } from '@tanstack/react-query';
import { History, MessageCircle, ScanFace, ShoppingBag } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDateTime, formatRupiah } from '../../lib/format';
import { CHANNEL_LABEL, FOLLOWUP_STATUS_LABEL, orderStatusLabel } from '../../lib/labels';
import { METRIC_LABEL, SKIN_TYPE_LABEL } from '../../lib/skin-labels';
import type { Channel } from '../../lib/jubelio-map';
import type { Metric, SkinType } from '../../pdf/types';
import { Badge, EmptyState, Notice, Skeleton } from '../../components/ui';
import { KIND_LABEL, type FollowupKind } from '../followups/Followups';

type Event =
  | { type: 'order'; at: string; id: string; channel: Channel; status: string; total: number; order_no: string; salesman: string | null; items: string[] | null }
  | { type: 'skin'; at: string; id: string; skin_type: SkinType | null; skin_age: number | null; moisture: number | null; bad: Metric[] | null }
  | { type: 'followup'; at: string; id: string; status: keyof typeof FOLLOWUP_STATUS_LABEL; kind: FollowupKind; planned_date: string; product: string | null; outcome: string | null };

const ICON = {
  order: { I: ShoppingBag, cls: 'bg-emerald-50 text-emerald-700' },
  skin: { I: ScanFace, cls: 'bg-violet-50 text-violet-700' },
  followup: { I: MessageCircle, cls: 'bg-navy-50 text-navy-600' },
} as const;

export function TimelineTab({ customerId }: { customerId: string }) {
  const q = useQuery({
    queryKey: ['timeline', customerId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('customer_timeline', { p_id: customerId, p_limit: 100 });
      if (error) throw error;
      return data as Event[];
    },
  });
  if (q.isLoading) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 w-full" />)}</div>;
  if (q.error) return <Notice tone="danger">{(q.error as Error).message}</Notice>;
  if (!q.data?.length) return <EmptyState icon={History} title="Belum ada riwayat" description="Transaksi, cek kulit, dan follow up akan tampil berurutan di sini." />;

  return (
    <ol className="relative max-w-3xl space-y-4 border-l border-slate-200 pl-6">
      {q.data.map((e) => {
        const { I, cls } = ICON[e.type];
        return (
          <li key={`${e.type}-${e.id}`} className="relative">
            <span className={`absolute top-1 -left-[39px] flex size-7 items-center justify-center rounded-full ring-4 ring-slate-50 ${cls}`}><I className="size-3.5" aria-hidden /></span>
            <div className="card p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="font-medium">
                  {e.type === 'order' && <>Belanja di {CHANNEL_LABEL[e.channel]} {e.status !== 'COMPLETED' && <Badge>{orderStatusLabel(e.status)}</Badge>}</>}
                  {e.type === 'skin' && <>Cek kulit LineVu</>}
                  {e.type === 'followup' && <>Follow up {e.kind !== 'manual' && <Badge tone="navy">{KIND_LABEL[e.kind]}</Badge>} <Badge>{FOLLOWUP_STATUS_LABEL[e.status]}</Badge></>}
                </div>
                <time className="text-xs text-slate-500">{formatDateTime(e.at)}</time>
              </div>
              <div className="mt-1 text-sm text-slate-600">
                {e.type === 'order' && <>
                  <span className="font-medium text-slate-800 tabular-nums">{formatRupiah(e.total)}</span>{e.salesman && ` · dilayani ${e.salesman}`}
                  {e.items?.length ? <span className="block">{e.items.slice(0, 4).join(', ')}{e.items.length > 4 ? ` +${e.items.length - 4}` : ''}</span> : null}
                </>}
                {e.type === 'skin' && <>
                  {[e.skin_type && SKIN_TYPE_LABEL[e.skin_type], e.skin_age !== null && `usia kulit ${e.skin_age}`, e.moisture !== null && `kelembapan ${e.moisture}%`].filter(Boolean).join(' · ')}
                  {e.bad?.length ? <span className="block">Perlu perhatian: {e.bad.map((m) => METRIC_LABEL[m]).join(', ')}</span> : null}
                </>}
                {e.type === 'followup' && <>{e.product ?? 'Tanpa produk'}{e.outcome && <span className="block">Hasil: {e.outcome}</span>}</>}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
