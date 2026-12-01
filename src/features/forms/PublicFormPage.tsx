// Sprint 5 (C5): public customer form (no login), opened from the QR at the till or the link in a WhatsApp message.
// The customer fills in birth date, gender and WhatsApp consent; staff enter it into Jubelio and tick it off.
import { useState, type FormEvent } from 'react';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { supabase } from '../../lib/supabase';

export function PublicFormPage() {
  const token = new URLSearchParams(window.location.search).get('t') ?? '';
  const [f, setF] = useState({ name: '', phone: '', birth: '', gender: '', email: '', consent: false, website: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const maxBirth = new Date(Date.now() - 10 * 365.25 * 86_400_000).toISOString().slice(0, 10);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const { error: err } = await supabase.rpc('submit_customer_form', {
      p_token: token, p_name: f.name, p_phone: f.phone, p_birth_date: f.birth || undefined, p_gender: f.gender || undefined,
      p_email: f.email || undefined, p_consent: f.consent, p_website: f.website || undefined,
    });
    setBusy(false);
    if (err) setError(err.message); else setDone(true);
  };

  return (
    <div className="min-h-full bg-slate-50 px-4 py-6">
      <main className="mx-auto max-w-md space-y-4">
        <header className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-lg bg-navy-600 text-base font-bold text-brand-300" aria-hidden>P</span>
          <div className="leading-tight"><div className="font-semibold text-ink">Primaderma Center</div><div className="text-xs text-slate-500">Data pelanggan</div></div>
        </header>
        {!token ? (
          <p className="card text-sm text-slate-700">Pindai QR di kasir Primaderma Center untuk membuka formulir ini.</p>
        ) : done ? (
          <section className="card space-y-2 text-center">
            <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
            <h1 className="text-lg font-semibold">Terima kasih!</h1>
            <p className="text-sm text-slate-600">Data Kakak sudah kami terima. Tim kami akan memperbaruinya di sistem toko.</p>
          </section>
        ) : (
          <form onSubmit={submit} className="card space-y-3">
            <h1 className="text-lg font-semibold">Lengkapi data Kakak</h1>
            <p className="text-sm text-slate-600">Supaya kami bisa mengirim ucapan ulang tahun dan saran perawatan yang sesuai. Sekitar 1 menit.</p>
            <label className="block"><span className="label">Nama lengkap *</span>
              <input className="input" required minLength={2} maxLength={100} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label className="block"><span className="label">Nomor WhatsApp *</span>
              <input className="input" required inputMode="tel" autoComplete="tel" placeholder="08…" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
            <label className="block"><span className="label">Tanggal lahir</span>
              <input className="input" type="date" min="1920-01-01" max={maxBirth} value={f.birth} onChange={(e) => setF({ ...f, birth: e.target.value })} /></label>
            <fieldset><legend className="label">Jenis kelamin</legend>
              <div className="flex gap-2">
                {([['female', 'Perempuan'], ['male', 'Laki-laki']] as const).map(([v, l]) => (
                  <label key={v} className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-lg border text-sm font-medium ${f.gender === v ? 'border-navy-600 bg-navy-50 text-navy-700' : 'border-slate-300 text-slate-700'}`}>
                    <input type="radio" name="gender" className="sr-only" value={v} checked={f.gender === v} onChange={() => setF({ ...f, gender: v })} />{l}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="block"><span className="label">Email (opsional)</span>
              <input className="input" type="email" maxLength={200} autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
            {/* honeypot: hidden from people, bots fill it */}
            <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] h-0 w-0 opacity-0" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} />
              <span>Saya bersedia dihubungi Primaderma Center lewat WhatsApp untuk info perawatan dan promo. Bisa berhenti kapan saja dengan membalas "STOP".</span>
            </label>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            <button className="btn-primary w-full" disabled={busy}>{busy ? 'Mengirim…' : 'Kirim'}</button>
            <p className="flex items-start gap-1.5 text-xs text-slate-500"><ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />Data hanya dipakai oleh Primaderma Center dan tidak dibagikan ke pihak lain.</p>
          </form>
        )}
      </main>
    </div>
  );
}
