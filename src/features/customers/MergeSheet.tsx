// FR-M3 (Sprint 3, C10): merge two customer records of the same person, with a side-by-side preview and undo.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, GitMerge, Search, Undo2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate, formatDateTime, formatRupiah, formatPhone } from '../../lib/format';
import { Avatar, Badge, Notice, Sheet, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';
import { useCustomerDetail, type Detail } from './data';

/** Which record should survive: a valid number first, then Jubelio data, then more orders. */
export function preferredKeeper(a: Detail, b: Detail): 'a' | 'b' {
  const score = (d: Detail) => (d.customer.phone_status === 'valid' ? 100 : 0) + (d.customer.has_jubelio ? 10 : 0) + Math.min(d.stats.all_orders, 9);
  return score(b) > score(a) ? 'b' : 'a';
}

export function MergeSheet({ firstId, secondId, onClose }: { firstId: string; secondId?: string; onClose: () => void }) {
  const [other, setOther] = useState<string | null>(secondId ?? null);
  const a = useCustomerDetail(firstId), b = useCustomerDetail(other);
  const [keep, setKeep] = useState<'a' | 'b'>('a');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => { if (a.data && b.data) setKeep(preferredKeeper(a.data, b.data)); }, [a.data, b.data]);

  const merge = useMutation({
    mutationFn: async () => {
      const into = keep === 'a' ? firstId : other!, from = keep === 'a' ? other! : firstId;
      const { data, error } = await supabase.rpc('merge_customers', { p_from: from, p_into: into });
      if (error) throw error;
      return data as { into: string; orders: number; analyses: number };
    },
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast(`Digabung: ${r.orders} order dan ${r.analyses} hasil LineVu dipindahkan`);
      onClose();
      navigate(`/pelanggan/${r.into}`);
    },
  });

  return (
    <Sheet open onClose={onClose} title="Gabungkan pelanggan"
      footer={other && a.data && b.data && (
        <button className="btn-primary w-full" disabled={merge.isPending} onClick={() => merge.mutate()}>
          <GitMerge className="size-4" aria-hidden />{merge.isPending ? 'Menggabungkan…' : 'Gabungkan'}
        </button>
      )}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">Untuk orang yang sama yang tercatat dua kali (mis. hasil LineVu tanpa nomor + kontak Jubelio). Semua order, hasil kulit, dan follow up pindah ke profil yang dipertahankan. Bisa dibatalkan.</p>
        {!other ? <PickOther exclude={firstId} onPick={setOther} /> : (
          <>
            <div className="grid grid-cols-2 gap-3">
              {(['a', 'b'] as const).map((k) => {
                const d = (k === 'a' ? a : b).data;
                return (
                  <button key={k} onClick={() => setKeep(k)} aria-pressed={keep === k}
                    className={`cursor-pointer rounded-xl border-2 p-3 text-left transition-colors ${keep === k ? 'border-navy-600 bg-navy-50' : 'border-slate-200 hover:border-slate-300'}`}>
                    {!d ? <Skeleton className="h-28 w-full" /> : <Summary d={d} />}
                    <div className={`mt-2 text-xs font-semibold ${keep === k ? 'text-navy-700' : 'text-slate-400'}`}>{keep === k ? 'Dipertahankan' : 'Digabung ke yang lain'}</div>
                  </button>
                );
              })}
            </div>
            {a.data && b.data && (
              <p className="flex items-center gap-2 text-sm">
                <span className="font-medium">{(keep === 'a' ? b : a).data!.customer.display_name}</span>
                <ArrowRight className="size-4 text-slate-400" aria-hidden />
                <span className="font-medium text-navy-700">{(keep === 'a' ? a : b).data!.customer.display_name}</span>
              </p>
            )}
            {!secondId && <button className="btn-ghost btn-sm" onClick={() => setOther(null)}>Pilih pelanggan lain</button>}
            {merge.error && <Notice tone="danger">{(merge.error as Error).message}</Notice>}
          </>
        )}
      </div>
    </Sheet>
  );
}

function Summary({ d }: { d: Detail }) {
  return (
    <div className="space-y-1.5 text-sm">
      <div className="flex items-center gap-2"><Avatar name={d.customer.display_name} size="sm" /><span className="min-w-0 truncate font-medium">{d.customer.display_name}</span></div>
      <div className="text-xs text-slate-500 tabular-nums">{formatPhone(d.customer.phone) ?? (d.customer.phone_status === 'masked' ? 'HP tersamar' : 'Tanpa HP')}</div>
      <div className="flex flex-wrap gap-1">
        {d.customer.has_jubelio && <Badge tone="info">Jubelio</Badge>}
        {d.customer.has_linevu && <Badge tone="violet">LineVu</Badge>}
        {d.stats.member_since && <Badge tone="navy">Member</Badge>}
      </div>
      <div className="text-xs text-slate-600">{d.stats.all_orders} order · {formatRupiah(d.stats.total_spend)}</div>
      {d.customer.birth_date && <div className="text-xs text-slate-600">Lahir {formatDate(d.customer.birth_date)}</div>}
    </div>
  );
}

function PickOther({ exclude, onPick }: { exclude: string; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const hits = useQuery({
    queryKey: ['merge_pick', term],
    enabled: term.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('customer_search', { p_q: term, p_segment: 'store', p_limit: 8 });
      if (error) throw error;
      return (data as { id: string; display_name: string; phone: string | null; phone_status: string; order_count: number }[]).filter((r) => r.id !== exclude);
    },
  });
  return (
    <div className="space-y-2">
      <label className="label" htmlFor="merge-search">Cari pelanggan yang sama orangnya</label>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <input id="merge-search" className="input pl-9" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nama atau nomor HP…" />
      </div>
      <ul className="divide-y divide-slate-100">
        {hits.data?.map((h) => (
          <li key={h.id}>
            <button className="flex w-full cursor-pointer items-center gap-3 py-2.5 text-left hover:bg-slate-50" onClick={() => onPick(h.id)}>
              <Avatar name={h.display_name} size="sm" />
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{h.display_name}</span>
                <span className="block text-xs text-slate-500">{formatPhone(h.phone) ?? (h.phone_status === 'masked' ? 'HP tersamar' : 'Tanpa HP')} · {h.order_count} order</span></span>
            </button>
          </li>
        ))}
        {term.length >= 2 && hits.data?.length === 0 && <li className="py-2 text-sm text-slate-500">Tidak ditemukan.</li>}
      </ul>
    </div>
  );
}

/** Merges into this customer that can still be undone. */
export function MergeHistory({ customerId, canUndo }: { customerId: string; canUndo: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const merges = useQuery({
    queryKey: ['merges', customerId],
    queryFn: async () => {
      const { data, error } = await supabase.from('customer_merges').select('id, merged_at, snapshot').eq('into_customer_id', customerId).is('undone_at', null).order('merged_at', { ascending: false });
      if (error) throw error;
      return data as { id: string; merged_at: string; snapshot: { from: { id: string; display_name: string } } }[];
    },
  });
  const undo = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc('unmerge_customers', { p_merge_id: id });
      if (error) throw error;
      return data as string;
    },
    onSuccess: (fromId) => { qc.invalidateQueries(); toast('Penggabungan dibatalkan'); navigate(`/pelanggan/${fromId}`); },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  if (!merges.data?.length) return null;
  return (
    <section className="card space-y-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><GitMerge className="size-4 text-slate-400" aria-hidden />Riwayat penggabungan</h2>
      <ul className="divide-y divide-slate-100 text-sm">
        {merges.data.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 py-2">
            <span><span className="font-medium">{m.snapshot.from.display_name}</span> digabung ke profil ini · {formatDateTime(m.merged_at)}</span>
            {canUndo && <button className="btn-ghost btn-sm" disabled={undo.isPending} onClick={() => window.confirm('Batalkan penggabungan ini?') && undo.mutate(m.id)}>
              <Undo2 className="size-3.5" aria-hidden />Batalkan</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
