// Sprint 2 (A2, A3, B7): the BA's list for today — due follow-ups, birthdays, new members to greet, rule-based
// follow-up suggestions, skin checks without a purchase, customers at risk. Every item: prepared follow-up or "Lewati".
import { can } from '../../domain/permissions';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Cake, CalendarPlus, ChevronDown, HeartHandshake, ListChecks, ScanFace, SkipForward, TrendingDown, Wand2, type LucideIcon, UserRoundPen } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate, formatRupiah } from '../../lib/format';
import { Avatar, Badge, EmptyState, Notice, PageHeader, Sheet, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';
import { useAuth } from '../auth/AuthProvider';
import { useOpenCustomer } from '../customers/QuickView';
import { latestCheck, useAnalyses } from '../customers/data';
import { badMetrics } from '../customers/skin';
import { FollowupForm, type FollowupPrefill } from '../followups/Followups';
import { EditCustomerById } from '../customers/EditCustomerSheet';
import type { Field } from '../customers/editFields';

type Kind = 'birthday' | 'new_member' | 'rule' | 'opportunity' | 'at_risk' | 'complete_data';
interface Base { customer_id: string; name: string; phone: string | null; do_not_contact: boolean }
interface Tasks {
  mine: boolean; linked_salesman: boolean;
  due: { id: string; customer_id: string; name: string; planned_date: string; product: string | null; kind: string }[];
  birthdays: (Base & { birth_date: string; next_bday: string; days_until: number; turning: number })[];
  new_members: (Base & { since: string; product: string | null })[];
  rules: (Base & { rule_id: string; rule_name: string; template_id: string | null; trigger: 'purchase' | 'skin_check'; order_id: string | null;
    analysis_id: string | null; ordered_at: string; product: string | null; usage: string | null })[];
  opportunities: (Base & { measured_at: string; analysis_id: string })[];
  at_risk: (Base & { last_at: string; spend_12m: number })[];
  incomplete: (Base & { last_at: string | null; missing: ('phone' | 'birth_date' | 'gender')[] })[];
}

const MISSING_LABEL = { phone: 'nomor HP', birth_date: 'tanggal lahir', gender: 'jenis kelamin' } as const;

const todayWib = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

export function useTasks(mine: boolean) {
  return useQuery({
    queryKey: ['tasks', mine],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('tasks_today', { p_mine: mine });
      if (error) throw error;
      return data as unknown as Tasks;
    },
  });
}

export function TasksPage() {
  const { profile } = useAuth();
  const isBa = profile?.role === 'ba';
  const canWrite = can(profile?.role, 'serve');
  const [mine, setMine] = useState(isBa);
  const q = useTasks(mine);
  const qc = useQueryClient();
  const toast = useToast();
  const openCustomer = useOpenCustomer();
  const [compose, setCompose] = useState<{ customer: Base; prefill: FollowupPrefill } | null>(null);
  const [completing, setCompleting] = useState<{ id: string; focus: Field } | null>(null);
  const t = q.data;

  const dismiss = useMutation({
    mutationFn: async (x: { customer_id: string; kind: Kind; ref: string }) => {
      const { error } = await supabase.from('task_dismissals').insert({ ...x, dismissed_by: profile?.id });
      if (error && error.code !== '23505') throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['nav_counts'] }); toast('Dilewati'); },
    onError: (e: Error) => toast(e.message, 'error'),
  });

  const total = t ? t.due.length + t.birthdays.length + t.new_members.length + t.rules.length + t.opportunities.length + t.at_risk.length + t.incomplete.length : 0;
  const today = todayWib();
  const when = (d: number) => (d === 0 ? 'hari ini' : d === 1 ? 'besok' : `${d} hari lagi`);

  const actions = (c: Base, prefill: FollowupPrefill, dismissKey?: { kind: Kind; ref: string }, lead?: ReactNode) => canWrite && (
    <div className="flex shrink-0 gap-2">
      {lead}
      {c.do_not_contact ? <Badge tone="danger">Jangan dihubungi</Badge>
        : lead ? <button className="btn-ghost btn-sm size-8 px-0 pointer-coarse:size-10" onClick={() => setCompose({ customer: c, prefill })}
            title="Minta datanya lewat WhatsApp" aria-label="Follow up"><CalendarPlus className="size-3.5" aria-hidden /></button>
        : <button className="btn-ghost btn-sm" onClick={() => setCompose({ customer: c, prefill })}><CalendarPlus className="size-3.5 text-navy-600" aria-hidden />Follow up</button>}
      {dismissKey && <button className="btn-ghost btn-sm" disabled={dismiss.isPending} title="Lewati tugas ini"
        onClick={() => dismiss.mutate({ customer_id: c.customer_id, ...dismissKey })} aria-label="Lewati"><SkipForward className="size-3.5 text-slate-500" aria-hidden /></button>}
    </div>
  );
  const who = (c: { customer_id: string; name: string }, sub: ReactNode) => (
    <button className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left" onClick={() => openCustomer(c.customer_id)}>
      <Avatar name={c.name} size="sm" />
      <span className="min-w-0"><span className="block truncate font-medium text-navy-700 hover:underline">{c.name}</span><span className="block truncate text-xs text-slate-500">{sub}</span></span>
    </button>
  );

  return (
    <div className="space-y-3">
      <PageHeader icon={ListChecks} title="Tugas Hari Ini"
        description={t ? (total ? `${total} hal yang bisa dikerjakan hari ini.` : 'Semua beres untuk hari ini.') : 'Memuat…'}
        actions={can(profile?.role, 'team.all') && (
          <div role="group" aria-label="Cakupan" className="flex rounded-lg border border-slate-200 bg-white p-0.5">
            {([[true, 'Pelanggan saya'], [false, 'Semua pelanggan toko']] as const).map(([v, label]) => (
              <button key={label} onClick={() => setMine(v)} aria-pressed={mine === v}
                className={`min-h-8 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors pointer-coarse:min-h-10 sm:text-sm ${mine === v ? 'bg-navy-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{label}</button>
            ))}
          </div>
        )} />
      {mine && t && !t.linked_salesman && (
        <Notice tone="info">Akun Anda belum ditautkan ke nama penjual di Jubelio, jadi yang tampil semua pelanggan toko. Minta admin menautkannya di halaman Pengguna.</Notice>
      )}
      {q.error && <Notice tone="danger">{(q.error as Error).message}</Notice>}
      {q.isLoading && <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full" />)}</div>}
      {t && total === 0 && <EmptyState icon={ListChecks} title="Tidak ada tugas" description="Follow up, ulang tahun, member baru, dan saran lain akan muncul di sini." />}

      {t && (
        <div className="columns-1 gap-3 lg:columns-2 2xl:columns-3 [&>*]:mb-3 [&>*]:break-inside-avoid">
          <TaskGroup icon={CalendarClock} title="Follow up jatuh tempo" items={t.due} limit={8} render={(f) => (
            <>
              {who(f, <><span className={f.planned_date < today ? 'font-medium text-red-700' : ''}>{f.planned_date < today ? 'Terlambat · ' : ''}{formatDate(f.planned_date)}</span>{f.product ? ` · ${f.product}` : ''}</>)}
              <Link className="btn-ghost btn-sm" to={`/pelanggan/${f.customer_id}?tab=followup`}>Buka</Link>
            </>
          )} keyOf={(f) => f.id} />
          <TaskGroup icon={Cake} title="Ulang tahun 7 hari ke depan" items={t.birthdays} render={(b) => (
              <>
                {who(b, <>Ulang tahun ke-{b.turning} · {when(b.days_until)} ({formatDate(b.next_bday)})</>)}
                {actions(b, { kind: 'birthday', templateName: 'Ucapan ulang tahun' }, { kind: 'birthday', ref: b.next_bday.slice(0, 4) })}
              </>
            )} keyOf={(b) => b.customer_id} />
          <TaskGroup icon={HeartHandshake} title="Sapa member baru" items={t.new_members} render={(m) => (
            <>
              {who(m, <>Member sejak {formatDate(m.since)}{m.product ? ` · ${m.product}` : ''}</>)}
              {actions(m, { kind: 'new_member', templateName: 'Sapa member baru', productName: m.product }, { kind: 'new_member', ref: m.customer_id })}
            </>
          )} keyOf={(m) => m.customer_id} />
          <TaskGroup icon={Wand2} title="Saran follow up otomatis" items={t.rules}
            hint={<Link to="/aturan" className="text-navy-600 hover:underline">atur</Link>} render={(r) => (
              <>
                {who(r, <>{r.rule_name} · {r.trigger === 'skin_check' ? 'cek kulit' : 'belanja'} {formatDate(r.ordered_at)}{r.product ? ` · ${r.product}` : ''}</>)}
                {actions(r, { kind: 'rule', templateId: r.template_id, productName: r.product, ruleId: r.rule_id, sourceOrderId: r.order_id,
                  sourceAnalysisId: r.analysis_id, usage: r.usage }, { kind: 'rule', ref: `${r.rule_id}:${r.order_id ?? r.analysis_id}` })}
              </>
            )} keyOf={(r) => `${r.rule_id}:${r.order_id ?? r.analysis_id}`} />
          <TaskGroup icon={ScanFace} title="Cek kulit, belum belanja" items={t.opportunities} render={(o) => (
            <>
              {who(o, <>Cek kulit {formatDate(o.measured_at)}, belum ada order sejak itu</>)}
              {actions(o, { kind: 'opportunity', templateName: 'Rekomendasi setelah cek kulit' }, { kind: 'opportunity', ref: o.analysis_id })}
            </>
          )} keyOf={(o) => o.customer_id} />
          <TaskGroup icon={TrendingDown} title="Perlu perhatian (61–120 hari tidak belanja)" items={t.at_risk} render={(r) => (
            <>
              {who(r, <>Terakhir belanja {formatDate(r.last_at)} · {formatRupiah(r.spend_12m)} setahun</>)}
              {actions(r, { kind: 'at_risk', templateName: 'Ajakan cek kulit ulang' }, { kind: 'at_risk', ref: today.slice(0, 7) })}
            </>
          )} keyOf={(r) => r.customer_id} />
          <TaskGroup icon={UserRoundPen} title="Lengkapi data member" items={t.incomplete} render={(c) => (
            <>
              {who(c, <>{c.last_at ? `Belanja ${formatDate(c.last_at)} · ` : ''}kurang {c.missing.map((m) => MISSING_LABEL[m]).join(', ')}</>)}
              {actions(c, { kind: 'complete_data', templateName: 'Lengkapi data member' }, { kind: 'complete_data', ref: today.slice(0, 7) },
                <button className="btn-ghost btn-sm" onClick={() => setCompleting({ id: c.customer_id, focus: c.missing[0] })}>
                  <UserRoundPen className="size-3.5 text-navy-600" aria-hidden />Lengkapi
                </button>)}
            </>
          )} keyOf={(c) => c.customer_id} />
        </div>
      )}
      {t && total > 0 && (() => {
        const empty = ([[t.due, 'follow up jatuh tempo'], [t.birthdays, 'ulang tahun'], [t.new_members, 'member baru'], [t.rules, 'saran otomatis'],
          [t.opportunities, 'cek kulit belum belanja'], [t.at_risk, 'perlu perhatian'], [t.incomplete, 'data belum lengkap']] as const)
          .filter(([xs]) => xs.length === 0).map(([, label]) => label);
        return empty.length > 0 && <p className="px-1 text-xs text-slate-500">Tidak ada hari ini: {empty.join(' · ')}.</p>;
      })()}

      {completing && <EditCustomerById customerId={completing.id} focus={completing.focus} onClose={() => setCompleting(null)} />}
      {compose && <ComposeSheet customer={compose.customer} prefill={compose.prefill} onClose={() => setCompose(null)} />}
    </div>
  );
}

function TaskGroup<T>({ icon: I, title, items, render, keyOf, hint, limit = 5 }: {
  icon: LucideIcon; title: string; items: T[]; render: (x: T) => ReactNode; keyOf: (x: T) => string; hint?: ReactNode; limit?: number;
}) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null; // empty groups are listed in one line under the board
  const shown = all ? items : items.slice(0, limit);
  return (
    <section className="card space-y-1.5">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <I className="size-4 text-navy-600" aria-hidden />{title}
        <Badge tone="navy">{items.length}</Badge>
        {hint && <span className="ml-auto text-xs font-normal">{hint}</span>}
      </h2>
      <ul className="divide-y divide-slate-100">
        {shown.map((x) => <li key={keyOf(x)} className="flex items-center gap-3 py-2">{render(x)}</li>)}
      </ul>
      {items.length > limit && (
        <button className="flex min-h-9 w-full cursor-pointer items-center justify-center gap-1 rounded-lg text-sm font-medium text-navy-600 hover:bg-slate-50 pointer-coarse:min-h-11"
          onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? 'Tampilkan lebih sedikit' : `Lihat semua (${items.length})`}
          <ChevronDown className={`size-4 transition-transform duration-200 ${all ? 'rotate-180' : ''}`} aria-hidden />
        </button>
      )}
    </section>
  );
}

/** Follow-up form in a sheet, with the customer's latest skin result for the message and product suggestions. */
function ComposeSheet({ customer, prefill, onClose }: { customer: Base; prefill: FollowupPrefill; onClose: () => void }) {
  const analyses = useAnalyses(customer.customer_id);
  const last = analyses.data?.[analyses.data.length - 1];
  const lastCheck = last ? { measured_at: last.measured_at, skin_type: last.skin_type, moisture_total: last.moisture_total, bad: badMetrics(last) } : null;
  return (
    <Sheet open onClose={onClose} title={`Follow up · ${customer.name}`}>
      {analyses.isLoading ? <Skeleton className="h-40 w-full" /> : (
        <FollowupForm customer={{ id: customer.customer_id, name: customer.name, do_not_contact: customer.do_not_contact }}
          lastCheck={lastCheck} check={latestCheck(analyses.data)} prefill={prefill} onDone={onClose} />
      )}
    </Sheet>
  );
}
