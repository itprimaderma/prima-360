// Small toast notifications for action feedback (Sprint 2, A5). One live region, auto-dismiss, no dependency.
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle2, Info, X, XCircle } from 'lucide-react';

type Tone = 'success' | 'error' | 'info';
interface Toast { id: number; tone: Tone; text: string }
const Ctx = createContext<(text: string, tone?: Tone) => void>(() => {});
export const useToast = () => useContext(Ctx);

const STYLE: Record<Tone, { cls: string; Icon: typeof Info }> = {
  success: { cls: 'border-emerald-200 text-emerald-900', Icon: CheckCircle2 },
  error: { cls: 'border-red-200 text-red-900', Icon: XCircle },
  info: { cls: 'border-slate-200 text-slate-800', Icon: Info },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((text: string, tone: Tone = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, tone, text }]);
    setTimeout(() => dismiss(id), tone === 'error' ? 6000 : 3500);
  }, [dismiss]);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div aria-live="polite" role="status" className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(92vw,380px)] flex-col gap-2">
        {toasts.map((t) => {
          const { cls, Icon } = STYLE[t.tone];
          return (
            <div key={t.id} className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-white p-3 text-sm shadow-lg ${cls}`}>
              <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="flex-1">{t.text}</span>
              <button className="cursor-pointer text-slate-400 hover:text-slate-700" onClick={() => dismiss(t.id)} aria-label="Tutup notifikasi"><X className="size-4" /></button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}
