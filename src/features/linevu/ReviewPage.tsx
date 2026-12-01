// FR-M1 / FR-L7: LineVu analyses not yet linked to a customer. The system only suggests; the BA decides (§6.4).
import { can } from '../../domain/permissions';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, GitMerge } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { EmptyState, Notice, PageHeader, Spinner } from '../../components/ui';
import { formatDate, formatDateTime } from '../../lib/format';
import { GENDER_LABEL } from '../../domain/skin-labels';
import { useAuth } from '../auth/AuthProvider';
import { CustomerLinker } from './CustomerLinker';
import type { Link } from './draft';

interface Pending {
  id: string; measured_at: string; linevu_name: string; linevu_gender: 'female' | 'male' | null;
  linevu_birth_date: string | null; skin_age: number | null; created_at: string;
}

export function ReviewPage() {
  const { profile } = useAuth();
  const canAct = can(profile?.role, 'serve');
  const queue = useQuery({
    queryKey: ['review_queue'],
    queryFn: async () => {
      const { data, error } = await supabase.from('skin_analyses')
        .select('id, measured_at, linevu_name, linevu_gender, linevu_birth_date, skin_age, created_at')
        .eq('link_status', 'unlinked').order('created_at');
      if (error) throw error;
      return data as Pending[];
    },
  });
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <PageHeader icon={GitMerge} title="Review Penggabungan"
        description="Hasil LineVu yang belum tertaut ke pelanggan. Sistem hanya mengusulkan kandidat; Anda yang memutuskan." />
      {queue.isLoading && <Spinner />}
      {queue.error && <Notice tone="danger">{(queue.error as Error).message}</Notice>}
      {queue.data?.length === 0 && <EmptyState icon={CheckCircle2} title="Tidak ada yang perlu ditinjau" description="Semua hasil LineVu sudah tertaut ke pelanggan." />}
      <ul className="space-y-3">
        {queue.data?.map((a) => (
          <li key={a.id} className="card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-medium">{a.linevu_name}</div>
                <div className="text-sm text-slate-600">
                  Diukur {formatDate(a.measured_at)}
                  {a.linevu_gender && ` · ${GENDER_LABEL[a.linevu_gender]}`}
                  {a.linevu_birth_date && ` · lahir ${formatDate(a.linevu_birth_date)}`}
                  {a.skin_age !== null && ` · usia kulit ${a.skin_age}`}
                  {' · '}diunggah {formatDateTime(a.created_at)}
                </div>
              </div>
              {canAct && <button className={open === a.id ? 'btn-ghost' : 'btn-primary'} onClick={() => setOpen(open === a.id ? null : a.id)}>
                {open === a.id ? 'Tutup' : 'Tinjau'}</button>}
            </div>
            {open === a.id && <LinkPanel analysis={a} onDone={() => setOpen(null)} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function LinkPanel({ analysis, onDone }: { analysis: Pending; onDone: () => void }) {
  const qc = useQueryClient();
  const [link, setLink] = useState<Link | undefined>(undefined);
  const save = useMutation({
    mutationFn: async (l: Exclude<Link, null>) => {
      const { error } = await supabase.rpc('link_skin_analysis', { p_analysis_id: analysis.id, p_link: l });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['review_queue'] }); qc.invalidateQueries({ queryKey: ['notifications'] }); onDone(); },
  });
  return (
    <div className="space-y-3 border-t border-slate-100 pt-3">
      <CustomerLinker linevuName={analysis.linevu_name} analysisId={analysis.id} onChange={setLink} />
      {save.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{(save.error as Error).message}</p>}
      <button className="btn-primary" disabled={!link || save.isPending} onClick={() => link && save.mutate(link)}>
        {save.isPending ? 'Menyimpan…' : link?.mode === 'new' ? 'Buat pelanggan baru & tautkan' : 'Setujui & tautkan'}
      </button>
    </div>
  );
}
