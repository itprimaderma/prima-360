import { NavLink, Outlet } from 'react-router';
import { useAuth } from '../features/auth/AuthProvider';
import { ROLE_LABEL, type Role } from '../lib/username';

interface NavItem { to: string; label: string; roles: Role[] }

const NAV: NavItem[] = [
  { to: '/', label: 'Ringkasan', roles: ['admin', 'ba', 'developer'] },
  { to: '/pelanggan', label: 'Pelanggan', roles: ['admin', 'ba', 'developer'] },
  { to: '/unggah-linevu', label: 'Unggah LineVu', roles: ['admin', 'ba'] },
  { to: '/review', label: 'Review Penggabungan', roles: ['admin', 'ba', 'developer'] },
  { to: '/followup', label: 'Follow Up', roles: ['admin', 'ba', 'developer'] },
  { to: '/template', label: 'Template WA', roles: ['admin', 'ba', 'developer'] },
  { to: '/sinkronisasi', label: 'Sinkronisasi', roles: ['admin', 'ba', 'developer'] },
  { to: '/pengguna', label: 'Pengguna', roles: ['admin'] },
  { to: '/penyimpanan', label: 'Penyimpanan', roles: ['admin', 'developer'] },
];

export function Layout() {
  const { profile, signOut } = useAuth();
  if (!profile) return null;
  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <aside className="border-b border-stone-200 bg-white md:w-56 md:border-r md:border-b-0">
        <div className="p-4 text-lg font-semibold">Prima 360</div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col" aria-label="Menu utama">
          {NAV.filter((n) => n.roles.includes(profile.role)).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'}
              className={({ isActive }) => `btn justify-start ${isActive ? 'bg-brand-50 text-brand-700' : 'hover:bg-stone-100'}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="flex flex-1 flex-col">
        <header className="flex items-center justify-end gap-3 border-b border-stone-200 bg-white px-4 py-2">
          <span className="text-sm text-stone-600">
            {profile.full_name || profile.username} · <span className="font-medium">{ROLE_LABEL[profile.role]}</span>
          </span>
          <button className="btn-ghost" onClick={() => signOut()}>Keluar</button>
        </header>
        <main className="flex-1 p-4 md:p-6"><Outlet /></main>
      </div>
    </div>
  );
}
