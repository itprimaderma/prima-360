// FR-A2 accounts + Sprint 1 (2): link Jubelio salesmen (the BA recorded on each POS order) to app accounts.
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Link2, Power, UserCog, UserPlus } from 'lucide-react';
import { supabase, callFunction } from '../../lib/supabase';
import { formatDate, formatNumber } from '../../lib/format';
import { ROLES, ROLE_LABEL, validatePassword, validateUsername, type Role } from '../../domain/username';
import { Avatar, Badge, DataTable, Notice, PageHeader, Spinner, td, th } from '../../components/ui';
import { useAuth, type Profile } from '../auth/AuthProvider';
import { useSalesmen } from '../customers/CustomersPage';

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
  const salesmen = useSalesmen();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const act = useMutation({
    mutationFn: (body: object) => callFunction('admin-users', body),
    onSuccess: (_d, body: any) => {
      setMessage({ ok: true, text: { create: 'Akun dibuat.', reset_password: 'Password direset.', set_role: 'Role diubah.', set_active: 'Status diubah.' }[body.action as string] ?? 'Tersimpan.' });
      qc.invalidateQueries({ queryKey: ['profiles'] });
    },
    onError: (e: Error) => setMessage({ ok: false, text: e.message }),
  });
  const linkedTo = (profileId: string) => salesmen.data?.find((s) => s.profile_id === profileId);

  return (
    <div className="space-y-4">
      <PageHeader icon={UserCog} title="Pengguna" description="Akun aplikasi dan penautan BA dengan nama penjual di Jubelio POS." />
      {message && <Notice tone={message.ok ? 'success' : 'danger'}>{message.text}</Notice>}
      <CreateUser onSubmit={(b) => act.mutate({ action: 'create', ...b })} busy={act.isPending} />

      {users.isLoading ? <Spinner /> : (
        <DataTable>
          <thead><tr><th className={th}>Pengguna</th><th className={th}>Role</th><th className={th}>Penjual Jubelio</th><th className={th}>Status</th><th className={th}>Aksi</th></tr></thead>
          <tbody>
            {users.data?.map((u) => {
              const self = u.id === me?.id;
              const sm = linkedTo(u.id);
              return (
                <tr key={u.id} className="hover:bg-slate-50/60">
                  <td className={td}>
                    <div className="flex items-center gap-3">
                      <Avatar name={u.full_name || u.username} size="sm" />
                      <div><div className="font-medium">{u.full_name || u.username}</div><div className="text-xs text-slate-500">@{u.username}</div></div>
                    </div>
                  </td>
                  <td className={td}>
                    <select className="input min-h-9 min-w-36" value={u.role} disabled={self || act.isPending} aria-label={`Role ${u.username}`}
                      onChange={(e) => act.mutate({ action: 'set_role', user_id: u.id, role: e.target.value })}>
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                  </td>
                  <td className={td}>{sm ? <Badge tone="brand"><Link2 className="size-3" aria-hidden />{sm.name}</Badge> : <span className="text-slate-500">—</span>}</td>
                  <td className={td}>{u.is_active ? <Badge tone="success">Aktif</Badge> : <Badge>Nonaktif</Badge>}</td>
                  <td className={td}>
                    <div className="flex flex-wrap gap-2">
                      <button className="btn-ghost btn-sm" disabled={act.isPending} onClick={() => {
                        const pw = window.prompt(`Password baru untuk ${u.username} (min. 10 karakter):`);
                        if (pw === null) return;
                        const err = validatePassword(pw);
                        if (err) return setMessage({ ok: false, text: err });
                        act.mutate({ action: 'reset_password', user_id: u.id, password: pw });
                      }}><KeyRound className="size-3.5" aria-hidden />Reset password</button>
                      {!self && (
                        <button className="btn-ghost btn-sm" disabled={act.isPending}
                          onClick={() => act.mutate({ action: 'set_active', user_id: u.id, is_active: !u.is_active })}>
                          <Power className="size-3.5" aria-hidden />{u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}

      <SalesmenLinks users={users.data ?? []} />
    </div>
  );
}

/** Each Jubelio salesman (from POS orders) can be linked to one app account, so a BA sees "Pelanggan saya". */
function SalesmenLinks({ users }: { users: Row[] }) {
  const qc = useQueryClient();
  const salesmen = useSalesmen();
  const counts = useQuery({
    queryKey: ['salesman_counts'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('salesman_summary');
      if (error) throw error;
      return new Map<number, { n: number; last: string }>(
        (data as { salesman_id: number; orders: number; last_at: string }[]).map((r) => [r.salesman_id, { n: r.orders, last: r.last_at }]));
    },
  });
  const link = useMutation({
    mutationFn: async ({ salesman_id, profile_id }: { salesman_id: number; profile_id: string | null }) => {
      const { error } = await supabase.from('jubelio_salesmen').update({ profile_id }).eq('salesman_id', salesman_id);
      if (error) throw new Error(error.code === '23505' ? 'Akun ini sudah ditautkan ke penjual lain.' : error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['jubelio_salesmen'] }),
  });
  const candidates = users.filter((u) => u.is_active && u.role !== 'developer');

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Penjual di Jubelio POS</h2>
        <p className="text-sm text-slate-500">Nama penjual tercatat di setiap transaksi toko. Tautkan ke akun BA agar BA melihat pelanggan yang pernah ia layani.</p>
      </div>
      {link.error && <Notice tone="danger">{(link.error as Error).message}</Notice>}
      {salesmen.isLoading ? <Spinner /> : salesmen.data?.length === 0 ? <p className="text-sm text-slate-500">Belum ada penjual tercatat. Jalankan sync terlebih dahulu.</p> : (
        <DataTable>
          <thead><tr><th className={th}>Penjual (Jubelio)</th><th className={`${th} text-right`}>Transaksi toko</th><th className={th}>Terakhir melayani</th><th className={th}>Akun aplikasi</th></tr></thead>
          <tbody>
            {salesmen.data?.map((s) => {
              const c = counts.data?.get(s.salesman_id);
              return (
                <tr key={s.salesman_id} className="hover:bg-slate-50/60">
                  <td className={td}><div className="flex items-center gap-3"><Avatar name={s.name} size="sm" /><span className="font-medium">{s.name}</span></div></td>
                  <td className={`${td} text-right tabular-nums`}>{c ? formatNumber(c.n) : '—'}</td>
                  <td className={td}>{c ? formatDate(c.last) : '—'}</td>
                  <td className={td}>
                    <select className="input min-h-9 min-w-48" aria-label={`Akun untuk ${s.name}`} value={s.profile_id ?? ''} disabled={link.isPending}
                      onChange={(e) => link.mutate({ salesman_id: s.salesman_id, profile_id: e.target.value || null })}>
                      <option value="">Belum ditautkan</option>
                      {candidates.map((u) => <option key={u.id} value={u.id}>{u.full_name || u.username} (@{u.username})</option>)}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
    </section>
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
    <form onSubmit={submit} className="card space-y-2.5">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><UserPlus className="size-4 text-slate-400" aria-hidden />Buat akun</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:items-end">
        <div><label className="label" htmlFor="nu">Username</label><input id="nu" className="input" autoCapitalize="none" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></div>
        <div><label className="label" htmlFor="nn">Nama lengkap</label><input id="nn" className="input" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></div>
        <div><label className="label" htmlFor="nr">Role</label>
          <select id="nr" className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select></div>
        <div><label className="label" htmlFor="np">Password awal</label><input id="np" type="password" autoComplete="new-password" className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
        <button className="btn-primary sm:col-span-2 lg:col-span-1" disabled={busy}><UserPlus className="size-4" aria-hidden />Buat akun</button>
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
    </form>
  );
}
