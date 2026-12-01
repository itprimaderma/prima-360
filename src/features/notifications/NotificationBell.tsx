// Notifications (Dec 2026): bell in the top bar. Items come from live data (my_notifications), refreshed every
// minute and when the tab gets focus. Opening the panel marks everything as read; the dots stay until it closes.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bell, CalendarClock, ClipboardList, GitMerge, type LucideIcon } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatRelative } from '../../lib/format';

export type NotificationKind = 'overdue_followup' | 'form' | 'review' | 'sync_failed';
export interface NotificationItem { id: string; kind: NotificationKind; at: string; title: string; body: string | null; link: string; unread: boolean }
interface Notifications { seen_at: string | null; unread: number; total: number; items: NotificationItem[] }

const KIND: Record<NotificationKind, { icon: LucideIcon; tone: string }> = {
  overdue_followup: { icon: CalendarClock, tone: 'bg-red-50 text-red-700' },
  form: { icon: ClipboardList, tone: 'bg-navy-50 text-navy-600' },
  review: { icon: GitMerge, tone: 'bg-violet-50 text-violet-700' },
  sync_failed: { icon: AlertTriangle, tone: 'bg-amber-50 text-amber-700' },
};

export function useNotifications() {
  return useQuery({
    queryKey: ['notifications'],
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_notifications');
      if (error) throw error;
      return data as unknown as Notifications;
    },
  });
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<NotificationItem[] | null>(null); // unread dots as they were when opened
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useNotifications();
  const unread = q.data?.unread ?? 0;
  const seen = useMutation({
    mutationFn: async () => { const { error } = await supabase.rpc('mark_notifications_seen'); if (error) throw error; },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const toggle = () => {
    if (open) { setOpen(false); return; }
    setSnapshot(q.data?.items ?? []);
    setOpen(true);
    if (unread > 0) seen.mutate();
  };
  // close on outside click and Esc (a light popover, not a modal)
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const items = open ? (snapshot ?? q.data?.items ?? []) : [];
  const go = (n: NotificationItem) => { setOpen(false); navigate(n.link); };

  return (
    <div ref={box} className="relative">
      <button ref={button} onClick={toggle} aria-expanded={open} aria-controls="notification-panel"
        aria-label={unread ? `Pemberitahuan, ${unread} belum dibaca` : 'Pemberitahuan'} title="Pemberitahuan"
        className="btn-ghost btn-sm relative min-h-10 border-transparent px-2.5 text-slate-600">
        <Bell className="size-4" aria-hidden />
        {unread > 0 && (
          <span aria-hidden className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-brand-500 px-1 text-[10px] leading-4 font-semibold text-white tabular-nums">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <section id="notification-panel" aria-label="Pemberitahuan"
          className="fixed inset-x-3 top-[60px] z-40 max-h-[70vh] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:top-11 sm:right-0 sm:w-96">
          <header className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5">
            <h2 className="text-sm font-semibold">Pemberitahuan</h2>
            <span className="text-xs text-slate-500">{q.data ? `${q.data.total} aktif` : ''}</span>
          </header>
          {items.length === 0 ? (
            <p className="px-3.5 py-6 text-center text-sm text-slate-500">Tidak ada pemberitahuan. Semua beres.</p>
          ) : (
            <ul className="max-h-[calc(70vh-44px)] divide-y divide-slate-100 overflow-y-auto">
              {items.map((n) => {
                const { icon: I, tone } = KIND[n.kind];
                return (
                  <li key={n.id}>
                    <button onClick={() => go(n)} className="flex w-full cursor-pointer items-start gap-2.5 px-3.5 py-2.5 text-left hover:bg-slate-50 focus-visible:bg-slate-50">
                      <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md ${tone}`}><I className="size-4" aria-hidden /></span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-sm ${n.unread ? 'font-semibold text-ink' : 'text-slate-700'}`}>{n.title}</span>
                        {n.body && <span className="block truncate text-xs text-slate-500">{n.body}</span>}
                        <span className="block text-xs text-slate-500">{formatRelative(n.at)}</span>
                      </span>
                      {n.unread && <span className="mt-2 size-2 shrink-0 rounded-full bg-brand-500"><span className="sr-only">belum dibaca</span></span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
