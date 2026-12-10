import { StrictMode, Suspense, lazy, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { installErrorReporter } from './lib/errorReporter';
import type { Role } from './domain/username';
import { AuthProvider, useAuth } from './features/auth/AuthProvider';
import { ToastProvider } from './components/toast';
import { QuickViewProvider } from './features/customers/QuickView';
import { Layout } from './app/Layout';
import { NoAccess, NotFound, PageLoading } from './app/StatusPages';
import { PAGES, pageFor } from './app/routes';

installErrorReporter();
// E17: installable app + offline page (production only; in dev a service worker would get in the way of HMR)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

// every page is code-split (the login page too); the route table lives in src/app/routes.ts
const LoginPage = lazy(() => import('./features/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const PublicFormPage = lazy(() => import('./features/forms/PublicFormPage').then((m) => ({ default: m.PublicFormPage })));
const PAGE_COMPONENTS = new Map(PAGES.map((p) => [p.to, lazy(p.load)]));
const page = (el: ReactNode) => <Suspense fallback={<PageLoading />}>{el}</Suspense>;

/** Signed in (and, when given, one of `roles`); otherwise to the login page or a clear "no access" page. */
function RequireAuth({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { loading, profile } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoading />;
  if (!profile) return <Navigate to="/masuk" replace state={{ from: location.pathname + location.search }} />;
  if (roles && !roles.includes(profile.role)) return <NoAccess />;
  return children;
}

/** Browser tab title per page ("Pelanggan · Prima 360"). */
function TitleSync() {
  const { pathname } = useLocation();
  useEffect(() => {
    const label = pathname === '/masuk' ? 'Masuk' : pathname === '/isi-data' ? 'Data pelanggan' : pageFor(pathname)?.label;
    document.title = label ? `${label} · Prima 360` : 'Prima 360';
  }, [pathname]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <TitleSync />
          <ToastProvider>
            <QuickViewProvider>
              <Routes>
                <Route path="/masuk" element={page(<LoginPage />)} />
                {/* public: the customer form behind the QR at the till (no login) */}
                <Route path="/isi-data" element={page(<PublicFormPage />)} />
                <Route element={<RequireAuth><Layout /></RequireAuth>}>
                  {PAGES.map((p) => {
                    const Page = PAGE_COMPONENTS.get(p.to)!;
                    const element = <RequireAuth roles={p.roles}>{page(<Page />)}</RequireAuth>;
                    return p.to === '/' ? <Route key={p.to} index element={element} /> : <Route key={p.to} path={p.to.slice(1)} element={element} />;
                  })}
                  {/* the import page's old address (bookmarks) */}
                  <Route path="unggah-linevu" element={<Navigate to="/analisis-kulit/tambah" replace />} />
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Routes>
            </QuickViewProvider>
          </ToastProvider>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
