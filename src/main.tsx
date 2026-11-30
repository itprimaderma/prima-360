import { StrictMode, Suspense, lazy, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { installErrorReporter } from './lib/errorReporter';
import { AuthProvider, useAuth } from './features/auth/AuthProvider';
import { LoginPage } from './features/auth/LoginPage';
import { UsersPage } from './features/admin/UsersPage';
import { SyncPage } from './features/sync/SyncPage';
// heavy (pdf.js, Tesseract): loaded only when opened
const UploadPage = lazy(() => import('./features/linevu/UploadPage').then((m) => ({ default: m.UploadPage })));
const TasksPage = lazy(() => import('./features/tasks/TasksPage').then((m) => ({ default: m.TasksPage })));
const RulesPage = lazy(() => import('./features/rules/RulesPage').then((m) => ({ default: m.RulesPage })));
const HomePage = lazy(() => import('./features/dashboard/HomePage').then((m) => ({ default: m.HomePage })));
const FollowupsPage = lazy(() => import('./features/followups/FollowupsPage').then((m) => ({ default: m.FollowupsPage })));
const TemplatesPage = lazy(() => import('./features/followups/TemplatesPage').then((m) => ({ default: m.TemplatesPage })));
const DataQualityPage = lazy(() => import('./features/admin/DataQualityPage').then((m) => ({ default: m.DataQualityPage })));
const AuditPage = lazy(() => import('./features/admin/AuditPage').then((m) => ({ default: m.AuditPage })));
const StoragePage = lazy(() => import('./features/admin/StoragePage').then((m) => ({ default: m.StoragePage })));
const CustomersPage = lazy(() => import('./features/customers/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const CustomerPage = lazy(() => import('./features/customers/CustomerPage').then((m) => ({ default: m.CustomerPage })));
const ReviewPage = lazy(() => import('./features/linevu/ReviewPage').then((m) => ({ default: m.ReviewPage })));
const page = (el: ReactNode) => <Suspense fallback={<p className="p-6 text-slate-500">Memuat…</p>}>{el}</Suspense>;
import { Layout } from './app/Layout';
import { ToastProvider } from './components/toast';
import { QuickViewProvider } from './features/customers/QuickView';
import type { Role } from './lib/username';

installErrorReporter();
// E17: installable app + offline page (production only; in dev a service worker would get in the way of HMR)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

function RequireAuth({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { loading, profile } = useAuth();
  if (loading) return <p className="p-6 text-slate-500">Memuat…</p>;
  if (!profile) return <Navigate to="/masuk" replace />;
  if (roles && !roles.includes(profile.role)) return <p className="p-6">Anda tidak punya akses ke halaman ini.</p>;
  return children;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <ToastProvider>
          <QuickViewProvider>
          <Routes>
            <Route path="/masuk" element={<LoginPage />} />
            <Route element={<RequireAuth><Layout /></RequireAuth>}>
              <Route index element={page(<HomePage />)} />
              <Route path="tugas" element={page(<TasksPage />)} />
              <Route path="aturan" element={page(<RulesPage />)} />
              <Route path="pelanggan" element={page(<CustomersPage />)} />
              <Route path="pelanggan/:id" element={page(<CustomerPage />)} />
              <Route path="unggah-linevu" element={<RequireAuth roles={['admin', 'ba']}>{page(<UploadPage />)}</RequireAuth>} />
              <Route path="review" element={<RequireAuth roles={['admin', 'ba', 'developer']}>{page(<ReviewPage />)}</RequireAuth>} />
              <Route path="followup" element={page(<FollowupsPage />)} />
              <Route path="template" element={page(<TemplatesPage />)} />
              <Route path="kualitas-data" element={<RequireAuth roles={['admin', 'developer']}>{page(<DataQualityPage />)}</RequireAuth>} />
              <Route path="penyimpanan" element={<RequireAuth roles={['admin', 'developer']}>{page(<StoragePage />)}</RequireAuth>} />
              <Route path="audit" element={<RequireAuth roles={['admin', 'developer']}>{page(<AuditPage />)}</RequireAuth>} />
              <Route path="sinkronisasi" element={<SyncPage />} />
              <Route path="pengguna" element={<RequireAuth roles={['admin']}><UsersPage /></RequireAuth>} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </QuickViewProvider>
          </ToastProvider>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
