// E18 command palette (Ctrl/⌘ + K), E19 page help (key ?) and first-time tour. Mounted once in Layout.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BadgeCheck, CircleHelp, Compass, CornerDownLeft, LogOut, Search, Sparkles, type LucideIcon } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { looksLikePhone, matches, rank } from '../lib/match';
import type { Role } from '../lib/username';
import { useOpenCustomer } from '../features/customers/QuickView';
import { Avatar, Sheet } from '../components/ui';
import { navFor } from './nav';
import { helpFor, tourFor } from './help';

type Item =
  | { kind: 'page'; id: string; label: string; hint: string; icon: LucideIcon; run: () => void }
  | { kind: 'action'; id: string; label: string; hint: string; icon: LucideIcon; run: () => void }
  | { kind: 'customer'; id: string; label: string; hint: string; member: boolean; run: () => void };

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

const TOUR_KEY = (userId: string) => `prima360.tour.v1.${userId}`;
// `prima360.tour.skip` is set by the E2E tests so the tour never covers the page under test
const seenTour = (userId: string) => { try { return localStorage.getItem(TOUR_KEY(userId)) === '1' || localStorage.getItem('prima360.tour.skip') === '1'; } catch { return true; } };
const markTour = (userId: string) => { try { localStorage.setItem(TOUR_KEY(userId), '1'); } catch { /* private mode: show again next time */ } };

/** Global shortcuts + the three overlays; the returned openers are for the top bar buttons. */
export function useGuide(role: Role, userId: string, signOut: () => void) {
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [tour, setTour] = useState(() => !seenTour(userId));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((v) => !v); }
      else if (e.key === '?' && !isTyping(e.target) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); setHelp(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const overlays = (
    <>
      {palette && <CommandPalette role={role} onClose={() => setPalette(false)} onHelp={() => setHelp(true)} onTour={() => setTour(true)} onSignOut={signOut} />}
      <HelpSheet open={help} onClose={() => setHelp(false)} onTour={() => { setHelp(false); setTour(true); }} />
      {tour && <Tour role={role} onDone={() => { markTour(userId); setTour(false); }} />}
    </>
  );
  return { openPalette: () => setPalette(true), openHelp: () => setHelp(true), overlays };
}

function CommandPalette({ role, onClose, onHelp, onTour, onSignOut }: { role: Role; onClose: () => void; onHelp: () => void; onTour: () => void; onSignOut: () => void }) {
  const navigate = useNavigate();
  const openCustomer = useOpenCustomer();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; prev?.focus?.(); };
  }, []);

  const customers = useQuery({
    queryKey: ['quick_search', term, 'palette'],
    enabled: term.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('customer_search', { p_q: term, p_segment: 'all', p_limit: 6 });
      if (error) throw error;
      return data as { id: string; display_name: string; phone: string | null; phone_status: string; member_since: string | null }[];
    },
  });

  const items = useMemo<Item[]>(() => {
    const close = (fn: () => void) => () => { onClose(); fn(); };
    const pages: Item[] = navFor(role)
      .filter((n) => matches(q, n.label, n.keywords))
      .sort((a, b) => rank(q, a.label) - rank(q, b.label))
      .map((n) => ({ kind: 'page', id: `page:${n.to}`, label: n.label, hint: 'Halaman', icon: n.icon, run: close(() => navigate(n.to)) }));
    const actions: Item[] = ([
      { kind: 'action', id: 'act:help', label: 'Bantuan halaman ini', hint: 'Tombol ?', icon: CircleHelp, run: close(onHelp) },
      { kind: 'action', id: 'act:tour', label: 'Ulangi panduan awal', hint: 'Tur singkat', icon: Compass, run: close(onTour) },
      { kind: 'action', id: 'act:logout', label: 'Keluar', hint: 'Akun', icon: LogOut, run: close(onSignOut) },
    ] satisfies Item[]).filter((a) => matches(q, a.label, a.hint, 'panduan tour logout'));
    const people: Item[] = term.length >= 2 && term === q.trim()
      ? (customers.data ?? []).map((c) => ({
          kind: 'customer', id: `cust:${c.id}`, label: c.display_name, member: !!c.member_since,
          hint: c.phone ?? (c.phone_status === 'masked' ? 'HP tersamar' : 'Tanpa HP'), run: close(() => openCustomer(c.id)),
        }))
      : [];
    const all: Item[] = q.trim().length >= 2
      ? [{ kind: 'action', id: 'act:all', label: `Cari “${q.trim()}” di daftar pelanggan`, hint: 'Semua hasil', icon: Search,
          run: close(() => navigate(`/pelanggan?segmen=all&q=${encodeURIComponent(q.trim())}`)) }]
      : [];
    return looksLikePhone(q) ? [...people, ...all, ...pages, ...actions] : [...pages, ...people, ...all, ...actions];
  }, [q, term, customers.data, role, navigate, openCustomer, onClose, onHelp, onTour, onSignOut]);

  useEffect(() => { setActive(0); }, [q]);
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); items[active]?.run(); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  const section = (i: number) => {
    const it = items[i], prev = items[i - 1];
    const name = (x: Item) => (x.kind === 'page' ? 'Halaman' : x.kind === 'customer' ? 'Pelanggan' : 'Perintah');
    return !prev || name(prev) !== name(it) ? name(it) : null;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Perintah cepat">
      <button className="absolute inset-0 cursor-default bg-slate-900/40" aria-label="Tutup" tabIndex={-1} onClick={onClose} />
      <div className="relative flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" onKeyDown={onKey}>
        <div className="flex items-center gap-3 border-b border-slate-100 px-4">
          <Search className="size-5 shrink-0 text-slate-400" aria-hidden />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari halaman, pelanggan (nama / HP), atau perintah…"
            role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={items[active] ? `pal-${active}` : undefined}
            aria-label="Perintah cepat" className="min-h-14 flex-1 bg-transparent text-base outline-none placeholder:text-slate-400" />
          <kbd className="hidden rounded border border-slate-200 px-1.5 py-0.5 text-xs text-slate-500 sm:block">Esc</kbd>
        </div>
        <ul id="palette-list" ref={listRef} role="listbox" aria-label="Hasil" className="flex-1 overflow-y-auto p-2">
          {items.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-500">{customers.isFetching ? 'Mencari…' : 'Tidak ada yang cocok.'}</li>}
          {items.map((it, i) => {
            const head = section(i);
            const I = it.kind === 'customer' ? null : it.icon;
            return (
              <li key={it.id} role="presentation">
                {head && <div className="eyebrow px-3 pt-3 pb-1.5">{head}</div>}
                <div id={`pal-${i}`} role="option" aria-selected={i === active} onMouseMove={() => setActive(i)} onClick={it.run}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 ${i === active ? 'bg-brand-50' : ''}`}>
                  {I ? <I className={`size-5 shrink-0 ${i === active ? 'text-navy-600' : 'text-slate-400'}`} aria-hidden /> : <Avatar name={it.label} size="sm" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{it.label}</span>
                    {it.kind === 'customer' && <span className="block text-xs text-slate-500 tabular-nums">{it.hint}</span>}
                  </span>
                  {it.kind === 'customer' && it.member && <BadgeCheck className="size-4 text-brand-700" aria-label="Member" />}
                  {it.kind !== 'customer' && <span className="text-xs text-slate-400">{it.hint}</span>}
                  {i === active && <CornerDownLeft className="size-4 text-slate-400" aria-hidden />}
                </div>
              </li>
            );
          })}
          {term.length >= 2 && customers.isFetching && items.length > 0 && <li className="px-3 py-2 text-xs text-slate-400">Mencari pelanggan…</li>}
        </ul>
        <div className="hidden items-center gap-4 border-t border-slate-100 px-4 py-2 text-xs text-slate-500 sm:flex">
          <span><kbd className="font-sans">↑</kbd> <kbd className="font-sans">↓</kbd> pilih</span><span><kbd className="font-sans">Enter</kbd> buka</span><span><kbd className="font-sans">?</kbd> bantuan</span>
        </div>
      </div>
    </div>
  );
}

function HelpSheet({ open, onClose, onTour }: { open: boolean; onClose: () => void; onTour: () => void }) {
  const { pathname } = useLocation();
  const h = helpFor(pathname);
  return (
    <Sheet open={open} onClose={onClose} title={h ? `Bantuan: ${h.title}` : 'Bantuan'}>
      <div className="space-y-6 text-sm">
        {h ? (
          <section className="space-y-3">
            <p className="text-slate-700">{h.intro}</p>
            <ul className="space-y-2">
              {h.tips.map((t) => <li key={t} className="flex gap-2.5"><ArrowRight className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden /><span className="text-slate-700">{t}</span></li>)}
            </ul>
          </section>
        ) : <p className="text-slate-600">Belum ada bantuan khusus untuk halaman ini.</p>}
        <section className="space-y-2 rounded-xl bg-slate-50 p-4">
          <h3 className="font-semibold text-ink">Pintasan</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-slate-700">
            <dt><kbd className="rounded border border-slate-300 bg-white px-1.5 text-xs">Ctrl</kbd> + <kbd className="rounded border border-slate-300 bg-white px-1.5 text-xs">K</kbd></dt><dd>Perintah cepat: cari pelanggan atau buka halaman</dd>
            <dt><kbd className="rounded border border-slate-300 bg-white px-1.5 text-xs">?</kbd></dt><dd>Bantuan halaman ini</dd>
            <dt><kbd className="rounded border border-slate-300 bg-white px-1.5 text-xs">Esc</kbd></dt><dd>Tutup jendela</dd>
          </dl>
        </section>
        <button className="btn-ghost w-full" onClick={onTour}><Compass className="size-4" aria-hidden />Ulangi panduan awal</button>
      </div>
    </Sheet>
  );
}

function Tour({ role, onDone }: { role: Role; onDone: () => void }) {
  const steps = tourFor(role);
  const [i, setI] = useState(0);
  const last = i === steps.length - 1;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, [i]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onDone(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDone]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <div className="absolute inset-0 bg-slate-900/40" aria-hidden />
      <div ref={ref} tabIndex={-1} className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl outline-none">
        <span className="flex size-11 items-center justify-center rounded-xl bg-navy-600 text-brand-300"><Sparkles className="size-5" aria-hidden /></span>
        <h2 id="tour-title" className="mt-4 text-lg font-semibold text-ink">{steps[i].title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{steps[i].body}</p>
        <div className="mt-6 flex items-center justify-between gap-3">
          <div className="flex gap-1.5" aria-label={`Langkah ${i + 1} dari ${steps.length}`}>
            {steps.map((s, k) => <span key={s.title} className={`h-1.5 rounded-full transition-all ${k === i ? 'w-5 bg-brand-300' : 'w-1.5 bg-slate-200'}`} />)}
          </div>
          <div className="flex gap-2">
            {!last && <button className="btn-ghost" onClick={onDone}>Lewati</button>}
            {i > 0 && <button className="btn-ghost" onClick={() => setI(i - 1)}>Kembali</button>}
            <button className="btn-primary" onClick={() => (last ? onDone() : setI(i + 1))}>{last ? 'Mulai' : 'Berikutnya'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
