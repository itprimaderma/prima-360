// FR-F5: all follow-ups with filters (status, planned date, BA). Default: still planned, most urgent first.
import { useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { MessageCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { EmptyState, Notice, PageHeader } from '../../components/ui';
import { formatNumber } from '../../lib/format';
import { FOLLOWUP_STATUS_LABEL } from '../../lib/labels';
import { FOLLOWUP_COLUMNS, FollowupCard, useAttribution, useStaffNames, type Followup } from './Followups';

const LIMIT = 100;

export function FollowupsPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); v ? n.set(k, v) : n.delete(k); setParams(n, { replace: true }); };
  const status = params.get('status') ?? 'planned';
  const staff = useStaffNames();
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

  const list = useQuery({
    queryKey: ['followups', 'list', status, get('dari'), get('sampai'), get('ba')],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = supabase.from('followups').select(FOLLOWUP_COLUMNS, { count: 'exact' });
      if (status !== 'all') q = q.eq('status', status);
      if (get('dari')) q = q.gte('planned_date', get('dari'));
      if (get('sampai')) q = q.lte('planned_date', get('sampai'));
      if (get('ba')) q = q.eq('created_by', get('ba'));
      const { data, error, count } = await q.order('planned_date', { ascending: status === 'planned' }).limit(LIMIT);
      if (error) throw error;
      const rows = data as unknown as Followup[];
      // names/phones through customer_directory: developers get masked numbers (FR-C2)
      const ids = [...new Set(rows.map((r) => r.customer_id))];
      const { data: cs } = ids.length
        ? await supabase.from('customer_directory').select('id, display_name, phone, do_not_contact').in('id', ids)
        : { data: [] };
      const customers = Object.fromEntries((cs ?? []).map((c) => [c.id, { id: c.id, name: c.display_name, phone: c.phone, do_not_contact: c.do_not_contact }]));
      return { rows, customers, count: count ?? 0 };
    },
  });

  const attr = useAttribution((list.data?.rows ?? []).filter((f) => f.sent_at).map((f) => f.id));

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader icon={MessageCircle} title="Follow Up"
        description="Buat follow up dari profil pelanggan. WhatsApp dibuka di perangkat Anda; tekan kirim sendiri lalu tandai terkirim." />
      <div className="card grid gap-3 sm:grid-cols-4">
        <label className="block"><span className="label">Status</span>
          <select className="input" value={status} onChange={(e) => set('status', e.target.value)}>
            {Object.entries(FOLLOWUP_STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            <option value="all">Semua</option>
          </select></label>
        <label className="block"><span className="label">Rencana dari</span><input className="input" type="date" value={get('dari')} onChange={(e) => set('dari', e.target.value)} /></label>
        <label className="block"><span className="label">sampai</span><input className="input" type="date" value={get('sampai')} onChange={(e) => set('sampai', e.target.value)} /></label>
        <label className="block"><span className="label">Dibuat oleh</span>
          <select className="input" value={get('ba')} onChange={(e) => set('ba', e.target.value)}>
            <option value="">Semua</option>
            {Object.entries(staff.data ?? {}).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
      </div>
      {list.error && <Notice tone="danger">{(list.error as Error).message}</Notice>}
      {list.data && <p className="text-sm text-slate-600">{formatNumber(list.data.count)} follow up{list.data.count > LIMIT ? ` (menampilkan ${LIMIT} pertama)` : ''}</p>}
      {list.data?.rows.length === 0 && <EmptyState icon={MessageCircle} title="Tidak ada follow up" description="Tidak ada follow up dengan filter ini. Buat follow up baru dari profil pelanggan." />}
      <ul className={`space-y-3 ${list.isFetching ? 'opacity-70' : ''}`}>
        {list.data?.rows.map((f) => <FollowupCard key={f.id} f={f} customer={list.data!.customers[f.customer_id]} showCustomer today={today} attribution={attr.data?.[f.id]} />)}
      </ul>
    </div>
  );
}
