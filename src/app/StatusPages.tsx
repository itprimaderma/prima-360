// Loading, "no access" and "not found" states shared by every route.
import { Link } from 'react-router';
import { Compass, Loader2, Lock } from 'lucide-react';
import { EmptyState } from '../components/ui';

export function PageLoading() {
  return (
    <div className="flex items-center gap-2 p-6 text-sm text-slate-500" role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden />Memuat…
    </div>
  );
}

export function NoAccess() {
  return (
    <EmptyState icon={Lock} title="Anda tidak punya akses ke halaman ini."
      description="Halaman ini untuk peran lain. Minta super admin mengubah peran Anda bila memang perlu."
      action={<Link to="/" className="btn-ghost btn-sm">Ke Ringkasan</Link>} />
  );
}

export function NotFound() {
  return (
    <div className="space-y-3">
      <h1 className="sr-only">Halaman tidak ditemukan</h1>
      <EmptyState icon={Compass} title="Halaman tidak ditemukan" description="Alamatnya mungkin salah ketik atau halamannya sudah dipindah. Pakai menu, atau tekan Ctrl + K untuk mencari halaman."
        action={<Link to="/" className="btn-ghost btn-sm">Ke Ringkasan</Link>} />
    </div>
  );
}
