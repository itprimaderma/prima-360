// FR-L1/L2: every extracted value is editable; flagged fields (low confidence / failed checks) are amber,
// values the database would refuse are red. Focusing a section shows the matching PDF page.
import type { ReactNode } from 'react';
import { METRIC_PAGES } from '../../pdf/template';
import type { Metric } from '../../pdf/types';
import { DARK_CIRCLE_LABEL, GENDER_LABEL, GRADE_LABEL, METRIC_LABEL, SEBUM_LEVEL_LABEL, SKIN_TYPE_LABEL, fitzpatrickLabel } from '../../domain/skin-labels';
import { getAt, isSebum, setAt, type Draft, type Flags } from './draft';

/** Object URL and size of each metric's (compressed) photo. */
export type PhotoPreviews = Partial<Record<Metric, { url: string; kb: number }>>;

interface Props {
  draft: Draft;
  photos?: PhotoPreviews;
  flags: Flags;
  errors: Record<string, string>;
  onChange: (d: Draft, touchedPath: string) => void;
  onShowPage: (page: number) => void;
}

function Cell({ path, flags, errors, children }: { path: string; flags: Flags; errors: Record<string, string>; children: ReactNode }) {
  const err = errors[path], fl = flags[path];
  return (
    <div className={`rounded-md ${err ? 'ring-2 ring-red-400' : fl ? 'ring-2 ring-amber-400' : ''}`} title={err ?? fl?.join('; ')}>
      {children}
      {(err || fl) && <p className={`mt-0.5 text-xs ${err ? 'text-red-700' : 'text-amber-800'}`}>{err ?? fl!.join('; ')}</p>}
    </div>
  );
}

export function VerifyForm({ draft, flags, errors, onChange, onShowPage, photos = {} }: Props) {
  const set = (path: string, v: unknown) => onChange(setAt(draft, path, v), path);
  const num = (path: string, label: string, opts: { compact?: boolean } = {}) => (
    <Cell path={path} flags={flags} errors={errors}>
      <label className="block">
        {!opts.compact && <span className="label">{label}</span>}
        <input className={`input ${opts.compact ? 'min-h-9 px-2 text-center' : ''}`} inputMode="numeric" aria-label={label} name={path}
          value={getAt(draft, path) ?? ''}
          onChange={(e) => { const t = e.target.value.replace(/\D/g, ''); set(path, t === '' ? null : Number(t)); }} />
      </label>
    </Cell>
  );
  const select = (path: string, label: string, options: [string | number, string][], numeric = false) => (
    <Cell path={path} flags={flags} errors={errors}>
      <label className="block"><span className="label">{label}</span>
        <select className="input" name={path} value={getAt(draft, path) ?? ''}
          onChange={(e) => set(path, e.target.value === '' ? null : numeric ? Number(e.target.value) : e.target.value)}>
          <option value="">—</option>
          {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
    </Cell>
  );
  const scale = (n: number): [number, string][] => Array.from({ length: n }, (_, i) => [i + 1, String(i + 1)]);

  return (
    <div className="space-y-4">
      <section className="space-y-3" onFocusCapture={() => onShowPage(1)}>
        <h3 className="font-semibold">Identitas (halaman 1)</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Cell path="measured_at" flags={flags} errors={errors}>
            <label className="block"><span className="label">Tanggal ukur</span>
              <input type="date" className="input" name="measured_at" value={draft.measured_at ?? ''} onChange={(e) => set('measured_at', e.target.value || null)} /></label>
          </Cell>
          <Cell path="linevu_name" flags={flags} errors={errors}>
            <label className="block"><span className="label">Nama di LineVu</span>
              <input className="input" value={draft.linevu_name} onChange={(e) => set('linevu_name', e.target.value)} /></label>
          </Cell>
          {select('linevu_gender', 'Jenis kelamin', Object.entries(GENDER_LABEL))}
          <Cell path="linevu_birth_date" flags={flags} errors={errors}>
            <label className="block"><span className="label">Tanggal lahir</span>
              <input type="date" className="input" value={draft.linevu_birth_date ?? ''} onChange={(e) => set('linevu_birth_date', e.target.value || null)} /></label>
          </Cell>
        </div>
      </section>

      <section className="space-y-3" onFocusCapture={() => onShowPage(2)}>
        <h3 className="font-semibold">Hasil total (halaman 2–3)</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {num('skin_age', 'Usia kulit')}
          {select('redness_level', 'Kemerahan (1–5)', scale(5), true)}
          {select('acne_level', 'Jerawat (1–5)', scale(5), true)}
          {select('skin_type', 'Tipe kulit', Object.entries(SKIN_TYPE_LABEL))}
          {num('moisture_total', 'Kelembapan total (%)')}
          {num('moisture_t_zone', 'Kelembapan T-zone (%)')}
          {num('moisture_u_zone', 'Kelembapan U-zone (%)')}
          <div onFocusCapture={(e) => { e.stopPropagation(); onShowPage(3); }}>{select('skin_tone_level', 'Warna kulit (Fitzpatrick)', [6, 5, 4, 3, 2, 1].map((n): [number, string] => [n, fitzpatrickLabel(n)]), true)}</div>
          <div onFocusCapture={(e) => { e.stopPropagation(); onShowPage(13); }}>{select('dark_circle_level', 'Lingkar hitam', DARK_CIRCLE_LABEL.map((t, i): [number, string] => [i + 1, t]), true)}</div>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="font-semibold">Metrik (halaman 4–14)</h3>
        {METRIC_PAGES.map((mp) => <MetricBlock key={mp.metric} metric={mp.metric} page={mp.page} photo={photos[mp.metric]}
          draft={draft} flags={flags} errors={errors} num={num} select={select} onShowPage={onShowPage} />)}
      </section>
    </div>
  );
}

function MetricBlock({ metric, page, photo, flags, errors, num, select, onShowPage }: {
  metric: Metric; page: number; photo?: { url: string; kb: number }; draft: Draft; flags: Flags; errors: Record<string, string>;
  num: (path: string, label: string, opts?: { compact?: boolean }) => ReactNode;
  select: (path: string, label: string, options: [string | number, string][], numeric?: boolean) => ReactNode;
  onShowPage: (p: number) => void;
}) {
  const base = `metrics.${metric}`;
  const flagged = Object.keys({ ...flags, ...errors }).filter((k) => k.startsWith(base + '.')).length;
  return (
    // sections with flagged values start open; only a click by the BA moves the preview (not the initial open)
    <details className="rounded-lg border border-slate-200 bg-white" open={flagged > 0} onFocusCapture={() => onShowPage(page)}>
      <summary className="flex min-h-11 cursor-pointer items-center justify-between px-3 font-medium" onClick={() => onShowPage(page)}>
        <span>{METRIC_LABEL[metric]} <span className="text-sm font-normal text-slate-500">· hal. {page}</span></span>
        {flagged > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{flagged} perlu dicek</span>}
      </summary>
      <div className="flex flex-wrap items-start gap-3 border-t border-slate-100 p-3">
        {photo && (
          <figure className="w-28 shrink-0 space-y-0.5">
            <img src={photo.url} alt={`Foto ${METRIC_LABEL[metric]}`} className="aspect-[3/4] w-full rounded-md border border-slate-200 bg-slate-50 object-contain" />
            <figcaption className="text-xs text-slate-500 tabular-nums">foto {photo.kb} KB</figcaption>
          </figure>
        )}
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
          {num(`${base}.avg_value`, 'Rata-rata (Avg)')}
          {num(`${base}.age_group_avg`, 'Avg kelompok usia')}
          {isSebum(metric)
            ? select(`${base}.level`, 'Level sebum', SEBUM_LEVEL_LABEL.map((l, i) => [i + 1, `${i + 1} · ${l}`]), true)
            : select(`${base}.grade`, 'Grade', Object.entries(GRADE_LABEL))}
        </div>
      </div>
    </details>
  );
}
