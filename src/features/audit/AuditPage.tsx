// Sprint 3 (C12, F20): who did what (audit_logs) and which errors users hit in the app (client_errors).
// Admin and developer only (RLS on both tables).
import { useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Bug, ChevronLeft, ChevronRight, History, ScrollText } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { ROLE_LABEL, type Role } from '../../domain/username';
import { Badge, DataTable, EmptyState, Notice, PageHeader, Skeleton, Tabs, td, th } from '../../components/ui';

const PAGE = 50;

interface Log { id: number; at: string; user_id: string | null; action: string; entity: string | null; entity_id: string | null; meta: Record<string, unknown> }
interface Staff { id: string; username: string; full_name: string | null; role: Role }

/** Readable names; the key is `action` or `action:entity` for the generic row triggers. */
export const ACTION_LABEL: Record<string, string> = {
  login: 'Masuk',
  user_create: 'Buat pengguna',
  user_reset_password: 'Reset kata sandi',
  'update:profiles': 'Ubah pengguna',
  skin_upload: 'Impor LineVu',
  skin_delete: 'Hapus pemeriksaan kulit',
  skin_link: 'Tautkan hasil LineVu',
  skin_reject_candidate: 'Tolak kandidat LineVu',
  'update:match_reviews': 'Review penggabungan',
  followup_status: 'Status follow up',
  'insert:customer_merges': 'Gabungkan pelanggan',
  'update:customer_merges': 'Penggabungan diperbarui',
  customer_unmerge: 'Batalkan penggabungan',
  customer_edit: 'Ubah data pelanggan',
  'delete:customers': 'Hapus pelanggan',
  customer_erase: 'Hapus data pelanggan',
  'export:customers': 'Ekspor CSV pelanggan',
  'export:orders': 'Ekspor Excel penjualan',
};
const FILTERS: [string, string][] = [
  ['login', 'Masuk'], ['export', 'Ekspor'], ['merge', 'Penggabungan'], ['delete', 'Penghapusan'],
  ['skin', 'LineVu'], ['followup_status', 'Follow up'], ['users', 'Pengguna'],
];
/** PostgREST `or` filter per group (keeps the select small enough for the index on `at`). */
const FILTER_OR: Record<string, string> = {
  login: 'action.eq.login',
  export: 'action.eq.export',
  merge: 'entity.eq.customer_merges',
  delete: 'action.eq.customer_erase,and(action.eq.delete,entity.eq.customers)',
  skin: 'action.like.skin_%,entity.eq.match_reviews',
  followup_status: 'action.eq.followup_status',
  users: 'action.like.user_%,and(action.eq.update,entity.eq.profiles)',
};

export const actionLabel = (l: Pick<Log, 'action' | 'entity'>) => ACTION_LABEL[`${l.action}:${l.entity}`] ?? ACTION_LABEL[l.action] ?? l.action;

const FOLLOWUP_STATUS: Record<string, string> = { draft: 'Draf', sent: 'Terkirim', replied: 'Dibalas', purchased: 'Membeli', no_response: 'Tidak merespons', cancelled: 'Dibatalkan' };

/** One-line, human description of the change; never prints whole rows (they may hold personal data). */
export function describe(l: Log, staffName: (id: string) => string): React.ReactNode {
  const m = l.meta ?? {};
  const cust = (id: unknown) => typeof id === 'string' && <Link to={`/pelanggan/${id}`} className="text-navy-600 underline underline-offset-2">lihat pelanggan</Link>;
  switch (`${l.action}:${l.entity}`) {
    case 'export:customers': {
      const f = (m.filters ?? {}) as Record<string, string>;
      const parts = Object.entries(f).map(([k, v]) => `${k}=${v}`);
      return <>{formatNumber(Number(m.rows ?? 0))} baris{parts.length ? ` · filter ${parts.join(', ')}` : ' · tanpa filter'}</>;
    }
    case 'export:orders':
      return <>{formatNumber(Number(m.orders ?? 0))} transaksi · {formatDate(String(m.from))} – {formatDate(String(m.to))}</>;
    case 'followup_status:followups':
      return <>{FOLLOWUP_STATUS[String(m.from)] ?? String(m.from)} → {FOLLOWUP_STATUS[String(m.to)] ?? String(m.to)} · {cust(m.customer_id)}</>;
    case 'skin_link:skin_analyses': return <>Skor {String(m.score ?? '—')} · {String(m.reason ?? '')} · {cust(m.customer_id)}</>;
    case 'skin_reject_candidate:skin_analyses': return cust(m.customer_id);
    case 'skin_upload:skin_analyses': return m.measured_at ? <>Diukur {String(m.measured_at)}</> : null;
    case 'user_create:profiles': return <>{String(m.username)} · {ROLE_LABEL[m.role as Role] ?? String(m.role)}</>;
    case 'user_reset_password:profiles': return <>untuk {staffName(l.entity_id ?? '')}</>;
    case 'update:profiles': {
      const o = (m.old ?? {}) as Record<string, unknown>, n = (m.new ?? {}) as Record<string, unknown>;
      const changes: string[] = [];
      if (o.role !== n.role) changes.push(`peran ${ROLE_LABEL[o.role as Role] ?? o.role} → ${ROLE_LABEL[n.role as Role] ?? n.role}`);
      if (o.is_active !== n.is_active) changes.push(n.is_active ? 'diaktifkan' : 'dinonaktifkan');
      if (o.full_name !== n.full_name) changes.push('nama diubah');
      return <>{String(n.username ?? '')}{changes.length ? ` · ${changes.join(', ')}` : ''}</>;
    }
    case 'insert:customer_merges': {
      const n = (m.new ?? {}) as Record<string, unknown>;
      const from = ((n.snapshot as Record<string, unknown>)?.from as Record<string, unknown>)?.display_name;
      return <>{from ? `${String(from)} digabung · ` : ''}{cust(n.into_customer_id)}</>;
    }
    case 'update:customer_merges': return ((m.new ?? {}) as Record<string, unknown>).undone_at ? 'ditandai batal' : null;
    case 'customer_unmerge:customer_merges': return cust(m.from);
    case 'update:match_reviews': {
      const n = (m.new ?? {}) as Record<string, unknown>;
      return <>Status {String(((m.old ?? {}) as Record<string, unknown>).status)} → {String(n.status)}</>;
    }
    case 'customer_edit:customers': {
      const names: Record<string, string> = { display_name: 'nama', phone: 'no HP', gender: 'jenis kelamin', birth_date: 'tanggal lahir', email: 'email', address_text: 'alamat' };
      return <>{((m.fields ?? []) as string[]).map((f) => names[f] ?? f).join(', ')} · {cust(l.entity_id)}</>;
    }
    case 'delete:customers': return <>{m.has_jubelio ? 'Jubelio' : ''}{m.has_jubelio && m.has_linevu ? ' + ' : ''}{m.has_linevu ? 'LineVu' : ''}</>;
    case 'customer_erase:customers': return <>{String(m.contacts ?? 0)} kontak, {String(m.orders_anonymised ?? 0)} order dianonimkan, {String(m.analyses ?? 0)} hasil LineVu</>;
    default: return null;
  }
}

export function AuditPage() {
  const [tab, setTab] = useState<'activity' | 'errors'>('activity');
  return (
    <div className="space-y-4">
      <PageHeader icon={ScrollText} title="Audit Log" description="Jejak aktivitas pengguna (masuk, ekspor, penggabungan, penghapusan, perubahan pengguna) dan error yang dialami pengguna di aplikasi." />
      <Tabs label="Jenis log" value={tab} onChange={setTab} tabs={[['activity', 'Aktivitas', History], ['errors', 'Error aplikasi', Bug]] as const} />
      {tab === 'activity' ? <Activity /> : <ClientErrors />}
    </div>
  );
}

function useStaff() {
  return useQuery({
    queryKey: ['staff_directory'],
    queryFn: async () => {
      const { data, error } = await supabase.from('staff_directory').select('id, username, full_name, role').order('username');
      if (error) throw error;
      return data as Staff[];
    },
    staleTime: 5 * 60_000,
  });
}

function Activity() {
  const [group, setGroup] = useState('');
  const [user, setUser] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const staff = useStaff();
  const byId = new Map((staff.data ?? []).map((s) => [s.id, s]));
  const staffName = (id: string) => { const s = byId.get(id); return s ? s.full_name || s.username : 'sistem'; };

  const logs = useQuery({
    queryKey: ['audit_logs', group, user, from, to, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = supabase.from('audit_logs').select('id, at, user_id, action, entity, entity_id, meta', { count: 'estimated' })
        .order('at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
      if (group) q = q.or(FILTER_OR[group]);
      if (user) q = q.eq('user_id', user);
      if (from) q = q.gte('at', new Date(`${from}T00:00:00+07:00`).toISOString());
      if (to) q = q.lt('at', new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 86_400_000).toISOString());
      const { data, error, count } = await q;
      if (error) throw error;
      return { rows: data as Log[], count: count ?? 0 };
    },
  });
  const reset = (fn: () => void) => { fn(); setPage(0); };
  const rows = logs.data?.rows ?? [];
  const pages = Math.max(1, Math.ceil((logs.data?.count ?? 0) / PAGE));

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><label className="label" htmlFor="audit-action">Aktivitas</label>
          <select id="audit-action" className="input" value={group} onChange={(e) => reset(() => setGroup(e.target.value))}>
            <option value="">Semua</option>{FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></div>
        <div><label className="label" htmlFor="audit-user">Pengguna</label>
          <select id="audit-user" className="input" value={user} onChange={(e) => reset(() => setUser(e.target.value))}>
            <option value="">Semua</option>{staff.data?.map((s) => <option key={s.id} value={s.id}>{s.full_name || s.username} ({ROLE_LABEL[s.role]})</option>)}
          </select></div>
        <div><label className="label" htmlFor="audit-from">Dari tanggal</label>
          <input id="audit-from" type="date" className="input" value={from} onChange={(e) => reset(() => setFrom(e.target.value))} /></div>
        <div><label className="label" htmlFor="audit-to">Sampai tanggal</label>
          <input id="audit-to" type="date" className="input" value={to} onChange={(e) => reset(() => setTo(e.target.value))} /></div>
      </div>
      {logs.error && <Notice tone="danger">{(logs.error as Error).message}</Notice>}
      {logs.isLoading ? <Skeleton className="h-64 w-full" /> : !rows.length ? <EmptyState icon={History} title="Belum ada aktivitas" description="Tidak ada catatan untuk filter ini." /> : (
        <DataTable>
          <thead><tr><th className={th}>Waktu</th><th className={th}>Pengguna</th><th className={th}>Aktivitas</th><th className={th}>Keterangan</th></tr></thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50/60">
                <td className={`${td} whitespace-nowrap tabular-nums`}>{formatDateTime(l.at)}</td>
                <td className={td}>{l.user_id ? staffName(l.user_id) : <span className="text-slate-500">sistem</span>}</td>
                <td className={td}><Badge tone={l.action.includes('delete') || l.action.includes('erase') ? 'danger' : l.action === 'export' ? 'warning' : 'neutral'}>{actionLabel(l)}</Badge></td>
                <td className={`${td} text-slate-600`}>{describe(l, staffName)}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      {pages > 1 && (
        <nav className="flex items-center justify-end gap-2 text-sm" aria-label="Halaman">
          <button className="btn-ghost btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Sebelumnya"><ChevronLeft className="size-4" aria-hidden /></button>
          <span className="tabular-nums text-slate-600">{page + 1} / ±{pages}</span>
          <button className="btn-ghost btn-sm" disabled={rows.length < PAGE} onClick={() => setPage((p) => p + 1)} aria-label="Berikutnya"><ChevronRight className="size-4" aria-hidden /></button>
        </nav>
      )}
    </div>
  );
}

interface ClientError { id: number; at: string; user_id: string | null; message: string; stack: string | null; url: string | null; user_agent: string | null; app_version: string | null }

function ClientErrors() {
  const staff = useStaff();
  const byId = new Map((staff.data ?? []).map((s) => [s.id, s]));
  const errors = useQuery({
    queryKey: ['client_errors'],
    queryFn: async () => {
      const { data, error } = await supabase.from('client_errors').select('*').order('at', { ascending: false }).limit(100);
      if (error) throw error;
      return data as ClientError[];
    },
  });
  const [open, setOpen] = useState<number | null>(null);
  if (errors.isLoading) return <Skeleton className="h-64 w-full" />;
  if (errors.error) return <Notice tone="danger">{(errors.error as Error).message}</Notice>;
  if (!errors.data?.length) return <EmptyState icon={Bug} title="Tidak ada error" description="Error yang dialami pengguna di aplikasi akan muncul di sini secara otomatis." />;
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-500">100 error terbaru. Error yang sama dari satu pengguna dicatat sekali per 10 menit.</p>
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {errors.data.map((e) => {
          const s = e.user_id ? byId.get(e.user_id) : undefined;
          return (
            <li key={e.id} className="p-4">
              <button className="w-full cursor-pointer text-left" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id}>
                <div className="font-mono text-sm break-words text-red-700">{e.message}</div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                  <span className="tabular-nums">{formatDateTime(e.at)}</span>
                  <span>{s ? s.full_name || s.username : 'tanpa login'}</span>
                  {e.url && <span className="break-all">{new URL(e.url, location.origin).pathname}</span>}
                  {e.app_version && <span>versi {e.app_version}</span>}
                </div>
              </button>
              {open === e.id && (
                <div className="mt-3 space-y-2">
                  {e.user_agent && <p className="text-xs text-slate-500">{e.user_agent}</p>}
                  {e.stack && <pre className="max-h-64 overflow-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-700">{e.stack}</pre>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
