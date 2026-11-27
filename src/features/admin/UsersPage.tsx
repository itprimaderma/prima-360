import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, callFunction } from '../../lib/supabase';
import { ROLES, ROLE_LABEL, validatePassword, validateUsername, type Role } from '../../lib/username';
import { useAuth, type Profile } from '../auth/AuthProvider';

type Row = Profile & { created_at: string };

export function UsersPage() {
  const { profile: me } = useAuth();
  const qc = useQueryClient();
  const users = useQuery({
    queryKey: ['profiles'],
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('id, username, full_name, role, is_active, created_at').order('username');
      if (error) throw error;
      return data as Row[];
    },
  });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const act = useMutation({
    mutationFn: (body: object) => callFunction('admin-users', body),
    onSuccess: (_d, body: any) => {
      setMessage({ ok: true, text: { create: 'Akun dibuat.', reset_password: 'Password direset.', set_role: 'Role diubah.', set_active: 'Status diubah.' }[body.action as string] ?? 'Tersimpan.' });
      qc.invalidateQueries({ queryKey: ['profiles'] });
    },
    onError: (e: Error) => setMessage({ ok: false, text: e.message }),
  });

  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="text-2xl font-semibold">Pengguna</h1>
      {message && (
        <p role="status" className={`rounded-lg p-3 text-sm ${message.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>{message.text}</p>
      )}
      <CreateUser onSubmit={(b) => act.mutate({ action: 'create', ...b })} busy={act.isPending} />
      <section className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-stone-600">
            <tr><th className="p-3">Username</th><th className="p-3">Nama</th><th className="p-3">Role</th><th className="p-3">Status</th><th className="p-3">Aksi</th></tr>
          </thead>
          <tbody>
            {users.isLoading && <tr><td className="p-3" colSpan={5}>Memuat…</td></tr>}
            {users.data?.map((u) => {
              const self = u.id === me?.id;
              return (
                <tr key={u.id} className="border-t border-stone-100">
                  <td className="p-3 font-medium">{u.username}</td>
                  <td className="p-3">{u.full_name || '—'}</td>
                  <td className="p-3">
                    <select className="input min-w-40" value={u.role} disabled={self || act.isPending} aria-label={`Role ${u.username}`}
                      onChange={(e) => act.mutate({ action: 'set_role', user_id: u.id, role: e.target.value })}>
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                  </td>
                  <td className="p-3">{u.is_active ? 'Aktif' : <span className="text-stone-500">Nonaktif</span>}</td>
                  <td className="flex flex-wrap gap-2 p-3">
                    <button className="btn-ghost" disabled={act.isPending} onClick={() => {
                      const pw = window.prompt(`Password baru untuk ${u.username} (min. 10 karakter):`);
                      if (pw === null) return;
                      const err = validatePassword(pw);
                      if (err) return setMessage({ ok: false, text: err });
                      act.mutate({ action: 'reset_password', user_id: u.id, password: pw });
                    }}>Reset password</button>
                    {!self && (
                      <button className="btn-ghost" disabled={act.isPending}
                        onClick={() => act.mutate({ action: 'set_active', user_id: u.id, is_active: !u.is_active })}>
                        {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function CreateUser({ onSubmit, busy }: { onSubmit(b: { username: string; full_name: string; role: Role; password: string }): void; busy: boolean }) {
  const [f, setF] = useState({ username: '', full_name: '', role: 'ba' as Role, password: '' });
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const err = validateUsername(f.username) ?? validatePassword(f.password);
    setError(err);
    if (!err) { onSubmit(f); setF({ username: '', full_name: '', role: 'ba', password: '' }); }
  };
  return (
    <form onSubmit={submit} className="card grid gap-4 md:grid-cols-5 md:items-end">
      <h2 className="text-lg font-semibold md:col-span-5">Buat akun</h2>
      <div><label className="label" htmlFor="nu">Username</label><input id="nu" className="input" autoCapitalize="none" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></div>
      <div><label className="label" htmlFor="nn">Nama lengkap</label><input id="nn" className="input" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></div>
      <div><label className="label" htmlFor="nr">Role</label>
        <select id="nr" className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select></div>
      <div><label className="label" htmlFor="np">Password awal</label><input id="np" type="password" autoComplete="new-password" className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
      <button className="btn-primary" disabled={busy}>Buat akun</button>
      {error && <p className="text-sm text-red-700 md:col-span-5" role="alert">{error}</p>}
    </form>
  );
}
