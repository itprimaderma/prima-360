// App shell: grouped sidebar (full ≥ lg, icon rail on tablets, drawer on phones) + top bar with quick customer search.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { BadgeCheck, CircleHelp, Command, LogOut, Menu, Search, X } from 'lucide-react';
import { useGuide } from './Guide';
import { NAV } from './nav';
import { useAuth } from '../features/auth/AuthProvider';
import { useOpenCustomer } from '../features/customers/QuickView';
import { supabase } from '../lib/supabase';
import { ROLE_LABEL, type Role } from '../lib/username';
import { Avatar } from '../components/ui';
import { ErrorBoundary } from '../components/ErrorBoundary';

function Brand({ compact }: { compact?: boolean }) {
  return (
    <div className={`flex items-center gap-2.5 ${compact ? 'justify-center' : ''}`}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-navy-600 text-sm font-bold text-brand-300" aria-hidden>P</span>
      {!compact && (
        <span className="leading-tight">
          <span className="block text-[15px] font-semibold text-ink">Prima 360</span>
          <span className="block text-xs text-slate-500">Primaderma Center</span>
        </span>
      )}
    </div>
  );
}

/** Menu badges (Sprint 2, A5): tasks waiting and the LineVu review queue; BAs count their own tasks. */
export function useNavCounts(role: Role | undefined) {
  return useQuery({
    queryKey: ['nav_counts', role],
    enabled: !!role,
    refetchInterval: 120_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('nav_counts', { p_mine: role === 'ba' });
      if (error) throw error;
      return data as { tasks: number; review: number };
    },
  });
}

function Nav({ role, compact, onNavigate }: { role: Role; compact?: boolean; onNavigate?: () => void }) {
  const counts = useNavCounts(role).data;
  return (
    <nav aria-label="Menu utama" className="flex flex-col gap-5">
      {NAV.map(({ group, items }) => {
        const visible = items.filter((n) => n.roles.includes(role));
        if (!visible.length) return null;
        return (
          <div key={group}>
            {!compact && <div className="eyebrow mb-1.5 px-3">{group}</div>}
            <ul className="flex flex-col gap-0.5">
              {visible.map(({ to, label, icon: I, badge }) => {
                const n = badge ? counts?.[badge] ?? 0 : 0;
                return (
                <li key={to}>
                  <NavLink to={to} end={to === '/'} onClick={onNavigate} title={compact ? label : undefined}
                    aria-label={compact ? `${label}${n ? ` (${n})` : ''}` : undefined}
                    className={({ isActive }) => `group relative flex min-h-11 items-center gap-3 rounded-lg text-sm font-medium transition-colors duration-150 ${compact ? 'justify-center px-0' : 'px-3'} ${
                      isActive ? 'bg-brand-50 text-navy-700' : 'text-slate-600 hover:bg-slate-100 hover:text-ink'}`}>
                    {({ isActive }) => (
                      <>
                        {isActive && <span aria-hidden className="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-brand-300" />}
                        <I className={`size-5 shrink-0 ${isActive ? 'text-navy-600' : 'text-slate-400 group-hover:text-slate-600'}`} aria-hidden />
                        {!compact && <span className="flex-1 truncate">{label}</span>}
                        {n > 0 && (compact
                          ? <span aria-hidden className="absolute top-2 right-3 size-2.5 rounded-full bg-brand-500 ring-2 ring-white" />
                          : <span className="rounded-full bg-brand-300 px-2 py-0.5 text-xs font-semibold text-navy-700 tabular-nums">{n > 99 ? '99+' : n}</span>)}
                      </>
                    )}
                  </NavLink>
                </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

interface Hit { id: string; display_name: string; phone: string | null; phone_status: string; member_since: string | null; is_store: boolean }

/** Top-bar search (Sprint 2, A1): results while typing; Enter/click opens the customer card; "all results" → list. */
function QuickSearch() {
  const navigate = useNavigate();
  const openCustomer = useOpenCustomer();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  const hits = useQuery({
    queryKey: ['quick_search', term],
    enabled: term.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('customer_search', { p_q: term, p_segment: 'all', p_limit: 6 });
      if (error) throw error;
      return data as (Hit & { total_count: number })[];
    },
  });
  const rows = term.length >= 2 ? hits.data ?? [] : [];
  const all = () => { navigate(`/pelanggan?segmen=all&q=${encodeURIComponent(q.trim())}`); setOpen(false); };
  const pick = (h: Hit) => { openCustomer(h.id); setOpen(false); setQ(''); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, rows.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[active]) pick(rows[active]); else if (q.trim()) all(); }
    else if (e.key === 'Escape') setOpen(false);
  };
  return (
    <div ref={box} role="search" className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <label htmlFor="quick-search" className="sr-only">Cari pelanggan</label>
      <input id="quick-search" type="search" value={q} autoComplete="off" role="combobox" aria-expanded={open && term.length >= 2}
        aria-controls="quick-search-list" aria-activedescendant={open && rows[active] ? `qs-${rows[active].id}` : undefined}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }} onFocus={() => setOpen(true)} onKeyDown={onKey}
        placeholder="Cari pelanggan…" className="input min-h-10 rounded-full bg-slate-50 pl-9" />
      {open && term.length >= 2 && (
        <div className="fixed inset-x-4 top-16 z-40 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-0 sm:top-12">
          <ul id="quick-search-list" role="listbox" aria-label="Hasil pencarian">
            {hits.isFetching && rows.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">Mencari…</li>}
            {!hits.isFetching && rows.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">Tidak ada pelanggan yang cocok.</li>}
            {rows.map((h, i) => (
              <li key={h.id} id={`qs-${h.id}`} role="option" aria-selected={i === active}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(h); }}
                className={`flex cursor-pointer items-center gap-3 px-4 py-2.5 ${i === active ? 'bg-brand-50' : ''}`}>
                <Avatar name={h.display_name} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{h.display_name}</span>
                  <span className="block text-xs text-slate-500 tabular-nums">{h.phone ?? (h.phone_status === 'masked' ? 'HP tersamar' : 'Tanpa HP')}</span>
                </span>
                {h.member_since && <BadgeCheck className="size-4 text-brand-700" aria-label="Member" />}
              </li>
            ))}
          </ul>
          <button onMouseDown={(e) => { e.preventDefault(); all(); }}
            className={`w-full cursor-pointer border-t border-slate-100 px-4 py-2.5 text-left text-sm font-medium text-navy-600 hover:bg-slate-50 ${active === rows.length ? 'bg-slate-50' : ''}`}>
            Lihat semua hasil untuk “{q.trim()}”
          </button>
        </div>
      )}
    </div>
  );
}

export function Layout() {
  const { profile, signOut } = useAuth();
  const [drawer, setDrawer] = useState(false);
  const location = useLocation();
  useEffect(() => setDrawer(false), [location.pathname]);
  const guide = useGuide(profile?.role ?? 'ba', profile?.id ?? '', signOut);
  if (!profile) return null;
  const name = profile.full_name || profile.username;

  const userCard = (compact?: boolean) => (
    <div className={`flex items-center gap-3 ${compact ? 'flex-col' : ''}`}>
      <Avatar name={name} size="sm" />
      {!compact && (
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-sm font-medium text-ink">{name}</div>
          <div className="text-xs text-slate-500">{ROLE_LABEL[profile.role]}</div>
        </div>
      )}
      <button className="btn-ghost btn-sm size-9 px-0" onClick={() => signOut()} title="Keluar" aria-label="Keluar"><LogOut className="size-4" aria-hidden /></button>
    </div>
  );

  return (
    <div className="flex min-h-full">
      {/* sidebar: icon rail on tablets (md), full on desktop (lg) */}
      <aside className="sticky top-0 hidden h-screen shrink-0 flex-col border-r border-slate-200 bg-white md:flex md:w-[76px] lg:w-64">
        <div className="flex h-16 items-center border-b border-slate-100 px-3 lg:px-5">
          <div className="hidden lg:block"><Brand /></div><div className="mx-auto lg:hidden"><Brand compact /></div>
        </div>
        <div className="flex-1 overflow-y-auto px-2.5 py-4 lg:px-3">
          <div className="hidden lg:block"><Nav role={profile.role} /></div>
          <div className="lg:hidden"><Nav role={profile.role} compact /></div>
        </div>
        <div className="border-t border-slate-100 p-3">
          <div className="hidden lg:block">{userCard()}</div><div className="lg:hidden">{userCard(true)}</div>
        </div>
      </aside>

      {/* drawer on phones */}
      {drawer && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-slate-900/40" aria-label="Tutup menu" onClick={() => setDrawer(false)} />
          <div className="relative flex h-full w-72 flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-100 px-4">
              <Brand />
              <button className="btn-ghost btn-sm size-9 px-0" onClick={() => setDrawer(false)} aria-label="Tutup menu"><X className="size-4" /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-3"><Nav role={profile.role} /></div>
            <div className="border-t border-slate-100 p-3">{userCard()}</div>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur md:px-8">
          <button className="btn-ghost btn-sm size-10 px-0 md:hidden" onClick={() => setDrawer(true)} aria-label="Buka menu"><Menu className="size-5" /></button>
          <div className="md:hidden"><Brand compact /></div>
          <QuickSearch />
          <div className="ml-auto flex items-center gap-1">
            <button className="btn-ghost btn-sm min-h-10 gap-2 border-transparent px-2.5 text-slate-600" onClick={guide.openPalette} title="Perintah cepat (Ctrl + K)" aria-label="Perintah cepat (Ctrl + K)">
              <Command className="size-4" aria-hidden /><kbd className="hidden font-sans text-xs text-slate-500 lg:inline">Ctrl K</kbd>
            </button>
            <button className="btn-ghost btn-sm min-h-10 gap-2 border-transparent px-2.5 text-slate-600" onClick={guide.openHelp} title="Bantuan halaman ini (?)" aria-label="Bantuan halaman ini">
              <CircleHelp className="size-4" aria-hidden /><span className="hidden lg:inline">Bantuan</span>
            </button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 md:px-8 md:py-8"><ErrorBoundary key={location.pathname}><Outlet /></ErrorBoundary></main>
      </div>
      {guide.overlays}
    </div>
  );
}
