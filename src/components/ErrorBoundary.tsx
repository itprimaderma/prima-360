// F20: a page that crashes shows a friendly message (menu stays usable) and the error is reported.
// After a new release, an old tab may fail to load a page chunk: then we offer a reload instead.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { isChunkLoadError, reportError } from '../lib/errorReporter';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) { return { error }; }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    if (!isChunkLoadError(error)) void reportError(error, info.componentStack ?? undefined);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const update = isChunkLoadError(this.state.error);
    return (
      <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
        <span className={`flex size-12 items-center justify-center rounded-full ${update ? 'bg-navy-50 text-navy-600' : 'bg-amber-50 text-amber-700'}`}>
          {update ? <RefreshCw className="size-6" aria-hidden /> : <TriangleAlert className="size-6" aria-hidden />}
        </span>
        <h2 className="text-lg font-semibold text-ink">{update ? 'Versi baru tersedia' : 'Halaman ini mengalami gangguan'}</h2>
        <p className="text-sm text-slate-600">
          {update ? 'Aplikasi baru saja diperbarui. Muat ulang untuk memakai versi terbaru.'
            : 'Kesalahan sudah dicatat otomatis untuk admin. Coba muat ulang; bila terus terjadi, beri tahu admin apa yang sedang Anda lakukan.'}
        </p>
        <button className="btn-primary" onClick={() => location.reload()}><RefreshCw className="size-4" aria-hidden />Muat ulang</button>
      </div>
    );
  }
}
