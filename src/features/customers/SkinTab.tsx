// §6.6 "Analisis Kulit": timeline, progress charts (≥ 2 checks), two-date comparison with photos side by side.
// Values are shown neutrally (Δ = later − earlier); LineVu's own grade says whether a value is good or bad.
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { supabase } from '../../lib/supabase';
import { formatDate } from '../../lib/format';
import { GRADE_LABEL, METRIC_LABEL, SEBUM_LEVEL_LABEL, SKIN_TYPE_LABEL } from '../../lib/skin-labels';
import { METRICS, type Metric } from '../../pdf/types';
import { ageOn, badMetrics, compareMetric, groupBySubject, metricOf, metricSeries, trendSeries, type AnalysisRow } from './skin';

export function useAnalyses(customerId: string) {
  return useQuery({
    queryKey: ['analyses', customerId],
    queryFn: async () => {
      const { data, error } = await supabase.from('skin_analyses')
        .select(`id, measured_at, linevu_name, linevu_birth_date, linevu_gender, skin_age, skin_type, redness_level, acne_level,
                 moisture_total, moisture_t_zone, moisture_u_zone, skin_tone_level, dark_circle_level,
                 skin_metrics(metric, avg_value, age_group_avg, grade, level, photo_path,
                   skin_metric_zones(zone_code, value, age_group_value, skin_tone_index))`)
        .eq('customer_id', customerId).order('measured_at');
      if (error) throw error;
      return data as unknown as AnalysisRow[];
    },
  });
}

/** Signed URLs (≤ 10 minutes, PRD §7.3) for private photos. */
function useSignedUrls(paths: string[]) {
  return useQuery({
    queryKey: ['signed', paths],
    enabled: paths.length > 0,
    staleTime: 8 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from('skin-photos').createSignedUrls(paths, 600);
      if (error) throw error;
      return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path!, d.signedUrl]));
    },
  });
}

const shortDate = (iso: string) => new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: '2-digit' }).format(new Date(iso));
const COLORS = ['#82663f', '#0f766e', '#7c3aed', '#c2410c'];
const deltaText = (d: number | null) => (d === null ? '—' : d > 0 ? `+${d}` : String(d));

export function SkinTab({ customerId }: { customerId: string }) {
  const q = useAnalyses(customerId);
  const subjects = useMemo(() => groupBySubject(q.data ?? []), [q.data]);
  const [subjectKey, setSubjectKey] = useState<string | null>(null);
  const subject = subjects.find((s) => s.key === subjectKey) ?? subjects[0];

  if (q.isLoading) return <p className="text-slate-500">Memuat…</p>;
  if (q.error) return <p className="text-red-700">{(q.error as Error).message}</p>;
  if (!subject) return <p className="card text-slate-600">Belum ada analisis kulit LineVu untuk pelanggan ini.</p>;
  const list = subject.analyses;

  return (
    <div className="space-y-5">
      {subjects.length > 1 && (
        <div className="card space-y-2">
          <p className="text-sm text-slate-700">Nomor ini dipakai lebih dari satu orang. Grafik ditampilkan per orang:</p>
          <div className="flex flex-wrap gap-2">
            {subjects.map((s) => (
              <button key={s.key} onClick={() => setSubjectKey(s.key)}
                className={s.key === subject.key ? 'btn-primary' : 'btn-ghost'}>
                {s.name}{s.birthDate ? ` (lahir ${formatDate(s.birthDate)})` : ''} · {s.analyses.length}×
              </button>
            ))}
          </div>
        </div>
      )}

      <section className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr><th className="p-3">Tanggal</th><th className="p-3">Usia kulit</th><th className="p-3">Tipe</th><th className="p-3">Kelembapan (T / U)</th><th className="p-3">Perlu perhatian</th></tr>
          </thead>
          <tbody>
            {[...list].reverse().map((a) => (
              <tr key={a.id} className="border-t border-slate-100">
                <td className="p-3 whitespace-nowrap">{formatDate(a.measured_at)}</td>
                <td className="p-3">{a.skin_age ?? '—'}{ageOn(a.linevu_birth_date, a.measured_at) !== null && <span className="text-xs text-slate-500"> (usia {ageOn(a.linevu_birth_date, a.measured_at)})</span>}</td>
                <td className="p-3">{a.skin_type ? SKIN_TYPE_LABEL[a.skin_type] : '—'}</td>
                <td className="p-3 whitespace-nowrap">{a.moisture_total ?? '—'}% ({a.moisture_t_zone ?? '—'} / {a.moisture_u_zone ?? '—'})</td>
                <td className="p-3">{badMetrics(a).map((m) => METRIC_LABEL[m]).join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {list.length >= 2 ? <Charts analyses={list} /> : <p className="text-sm text-slate-600">Grafik perkembangan muncul setelah ada minimal 2 pengecekan.</p>}
      <Compare analyses={list} />
    </div>
  );
}

function Charts({ analyses }: { analyses: AnalysisRow[] }) {
  const [metric, setMetric] = useState<Metric>('pores');
  const trend = trendSeries(analyses);
  const series = metricSeries(analyses, metric);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="card space-y-2">
        <h3 className="font-semibold">Usia kulit & kelembapan</h3>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={trend} margin={{ left: -16, right: 8, top: 8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
            <XAxis dataKey="date" tickFormatter={shortDate} fontSize={12} />
            <YAxis fontSize={12} allowDecimals={false} />
            <Tooltip labelFormatter={(d) => formatDate(String(d))} />
            <Legend />
            <Line isAnimationActive={false} type="monotone" dataKey="skin_age" name="Usia kulit" stroke={COLORS[0]} strokeWidth={2} connectNulls />
            <Line isAnimationActive={false} type="monotone" dataKey="moisture_total" name="Kelembapan %" stroke={COLORS[1]} strokeWidth={2} connectNulls />
            <Line isAnimationActive={false} type="monotone" dataKey="moisture_t_zone" name="T-zone %" stroke={COLORS[2]} strokeDasharray="4 3" connectNulls />
            <Line isAnimationActive={false} type="monotone" dataKey="moisture_u_zone" name="U-zone %" stroke={COLORS[3]} strokeDasharray="4 3" connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </section>
      <section className="card space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Per metrik vs kelompok usia</h3>
          <select className="input w-auto" value={metric} onChange={(e) => setMetric(e.target.value as Metric)} aria-label="Pilih metrik">
            {METRICS.map((m) => <option key={m} value={m}>{METRIC_LABEL[m]}</option>)}
          </select>
        </div>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={series} margin={{ left: -16, right: 8, top: 8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
            <XAxis dataKey="date" tickFormatter={shortDate} fontSize={12} />
            <YAxis fontSize={12} allowDecimals={false} />
            <Tooltip labelFormatter={(d) => formatDate(String(d))} />
            <Legend />
            <Line isAnimationActive={false} type="monotone" dataKey="value" name="Pelanggan (Avg)" stroke={COLORS[0]} strokeWidth={2} connectNulls />
            <Line isAnimationActive={false} type="monotone" dataKey="age" name="Rata-rata kelompok usia" stroke="#a8a29e" strokeDasharray="5 4" connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </section>
    </div>
  );
}

function Compare({ analyses }: { analyses: AnalysisRow[] }) {
  const [aId, setA] = useState(analyses[0].id);
  const [bId, setB] = useState(analyses[analyses.length - 1].id);
  const [metric, setMetric] = useState<Metric>('pores');
  useEffect(() => { setA(analyses[0].id); setB(analyses[analyses.length - 1].id); }, [analyses]);
  const a = analyses.find((x) => x.id === aId) ?? analyses[0];
  const b = analyses.find((x) => x.id === bId) ?? analyses[analyses.length - 1];
  const single = a.id === b.id;
  const paths = [metricOf(a, metric)?.photo_path, metricOf(b, metric)?.photo_path].filter((p): p is string => !!p);
  const urls = useSignedUrls([...new Set(paths)]);
  const cmp = compareMetric(a, b, metric);
  const gradeText = (m: Metric, x: AnalysisRow) => {
    const r = metricOf(x, m);
    if (!r) return '—';
    return m === 'sebum' ? (r.level ? `${r.level} · ${SEBUM_LEVEL_LABEL[r.level - 1]}` : '—') : (r.grade ? GRADE_LABEL[r.grade] : '—');
  };
  const pick = (value: string, onChange: (v: string) => void, label: string) => (
    <label className="block"><span className="label">{label}</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {analyses.map((x) => <option key={x.id} value={x.id}>{formatDate(x.measured_at)}</option>)}
      </select>
    </label>
  );
  const photo = (x: AnalysisRow) => {
    const p = metricOf(x, metric)?.photo_path;
    const url = p ? urls.data?.[p] : undefined;
    return (
      <figure className="space-y-1">
        <figcaption className="text-sm font-medium">{formatDate(x.measured_at)} · {gradeText(metric, x)}</figcaption>
        {url ? <img src={url} alt={`${METRIC_LABEL[metric]} ${formatDate(x.measured_at)}`} className="max-h-[460px] w-full rounded-lg border border-slate-200 bg-slate-50 object-contain" />
          : <div className="flex h-[300px] items-center justify-center rounded-lg bg-slate-100 text-sm text-slate-500">{p ? 'Memuat foto…' : 'Tidak ada foto'}</div>}
      </figure>
    );
  };

  return (
    <section className="card space-y-4">
      <h3 className="font-semibold">{single ? 'Foto per metrik' : 'Pembanding dua tanggal'}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        {analyses.length > 1 && pick(aId, setA, 'Sebelum')}
        {analyses.length > 1 && pick(bId, setB, 'Sesudah')}
        <label className="block"><span className="label">Metrik</span>
          <select className="input" value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
            {METRICS.map((m) => <option key={m} value={m}>{METRIC_LABEL[m]}</option>)}
          </select>
        </label>
      </div>

      <div className={`grid gap-4 ${single ? 'max-w-sm' : 'max-w-4xl sm:grid-cols-2'}`}>
        {photo(a)}
        {!single && photo(b)}
      </div>

      {!single && (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <table className="text-sm">
            <caption className="mb-1 text-left font-medium">{METRIC_LABEL[metric]} per zona</caption>
            <thead className="text-left text-slate-600"><tr><th className="pr-4">Zona</th><th className="pr-4">Sebelum</th><th className="pr-4">Sesudah</th><th>Δ</th></tr></thead>
            <tbody>
              <tr className="font-medium"><td className="pr-4">Avg</td><td className="pr-4">{cmp.avg.a ?? '—'}</td><td className="pr-4">{cmp.avg.b ?? '—'}</td><td>{deltaText(cmp.avg.delta)}</td></tr>
              {cmp.zones.map((z) => <tr key={z.zone}><td className="pr-4">{z.zone}</td><td className="pr-4">{z.a ?? '—'}</td><td className="pr-4">{z.b ?? '—'}</td><td>{deltaText(z.delta)}</td></tr>)}
            </tbody>
          </table>
          <table className="text-sm">
            <caption className="mb-1 text-left font-medium">Semua metrik (Avg)</caption>
            <thead className="text-left text-slate-600"><tr><th className="pr-4">Metrik</th><th className="pr-4">Sebelum</th><th className="pr-4">Sesudah</th><th className="pr-4">Δ</th><th>Grade</th></tr></thead>
            <tbody>
              {METRICS.map((m) => {
                const c = compareMetric(a, b, m);
                return (
                  <tr key={m} className={m === metric ? 'bg-brand-50' : ''}>
                    <td className="pr-4"><button className="text-left hover:underline" onClick={() => setMetric(m)}>{METRIC_LABEL[m]}</button></td>
                    <td className="pr-4">{c.avg.a ?? '—'}</td><td className="pr-4">{c.avg.b ?? '—'}</td><td className="pr-4">{deltaText(c.avg.delta)}</td>
                    <td className="whitespace-nowrap">{gradeText(m, a)} → {gradeText(m, b)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
