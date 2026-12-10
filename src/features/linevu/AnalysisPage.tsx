// Spec docs/fitur-linevu-import §8.2: one customer's skin analysis. Always shows the latest check (opening an older one
// redirects to the latest with ?banding=<older>); another date can be picked to compare with. Per metric: status and
// value before → after, photos side by side and a verdict judged on LineVu's status only. Admins may delete a check
// (rows first, then its photos); the customer stays.
import { useMemo } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ScanFace, Trash2, UserRound } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate } from '../../lib/format';
import { can } from '../../domain/permissions';
import { GRADE_LABEL, METRIC_LABEL, SEBUM_LEVEL_LABEL, SKIN_TYPE_LABEL, darkCircleLabel, fitzpatrickLabel } from '../../domain/skin-labels';
import { VERDICTS, byMeasured, verdict, verdictCounts, type Verdict } from '../../domain/skin-verdict';
import { METRICS, type Metric } from '../../pdf/types';
import { Badge, EmptyState, Notice, PageHeader, Skeleton, type Tone } from '../../components/ui';
import { useToast } from '../../components/toast';
import { useAuth } from '../auth/AuthProvider';
import { useAnalyses, useSignedUrls } from '../customers/data';
import { groupBySubject, metricOf, type AnalysisRow } from '../customers/skin';

const SELECT = `id, measured_at, created_at, customer_id, linevu_name, linevu_birth_date, linevu_gender, skin_age, skin_type,
  redness_level, acne_level, moisture_total, moisture_t_zone, moisture_u_zone, skin_tone_level, dark_circle_level,
  skin_metrics(metric, avg_value, age_group_avg, grade, level, photo_path, skin_metric_zones(zone_code, value, age_group_value, skin_tone_index))`;

const VERDICT_TONE: Record<Verdict, Tone> = { membaik: 'success', memburuk: 'danger', tetap: 'neutral', berubah: 'info' };

function useAnalysis(id: string) {
  return useQuery({
    queryKey: ['analysis', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('skin_analyses').select(SELECT).eq('id', id).maybeSingle();
      if (error) throw error;
      return data as unknown as AnalysisRow | null;
    },
  });
}

function useCustomerName(id: string | null | undefined) {
  return useQuery({
    queryKey: ['customer_name', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('customers').select('display_name').eq('id', id!).maybeSingle();
      if (error) throw error;
      return data?.display_name ?? null;
    },
  });
}

const statusText = (m: Metric, a: AnalysisRow | undefined) => {
  const r = a && metricOf(a, m);
  if (!r) return '—';
  if (m === 'sebum') return r.level ? `${r.level} · ${SEBUM_LEVEL_LABEL[r.level - 1]}` : '—';
  return r.grade ? GRADE_LABEL[r.grade] : '—';
};

export function AnalysisPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const opened = useAnalysis(id);
  const cid = opened.data?.customer_id ?? null;
  const all = useAnalyses(cid ?? '');
  const name = useCustomerName(cid);

  // a shared number can hold several people: the latest check is per person (same grouping as the customer profile)
  const { subjects, list } = useMemo(() => {
    if (!opened.data) return { subjects: [], list: [] as AnalysisRow[] };
    const rows = cid ? all.data ?? [] : [opened.data];
    const subjects = groupBySubject(rows);
    const mine = subjects.find((s) => s.analyses.some((a) => a.id === id));
    return { subjects, list: mine ? [...mine.analyses].sort(byMeasured) : [] };
  }, [opened.data, all.data, cid, id]);

  if (opened.isLoading || (cid && all.isLoading)) return <div className="space-y-3"><Skeleton className="h-8 w-64" /><Skeleton className="h-40 w-full" /></div>;
  if (opened.error || all.error) return <Notice tone="danger">Gagal memuat: {((opened.error ?? all.error) as Error).message}</Notice>;
  if (!opened.data || !list.length) {
    return <EmptyState icon={ScanFace} title="Pemeriksaan tidak ditemukan" description="Mungkin sudah dihapus."
      action={<Link to="/analisis-kulit" className="btn-ghost">Ke daftar analisis kulit</Link>} />;
  }

  const latest = list[list.length - 1];
  if (latest.id !== id) return <Navigate replace to={`/analisis-kulit/${latest.id}?banding=${id}`} />;
  const others = list.slice(0, -1).reverse(); // newest first
  // no ?banding → compare with the check before; "?banding=" (empty) = no comparison
  const bandingId = params.has('banding') ? params.get('banding') : others[0]?.id;
  const before = others.find((a) => a.id === bandingId);
  const setBanding = (v: string) => setParams(new URLSearchParams({ banding: v }), { replace: true });

  return (
    <Detail key={latest.id} latest={latest} before={before} others={others} count={list.length}
      title={name.data ?? latest.linevu_name} customerId={cid} onBanding={setBanding}
      otherPeople={subjects.filter((s) => !s.analyses.some((a) => a.id === id))} />
  );
}

function Detail({ latest, before, others, count, title, customerId, onBanding, otherPeople }: {
  latest: AnalysisRow; before: AnalysisRow | undefined; others: AnalysisRow[]; count: number; title: string;
  customerId: string | null; onBanding: (id: string) => void; otherPeople: ReturnType<typeof groupBySubject>;
}) {
  const { profile } = useAuth();
  const paths = [latest, before].flatMap((a) => a?.skin_metrics.map((m) => m.photo_path) ?? []).filter((p): p is string => !!p);
  const urls = useSignedUrls([...new Set(paths)].sort());
  const verdicts = before ? METRICS.map((m) => verdict(m, metricOf(before, m), metricOf(latest, m))) : [];
  const counts = verdictCounts(verdicts);
  const cols = before ? [before, latest] : [latest];

  return (
    <div className="space-y-4">
      <PageHeader icon={ScanFace} title={title}
        description={`Pemeriksaan terakhir ${formatDate(latest.measured_at)} · ${count}× pemeriksaan`}
        actions={customerId && (
          <Link to={`/pelanggan/${customerId}?tab=kulit`} className="btn-ghost"><UserRound className="size-4" aria-hidden />Profil pelanggan</Link>
        )} />

      {otherPeople.length > 0 && (
        <Notice>
          Nomor ini juga dipakai oleh:{' '}
          {otherPeople.map((s, i) => (
            <span key={s.key}>{i > 0 && ', '}<Link className="font-medium underline" to={`/analisis-kulit/${s.analyses[s.analyses.length - 1].id}`}>{s.name}</Link> ({s.analyses.length}×)</span>
          ))}
        </Notice>
      )}

      <section className="card flex flex-wrap items-end gap-3">
        {others.length > 0 ? (
          <label className="block min-w-60">
            <span className="label">Bandingkan dengan</span>
            <select className="input" value={before?.id ?? ''} onChange={(e) => onBanding(e.target.value)}>
              <option value="">Tanpa pembanding</option>
              {others.map((a) => <option key={a.id} value={a.id}>{formatDate(a.measured_at)}</option>)}
            </select>
          </label>
        ) : <p className="text-sm text-slate-600">Baru satu pemeriksaan; perbandingan muncul setelah pemeriksaan berikutnya.</p>}
        {before && (
          <p className="flex flex-wrap gap-1.5 text-sm" aria-label="Ringkasan perbandingan">
            {VERDICTS.map((v) => <Badge key={v} tone={VERDICT_TONE[v]}>{counts[v]} {v}</Badge>)}
          </p>
        )}
        {can(profile?.role, 'linevu.delete') && (
          <div className="ml-auto flex flex-wrap gap-2">
            {/* the latest gone → the one before becomes the latest (or back to the list); a comparison gone → no comparison */}
            {cols.map((a) => <DeleteButton key={a.id} analysis={a} customerId={customerId}
              then={a.id !== latest.id ? `/analisis-kulit/${latest.id}?banding=` : others[0] ? `/analisis-kulit/${others[0].id}` : '/analisis-kulit'} />)}
          </div>
        )}
      </section>

      <section className="card overflow-x-auto">
        <h2 className="mb-2 font-semibold">Hasil total</h2>
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr><th className="py-1 pr-4 font-medium">Bagian</th>{cols.map((a) => <th key={a.id} className="py-1 pr-4 font-medium whitespace-nowrap">{formatDate(a.measured_at)}</th>)}</tr>
          </thead>
          <tbody>
            {([
              ['Usia kulit', (a) => a.skin_age ?? '—'],
              ['Tipe kulit', (a) => (a.skin_type ? SKIN_TYPE_LABEL[a.skin_type] : '—')],
              ['Kemerahan (1–5)', (a) => a.redness_level ?? '—'],
              ['Jerawat (1–5)', (a) => a.acne_level ?? '—'],
              ['Kelembapan total', (a) => (a.moisture_total == null ? '—' : `${a.moisture_total}%`)],
              ['Kelembapan T-zone / U-zone', (a) => `${a.moisture_t_zone ?? '—'}% / ${a.moisture_u_zone ?? '—'}%`],
              ['Warna kulit (Fitzpatrick)', (a) => fitzpatrickLabel(a.skin_tone_level)],
              ['Lingkar hitam', (a) => darkCircleLabel(a.dark_circle_level)],
            ] as [string, (a: AnalysisRow) => string | number][]).map(([label, get]) => (
              <tr key={label} className="border-t border-slate-100">
                <th scope="row" className="py-1.5 pr-4 text-left font-normal text-slate-600">{label}</th>
                {cols.map((a) => <td key={a.id} className="py-1.5 pr-4 tabular-nums">{get(a)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {METRICS.map((m, i) => <MetricCard key={m} metric={m} latest={latest} before={before} verdict={verdicts[i]} urls={urls.data} />)}
      </div>
    </div>
  );
}

function MetricCard({ metric, latest, before, verdict: v, urls }: {
  metric: Metric; latest: AnalysisRow; before: AnalysisRow | undefined; verdict: Verdict | undefined; urls: Record<string, string | null> | undefined;
}) {
  const value = (a: AnalysisRow) => metricOf(a, metric)?.avg_value ?? '—';
  const photo = (a: AnalysisRow) => {
    const p = metricOf(a, metric)?.photo_path;
    const url = p ? urls?.[p] : undefined;
    return (
      <figure key={a.id} className="min-w-0 space-y-1">
        {url ? <img src={url} loading="lazy" alt={`${METRIC_LABEL[metric]}, ${formatDate(a.measured_at)}`}
          className="aspect-[3/4] w-full rounded-lg border border-slate-200 bg-slate-50 object-contain" />
          : <div className="flex aspect-[3/4] items-center justify-center rounded-lg bg-slate-100 text-sm text-slate-500">{p ? 'Memuat foto…' : 'Tidak ada foto'}</div>}
        <figcaption className="text-xs text-slate-500">{formatDate(a.measured_at)}</figcaption>
      </figure>
    );
  };
  return (
    <article className="card space-y-3" aria-label={METRIC_LABEL[metric]}>
      <header className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{METRIC_LABEL[metric]}</h3>
        {v && <Badge tone={VERDICT_TONE[v]}>{v}</Badge>}
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-slate-500">Status</dt>
        <dd className="flex flex-wrap items-center gap-1.5">
          {before && <>{statusText(metric, before)}<ArrowRight className="size-3.5 text-slate-400" aria-label="menjadi" /></>}
          <span className="font-medium">{statusText(metric, latest)}</span>
        </dd>
        <dt className="text-slate-500">Rata-rata</dt>
        <dd className="flex flex-wrap items-center gap-1.5 tabular-nums">
          {before && <>{value(before)}<ArrowRight className="size-3.5 text-slate-400" aria-label="menjadi" /></>}
          <span className="font-medium">{value(latest)}</span>
        </dd>
      </dl>
      <div className={`grid gap-3 ${before ? 'grid-cols-2' : 'max-w-xs'}`}>
        {before && photo(before)}
        {photo(latest)}
      </div>
    </article>
  );
}

function DeleteButton({ analysis, customerId, then }: { analysis: AnalysisRow; customerId: string | null; then: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const del = useMutation({
    mutationFn: async () => {
      const { data: paths, error } = await supabase.rpc('delete_skin_analysis', { p_id: analysis.id });
      if (error) throw error;
      // rows are gone (one transaction); the photos follow. A failure here leaves files without rows, never the reverse.
      if (paths?.length) {
        const { error: e } = await supabase.storage.from('skin-photos').remove(paths);
        if (e) return { ok: false, msg: `Pemeriksaan dihapus, tetapi fotonya gagal dihapus: ${e.message}` };
      }
      return { ok: true, msg: 'Pemeriksaan dan fotonya dihapus.' };
    },
    onSuccess: ({ ok, msg }) => {
      toast(msg, ok ? undefined : 'error');
      qc.removeQueries({ queryKey: ['analysis', analysis.id] });
      for (const key of [['analyses', customerId ?? ''], ['skin_analysis_list'], ['customer', customerId], ['customer_by_phone']]) {
        void qc.invalidateQueries({ queryKey: key });
      }
      navigate(then, { replace: true });
    },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  return (
    <button className="btn-ghost btn-sm text-red-700" disabled={del.isPending}
      onClick={() => window.confirm(`Hapus pemeriksaan ${formatDate(analysis.measured_at)} beserta fotonya? Data pelanggan tetap ada. Tindakan ini tidak bisa dibatalkan.`) && del.mutate()}>
      <Trash2 className="size-3.5" aria-hidden />Hapus {formatDate(analysis.measured_at)}
    </button>
  );
}
