// App shell: grouped sidebar (full ≥ lg, icon rail on tablets, drawer on phones) + top bar with quick customer search.
import { useEffect, useState, type FormEvent } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import {
  ClipboardCheck, FileUp, GitMerge, HardDrive, LayoutDashboard, LogOut, Menu, MessageCircle, MessageSquareText,
  RefreshCw, Search, UserCog, Users, X, type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../features/auth/AuthProvider';
import { ROLE_LABEL, type Role } from '../lib/username';
import { Avatar } from '../components/ui';

interface NavItem { to: string; label: string; icon: LucideIcon; roles: Role[] }
const ALL: Role[] = ['admin', 'ba', 'developer'];
const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: 'Operasional',
    items: [
      { to: '/', label: 'Ringkasan', icon: LayoutDashboard, roles: ALL },
      { to: '/pelanggan', label: 'Pelanggan', icon: Users, roles: ALL },
      { to: '/unggah-linevu', label: 'Unggah LineVu', icon: FileUp, roles: ['admin', 'ba'] },
      { to: '/review', label: 'Review Penggabungan', icon: GitMerge, roles: ALL },
      { to: '/followup', label: 'Follow Up', icon: MessageCircle, roles: ALL },
    ],
  },
  {
    group: 'Pengaturan',
    items: [
      { to: '/kualitas-data', label: 'Kualitas Data', icon: ClipboardCheck, roles: ['admin', 'developer'] },
      { to: '/template', label: 'Template WA', icon: MessageSquareText, roles: ALL },
      { to: '/sinkronisasi', label: 'Sinkronisasi', icon: RefreshCw, roles: ALL },
      { to: '/pengguna', label: 'Pengguna', icon: UserCog, roles: ['admin'] },
      { to: '/penyimpanan', label: 'Penyimpanan', icon: HardDrive, roles: ['admin', 'developer'] },
    ],
  },
];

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

function Nav({ role, compact, onNavigate }: { role: Role; compact?: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Menu utama" className="flex flex-col gap-5">
      {NAV.map(({ group, items }) => {
        const visible = items.filter((n) => n.roles.includes(role));
        if (!visible.length) return null;
        return (
          <div key={group}>
            {!compact && <div className="eyebrow mb-1.5 px-3">{group}</div>}
            <ul className="flex flex-col gap-0.5">
              {visible.map(({ to, label, icon: I }) => (
                <li key={to}>
                  <NavLink to={to} end={to === '/'} onClick={onNavigate} title={compact ? label : undefined} aria-label={compact ? label : undefined}
                    className={({ isActive }) => `group relative flex min-h-11 items-center gap-3 rounded-lg text-sm font-medium transition-colors duration-150 ${compact ? 'justify-center px-0' : 'px-3'} ${
                      isActive ? 'bg-brand-50 text-navy-700' : 'text-slate-600 hover:bg-slate-100 hover:text-ink'}`}>
                    {({ isActive }) => (
                      <>
                        {isActive && <span aria-hidden className="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-brand-300" />}
                        <I className={`size-5 shrink-0 ${isActive ? 'text-navy-600' : 'text-slate-400 group-hover:text-slate-600'}`} aria-hidden />
                        {!compact && <span className="truncate">{label}</span>}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** Top-bar search: name or phone → customer list (BA at the counter). */
function QuickSearch() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const submit = (e: FormEvent) => { e.preventDefault(); if (q.trim()) navigate(`/pelanggan?q=${encodeURIComponent(q.trim())}`); setQ(''); };
  return (
    <form role="search" onSubmit={submit} className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <label htmlFor="quick-search" className="sr-only">Cari pelanggan</label>
      <input id="quick-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari pelanggan: nama atau nomor HP…"
        className="input min-h-10 rounded-full bg-slate-50 pl-9" />
    </form>
  );
}

export function Layout() {
  const { profile, signOut } = useAuth();
  const [drawer, setDrawer] = useState(false);
  const location = useLocation();
  useEffect(() => setDrawer(false), [location.pathname]);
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
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 md:px-8 md:py-8"><Outlet /></main>
      </div>
    </div>
  );
}
