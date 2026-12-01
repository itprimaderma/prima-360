import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Loader2, LockKeyhole, User } from 'lucide-react';
import { Notice } from '../../components/ui';
import { useAuth } from './AuthProvider';

export function LoginPage() {
  const { profile, signIn, notice } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const from = (useLocation().state as { from?: string } | null)?.from;
  // back to the page that asked for a login (a shared link), only within the app
  if (profile) return <Navigate to={from?.startsWith('/') && !from.startsWith('//') ? from : '/'} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(await signIn(username, password));
    setBusy(false);
  };

  return (
    <main className="grid min-h-full lg:grid-cols-[1fr_minmax(0,560px)]">
      {/* brand panel (desktop) */}
      <section className="relative hidden overflow-hidden bg-navy-600 p-12 text-white lg:flex lg:flex-col lg:justify-between" aria-hidden>
        <div className="flex items-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-lg bg-brand-300 text-base font-bold text-navy-700">P</span>
          <span className="text-lg font-semibold">Prima 360</span>
        </div>
        <div className="max-w-md space-y-3">
          <p className="text-3xl leading-tight font-semibold">Satu tempat untuk pelanggan, hasil kulit, dan follow up.</p>
          <p className="text-navy-100">Data Jubelio POS dan LineVu Primaderma Center, rapi dan siap dipakai BA.</p>
        </div>
        <span className="absolute -right-24 -bottom-24 size-80 rounded-full bg-brand-300/20" />
        <span className="absolute -right-6 bottom-24 size-40 rounded-full bg-brand-300/30" />
      </section>

      <section className="flex items-center justify-center bg-white p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4" aria-labelledby="login-title">
          <div className="space-y-1">
            <div className="mb-6 flex items-center gap-2.5 lg:hidden">
              <span className="flex size-9 items-center justify-center rounded-lg bg-navy-600 text-sm font-bold text-brand-300">P</span>
              <span className="font-semibold">Prima 360</span>
            </div>
            <h1 id="login-title" className="text-2xl font-semibold tracking-tight">Masuk</h1>
            <p className="text-sm text-slate-500">Gunakan akun yang dibuat admin.</p>
          </div>
          {notice && <Notice tone="warning">{notice}</Notice>}
          <div>
            <label className="label" htmlFor="username">Username</label>
            <div className="relative">
              <User className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input id="username" className="input pl-9" autoComplete="username" autoCapitalize="none" required
                value={username} onChange={(e) => setUsername(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <div className="relative">
              <LockKeyhole className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input id="password" type="password" className="input pl-9" autoComplete="current-password" required
                value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          </div>
          {error && <Notice tone="danger">{error}</Notice>}
          <button className="btn-primary w-full" disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{busy ? 'Memproses…' : 'Masuk'}
          </button>
        </form>
      </section>
    </main>
  );
}
