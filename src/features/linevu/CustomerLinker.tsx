// §6.3 step 6 / FR-M1/M2: BA types the phone number (or searches by name), sees candidates with a strength label,
// and picks the right customer, a new LineVu-only customer, or (on upload) "decide later" (review queue).
import { useDeferredValue, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { normalizePhone } from '../../lib/phone';
import { formatDate, formatPhone } from '../../lib/format';
import type { Link } from './draft';

interface Candidate {
  customer_id: string; display_name: string; phone: string | null; phone_status: string; has_jubelio: boolean;
  has_linevu: boolean; score: number; strength: 'strong' | 'check' | 'weak'; reason: string; order_count: number; last_order_at: string | null;
}

const STRENGTH = {
  strong: { label: 'Kuat', cls: 'bg-emerald-100 text-emerald-800', hint: 'Nomor HP sama dan nama mirip' },
  check: { label: 'Perlu dicek', cls: 'bg-amber-100 text-amber-800', hint: 'Nomor HP sama tetapi nama berbeda (mungkin anggota keluarga)' },
  weak: { label: 'Lemah', cls: 'bg-slate-200 text-slate-700', hint: 'Hanya nama yang mirip' },
} as const;

type Choice = { kind: 'existing'; c: Candidate } | { kind: 'new' } | { kind: 'later' } | null;

export function CustomerLinker({ linevuName, analysisId, allowLater, onChange }: {
  linevuName: string;
  /** set on the review page: excludes rejected candidates and enables "Bukan orang ini" */
  analysisId?: string;
  allowLater?: boolean;
  /** undefined = nothing chosen yet; null = save without linking */
  onChange: (link: Link | undefined) => void;
}) {
  const qc = useQueryClient();
  const [phoneText, setPhoneText] = useState('');
  const [name, setName] = useState(linevuName);
  const [newName, setNewName] = useState(linevuName);
  const [choice, setChoice] = useState<Choice>(null);
  const phone = normalizePhone(phoneText);
  const query = useDeferredValue({ name, phone: phone.normalized });

  useEffect(() => { setName(linevuName); setNewName(linevuName); }, [linevuName]);

  const cands = useQuery({
    queryKey: ['skin_candidates', query.name, query.phone, analysisId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('skin_match_candidates', { p_name: query.name ?? undefined, p_phone: query.phone ?? undefined, p_analysis_id: analysisId ?? undefined });
      if (error) throw error;
      return data as Candidate[];
    },
    enabled: query.name.trim().length >= 3 || !!query.phone,
  });

  // report the current choice upwards
  useEffect(() => {
    if (!choice) return onChange(undefined);
    if (choice.kind === 'later') return onChange(null);
    if (choice.kind === 'new') return onChange({ mode: 'new', display_name: newName.trim(), phone_normalized: phone.normalized });
    onChange({ mode: 'existing', customer_id: choice.c.customer_id, score: choice.c.score, reason: choice.c.reason });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice, newName, phone.normalized]);

  const reject = async (c: Candidate) => {
    if (!analysisId) return;
    const { error } = await supabase.rpc('reject_skin_candidate', { p_analysis_id: analysisId, p_customer_id: c.customer_id, p_score: c.score });
    if (error) return alert(error.message);
    if (choice?.kind === 'existing' && choice.c.customer_id === c.customer_id) setChoice(null);
    qc.invalidateQueries({ queryKey: ['skin_candidates'] });
  };

  const phoneTaken = !!phone.normalized && cands.data?.some((c) => c.phone === phone.normalized);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Nomor HP pelanggan</span>
          <input className="input" inputMode="tel" placeholder="0812…" value={phoneText} onChange={(e) => setPhoneText(e.target.value)} />
          {phoneText && phone.status !== 'valid' && <span className="text-xs text-amber-700">Nomor belum valid (10–14 digit, tanpa tanda *)</span>}
        </label>
        <label className="block"><span className="label">Cari nama</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className="label">Pilih pelanggan</legend>
        {cands.isFetching && <p className="text-sm text-slate-500">Mencari kandidat…</p>}
        {cands.error && <p className="text-sm text-red-700">{(cands.error as Error).message}</p>}
        {cands.data?.length === 0 && <p className="text-sm text-slate-500">Tidak ada kandidat. Periksa nomor HP, atau buat pelanggan baru.</p>}
        {cands.data?.map((c) => {
          const s = STRENGTH[c.strength];
          const checked = choice?.kind === 'existing' && choice.c.customer_id === c.customer_id;
          return (
            <div key={c.customer_id} className={`flex flex-wrap items-center gap-3 rounded-lg border p-3 ${checked ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
              <label className="flex flex-1 cursor-pointer items-center gap-3">
                <input type="radio" name={`link-${analysisId ?? 'new'}`} className="size-5" checked={checked} onChange={() => setChoice({ kind: 'existing', c })} />
                <span className="flex-1">
                  <span className="font-medium">{c.display_name}</span>
                  <span className="ml-2 text-sm text-slate-600">{formatPhone(c.phone) ?? (c.phone_status === 'masked' ? 'HP disamarkan (marketplace)' : 'tanpa HP')}</span>
                  <span className="block text-xs text-slate-500">
                    {[c.has_jubelio && 'Jubelio', c.has_linevu && 'LineVu'].filter(Boolean).join(' + ') || '—'}
                    {' · '}{c.order_count} order{c.last_order_at ? `, terakhir ${formatDate(c.last_order_at)}` : ''}
                  </span>
                </span>
              </label>
              <span title={s.hint} className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>
              {analysisId && <button type="button" className="btn-ghost min-h-9 px-3 text-xs" onClick={() => reject(c)}>Bukan orang ini</button>}
            </div>
          );
        })}

        <div className={`rounded-lg border p-3 ${choice?.kind === 'new' ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
          <label className="flex cursor-pointer items-center gap-3">
            <input type="radio" name={`link-${analysisId ?? 'new'}`} className="size-5" checked={choice?.kind === 'new'} onChange={() => setChoice({ kind: 'new' })} />
            <span className="font-medium">Buat pelanggan baru (hanya LineVu)</span>
          </label>
          {choice?.kind === 'new' && (
            <div className="mt-2 space-y-1 pl-8">
              <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Nama pelanggan baru" />
              <p className="text-xs text-slate-600">{phone.normalized ? `Nomor HP: ${phone.normalized}` : 'Tanpa nomor HP (bisa ditautkan ke data Jubelio nanti).'}</p>
              {phoneTaken && <p className="text-xs text-red-700">Nomor ini sudah dipakai pelanggan di atas. Pilih pelanggan itu.</p>}
            </div>
          )}
        </div>

        {allowLater && (
          <label className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 ${choice?.kind === 'later' ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
            <input type="radio" name={`link-${analysisId ?? 'new'}`} className="size-5" checked={choice?.kind === 'later'} onChange={() => setChoice({ kind: 'later' })} />
            <span>Tautkan nanti <span className="text-sm text-slate-500">(masuk antrean Review Penggabungan)</span></span>
          </label>
        )}
      </fieldset>
    </div>
  );
}
