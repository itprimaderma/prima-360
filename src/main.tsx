import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { AuthProvider, useAuth } from './features/auth/AuthProvider';
import { LoginPage } from './features/auth/LoginPage';
import { UsersPage } from './features/admin/UsersPage';
import { Layout } from './app/Layout';
import type { Role } from './lib/username';

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

function RequireAuth({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { loading, profile } = useAuth();
  if (loading) return <p className="p-6 text-stone-500">Memuat…</p>;
  if (!profile) return <Navigate to="/masuk" replace />;
  if (roles && !roles.includes(profile.role)) return <p className="p-6">Anda tidak punya akses ke halaman ini.</p>;
  return children;
}

function Home() {
  const { profile } = useAuth();
  return (
    <div className="max-w-3xl space-y-2">
      <h1 className="text-2xl font-semibold">Selamat datang, {profile?.full_name || profile?.username}</h1>
      <p className="text-stone-600">Dashboard ringkasan akan tersedia di milestone M5.</p>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/masuk" element={<LoginPage />} />
            <Route element={<RequireAuth><Layout /></RequireAuth>}>
              <Route index element={<Home />} />
              <Route path="pengguna" element={<RequireAuth roles={['admin']}><UsersPage /></RequireAuth>} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
