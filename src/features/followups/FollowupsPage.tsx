// FR-F5: all follow-ups with filters (status, planned date, BA). Default: still planned, most urgent first.
// New store sales create follow-ups automatically (rules marked "otomatis"); "Tambah follow up" adds one by hand.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CalendarPlus, MessageCircle, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Avatar, EmptyState, Notice, PageHeader, Sheet } from '../../components/ui';
import { can } from '../../domain/permissions';
import { useAuth } from '../auth/AuthProvider';
import { useAnalyses } from '../customers/SkinTab';
import { badMetrics } from '../customers/skin';
import { latestCheck } from '../customers/data';
import { formatNumber } from '../../lib/format';
import { FOLLOWUP_STATUS_LABEL } from '../../domain/labels';
import { FOLLOWUP_COLUMNS, FollowupCard, FollowupForm, useAttribution, useStaffNames, type Followup } from './Followups';

const LIMIT = 100;

export function FollowupsPage() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); v ? n.set(k, v) : n.delete(k); setParams(n, { replace: true }); };
  const status = params.get('status') ?? 'planned';
  const staff = useStaffNames();
  const { profile } = useAuth();
  const [adding, setAdding] = useState(false);
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

  const list = useQuery({
    queryKey: ['followups', 'list', status, get('dari'), get('sampai'), get('ba')],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = supabase.from('followups').select(FOLLOWUP_COLUMNS, { count: 'exact' });
      if (status !== 'all') q = q.eq('status', status);
      if (get('dari')) q = q.gte('planned_date', get('dari'));
      if (get('sampai')) q = q.lte('planned_date', get('sampai'));
      if (get('ba')) q = q.or(`created_by.eq.${get('ba')},assigned_to.eq.${get('ba')}`);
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
    <div className="space-y-3">
      <PageHeader icon={MessageCircle} title="Follow Up"
        description="Setiap penjualan baru di toko otomatis mendapat follow up (H+7, atur di Pengaturan → Aturan). WhatsApp dibuka di perangkat Anda; tekan kirim sendiri lalu tandai terkirim."
        actions={can(profile?.role, 'serve') && <button className="btn-primary" onClick={() => setAdding(true)}><CalendarPlus className="size-4" aria-hidden />Tambah follow up</button>} />
      {adding && <AddSheet onClose={() => setAdding(false)} />}
      <div className="card grid gap-3 sm:grid-cols-4">
        <label className="block"><span className="label">Status</span>
          <select className="input" value={status} onChange={(e) => set('status', e.target.value)}>
            {Object.entries(FOLLOWUP_STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            <option value="all">Semua</option>
          </select></label>
        <label className="block"><span className="label">Rencana dari</span><input className="input" type="date" value={get('dari')} onChange={(e) => set('dari', e.target.value)} /></label>
        <label className="block"><span className="label">sampai</span><input className="input" type="date" value={get('sampai')} onChange={(e) => set('sampai', e.target.value)} /></label>
        <label className="block"><span className="label">BA</span>
          <select className="input" value={get('ba')} onChange={(e) => set('ba', e.target.value)}>
            <option value="">Semua</option>
            {Object.entries(staff.data ?? {}).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
      </div>
      {list.error && <Notice tone="danger">{(list.error as Error).message}</Notice>}
      {list.data && <p className="text-sm text-slate-600">{formatNumber(list.data.count)} follow up{list.data.count > LIMIT ? ` (menampilkan ${LIMIT} pertama)` : ''}</p>}
      {list.data?.rows.length === 0 && <EmptyState icon={MessageCircle} title="Tidak ada follow up" description="Tidak ada follow up dengan filter ini. Tekan Tambah follow up untuk membuat secara manual." />}
      <ul className={`grid grid-cols-1 items-start gap-3 xl:grid-cols-2 ${list.isFetching ? 'opacity-70' : ''}`}>
        {list.data?.rows.map((f) => <FollowupCard key={f.id} f={f} customer={list.data!.customers[f.customer_id]} showCustomer today={today} attribution={attr.data?.[f.id]} />)}
      </ul>
    </div>
  );
}

/** Manual follow-up for any store customer: pick the customer, then the usual form. */
function AddSheet({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<{ id: string; name: string; do_not_contact: boolean } | null>(null);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const hits = useQuery({
    queryKey: ['followup_pick', term],
    enabled: term.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('customer_search', { p_q: term, p_segment: 'store', p_limit: 8 });
      if (error) throw error;
      return data as { id: string; display_name: string; phone: string | null; do_not_contact: boolean }[];
    },
  });
  const analyses = useAnalyses(picked?.id ?? '');
  const last = picked ? analyses.data?.[analyses.data.length - 1] : undefined;
  const lastCheck = last ? { measured_at: last.measured_at, skin_type: last.skin_type, moisture_total: last.moisture_total, bad: badMetrics(last) } : null;
  return (
    <Sheet open onClose={onClose} title={picked ? `Follow up · ${picked.name}` : 'Tambah follow up'}>
      {!picked ? (
        <div className="space-y-2">
          <label className="label" htmlFor="fu-search">Cari pelanggan</label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <input id="fu-search" className="input pl-9" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nama atau nomor HP…" />
          </div>
          <ul className="divide-y divide-slate-100">
            {hits.data?.map((h) => (
              <li key={h.id}>
                <button className="flex w-full cursor-pointer items-center gap-3 py-2 text-left hover:bg-slate-50" onClick={() => setPicked({ id: h.id, name: h.display_name, do_not_contact: h.do_not_contact })}>
                  <Avatar name={h.display_name} size="sm" />
                  <span className="min-w-0"><span className="block truncate font-medium">{h.display_name}</span><span className="block text-xs text-slate-500">{h.phone ?? 'Tanpa HP'}</span></span>
                </button>
              </li>
            ))}
            {term.length >= 2 && hits.data?.length === 0 && <li className="py-2 text-sm text-slate-500">Tidak ditemukan.</li>}
          </ul>
        </div>
      ) : (
        <FollowupForm customer={picked} lastCheck={lastCheck} check={latestCheck(analyses.data)} onDone={onClose} />
      )}
    </Sheet>
  );
}
