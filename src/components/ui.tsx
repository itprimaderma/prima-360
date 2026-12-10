// Shared UI primitives (clean/minimal, light mode). Tokens live in src/index.css; icons are Lucide (SVG, no emoji).
import { useEffect, useRef, type ComponentType, type ReactNode, type RefObject } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, X as XIcon, XCircle, type LucideProps } from 'lucide-react';

type Icon = ComponentType<LucideProps>;

export function PageHeader({ title, description, actions, icon: IconCmp }: { title: string; description?: ReactNode; actions?: ReactNode; icon?: Icon }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 md:flex-nowrap">
      <div className="min-w-[12rem] flex-1">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-ink">
          {IconCmp && <IconCmp className="size-5 text-navy-600" aria-hidden />}{title}
        </h1>
        {description && <p className="mt-0.5 max-w-4xl text-xs text-slate-500 sm:text-sm">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

const TONES = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  brand: 'bg-brand-50 text-brand-800 ring-brand-200',
  navy: 'bg-navy-50 text-navy-700 ring-navy-100',
  success: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-red-50 text-red-800 ring-red-200',
  info: 'bg-sky-50 text-sky-800 ring-sky-200',
  violet: 'bg-violet-50 text-violet-800 ring-violet-200',
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset ${TONES[tone]}`}>{children}</span>;
}

const NOTICE = {
  info: { cls: 'border-sky-200 bg-sky-50 text-sky-900', Icon: Info },
  success: { cls: 'border-emerald-200 bg-emerald-50 text-emerald-900', Icon: CheckCircle2 },
  warning: { cls: 'border-amber-200 bg-amber-50 text-amber-900', Icon: AlertTriangle },
  danger: { cls: 'border-red-200 bg-red-50 text-red-900', Icon: XCircle },
} as const;

/** Inline message with an icon; role alert for errors, status otherwise. */
export function Notice({ tone = 'info', children, className = '' }: { tone?: keyof typeof NOTICE; children: ReactNode; className?: string }) {
  const { cls, Icon: I } = NOTICE[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-lg border p-3 text-sm ${cls} ${className}`}>
      <I className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function EmptyState({ icon: I, title, description, action }: { icon: Icon; title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-6 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-slate-100"><I className="size-5 text-slate-500" aria-hidden /></span>
      <p className="font-medium text-slate-800">{title}</p>
      {description && <p className="max-w-md text-sm text-slate-500">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function StatTile({ label, value, hint, icon: I, tone = 'navy', className = '' }: { label: string; value: ReactNode; hint?: ReactNode; icon?: Icon; tone?: 'navy' | 'brand' | 'emerald' | 'amber'; className?: string }) {
  const iconCls = { navy: 'bg-navy-50 text-navy-600', brand: 'bg-brand-50 text-brand-700', emerald: 'bg-emerald-50 text-emerald-700', amber: 'bg-amber-50 text-amber-700' }[tone];
  // compact: small icon next to the label, so five or six tiles fit in a row without wrapping
  return (
    <div className={`card flex min-w-0 flex-col gap-0.5 ${className}`}>
      <div className="flex items-start gap-1.5 text-xs text-slate-500">
        {I && <span className={`flex size-5 shrink-0 items-center justify-center rounded ${iconCls}`}><I className="size-3.5" aria-hidden /></span>}
        <span className="line-clamp-2 pt-0.5 leading-tight">{label}</span>
      </div>
      <div className="truncate text-xl font-semibold tracking-tight text-ink tabular-nums">{value ?? <Skeleton className="h-7 w-20" />}</div>
      {hint && <div className="line-clamp-2 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`inline-block animate-pulse rounded-md bg-slate-200/70 ${className}`} />;
}

export function Spinner({ label = 'Memuat…' }: { label?: string }) {
  return <span className="inline-flex items-center gap-2 text-sm text-slate-500" role="status"><Loader2 className="size-4 animate-spin" aria-hidden />{label}</span>;
}

/** Underlined tabs (role=tablist). */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: readonly (readonly [T, string, Icon?])[]; value: T; onChange: (t: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-slate-200">
      {tabs.map(([t, text, I]) => (
        <button key={t} role="tab" aria-selected={value === t} onClick={() => onChange(t)}
          className={`-mb-px flex min-h-10 cursor-pointer items-center gap-2 border-b-2 px-3 text-sm pointer-coarse:min-h-11 font-medium whitespace-nowrap transition-colors duration-150 ${value === t ? 'border-brand-300 text-navy-700' : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'}`}>
          {I && <I className="size-4" aria-hidden />}{text}
        </button>
      ))}
    </div>
  );
}

/** Table shell: rounded card, sticky-looking header, comfortable rows. Use th/td with the exported classes. */
export function DataTable({ children, className = '' }: { children: ReactNode; className?: string }) {
  // tabIndex: a table wider than the screen scrolls sideways, so keyboard users must be able to focus it (WCAG 2.1.1)
  return <div tabIndex={0} className={`overflow-x-auto rounded-xl border border-slate-200 bg-white ${className}`}><table className="w-full text-sm">{children}</table></div>;
}
export const th = 'bg-slate-50 px-3 py-2 text-left text-xs font-medium tracking-wide text-slate-500 uppercase';
export const td = 'border-t border-slate-100 px-3 py-2 align-middle';

/** Initials avatar. */
export function Avatar({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' | 'lg' }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
  const cls = { sm: 'size-8 text-xs', md: 'size-10 text-sm', lg: 'size-14 text-lg' }[size];
  return <span aria-hidden className={`inline-flex shrink-0 items-center justify-center rounded-full bg-navy-600 font-semibold text-white ${cls}`}>{initials}</span>;
}

/**
 * Modal behaviour shared by sheets and dialogs: focus moves in, Tab stays inside (focus trap), Esc closes,
 * the page behind does not scroll, and focus returns to where it was. onClose may change on every render.
 */
export function useDialog(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return; }
      if (e.key !== 'Tab' || !ref.current) return;
      const items = [...ref.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => el.offsetParent !== null);
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; prev?.focus?.(); };
  }, [open, ref]);
}

/** Right-hand sheet (drawer) with overlay; Esc and the overlay close it; focus is kept inside while open. */
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Detail'}>
      <button className="absolute inset-0 cursor-default bg-slate-900/30" aria-label="Tutup" onClick={onClose} tabIndex={-1} />
      <div ref={ref} tabIndex={-1} className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-white shadow-2xl outline-none">
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-4">
          <div className="min-w-0 truncate font-semibold">{title}</div>
          <button className="btn-ghost btn-sm size-9 px-0" onClick={onClose} aria-label="Tutup"><XIcon className="size-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
        {footer && <div className="shrink-0 border-t border-slate-100 p-4">{footer}</div>}
      </div>
    </div>
  );
}
