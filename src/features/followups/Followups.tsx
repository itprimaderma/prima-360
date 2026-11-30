// §6.8 building blocks: create a follow-up (FR-F1/F2), open WhatsApp with the prepared text (FR-F3),
// move it through planned → sent → replied → bought / cancelled (FR-F4), never for "jangan dihubungi" (FR-F6).
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { supabase } from '../../lib/supabase';
import { formatDate, formatDateTime } from '../../lib/format';
import { FOLLOWUP_STATUS_LABEL } from '../../lib/labels';
import { useAuth } from '../auth/AuthProvider';
import { renderTemplate, waLink, type LastCheck } from './message';

export interface Followup {
  id: string; customer_id: string; planned_date: string; status: 'planned' | 'sent' | 'replied' | 'bought' | 'cancelled';
  product_text: string | null; message_text: string | null; note: string | null; outcome_note: string | null;
  sent_at: string | null; replied_at: string | null; closed_at: string | null; created_by: string | null; updated_by: string | null;
  products: { name: string } | null;
}
export const FOLLOWUP_COLUMNS = 'id, customer_id, planned_date, status, product_text, message_text, note, outcome_note, sent_at, replied_at, closed_at, created_by, updated_by, products(name)';

export interface Template { id: string; name: string; body: string; is_active: boolean }
export function useTemplates() {
  return useQuery({
    queryKey: ['templates'],
    queryFn: async () => {
      const { data, error } = await supabase.from('message_templates').select('id, name, body, is_active').order('name');
      if (error) throw error;
      return data as Template[];
    },
  });
}

export function useStaffNames() {
  return useQuery({
    queryKey: ['staff_directory'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('staff_directory').select('id, username, full_name, role');
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((s) => [s.id, s.full_name || s.username])) as Record<string, string>;
    },
  });
}

const canWrite = (role?: string) => role === 'admin' || role === 'ba';
const STATUS_CLS: Record<Followup['status'], string> = {
  planned: 'bg-stone-100 text-stone-700', sent: 'bg-sky-100 text-sky-800', replied: 'bg-violet-100 text-violet-800',
  bought: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-stone-100 text-stone-500',
};
const NEXT: Record<Followup['status'], Followup['status'][]> = {
  planned: ['sent', 'cancelled'], sent: ['replied', 'bought', 'cancelled'], replied: ['bought', 'cancelled'], bought: [], cancelled: [],
};
const ACTION_LABEL: Record<string, string> = { sent: 'Tandai terkirim', replied: 'Dibalas', bought: 'Membeli', cancelled: 'Batal' };

export function StatusBadge({ status }: { status: Followup['status'] }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLS[status]}`}>{FOLLOWUP_STATUS_LABEL[status]}</span>;
}

/** One follow-up with its actions. `customer` supplies the phone and the do-not-contact flag. */
export function FollowupCard({ f, customer, showCustomer, today }: {
  f: Followup;
  customer: { id: string; name: string; phone: string | null; do_not_contact: boolean } | undefined;
  showCustomer?: boolean;
  today: string;
}) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const staff = useStaffNames();
  const [outcome, setOutcome] = useState(f.outcome_note ?? '');
  const [opened, setOpened] = useState(false);
  const update = useMutation({
    mutationFn: async (patch: Partial<Followup>) => {
      const { error } = await supabase.from('followups').update(patch).eq('id', f.id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['followups'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); },
  });
  const link = customer && !customer.do_not_contact ? waLink(customer.phone, f.message_text ?? '') : null;
  const overdue = f.status === 'planned' && f.planned_date < today;
  const writable = canWrite(profile?.role);
  const who = (id: string | null) => (id && staff.data?.[id]) || '—';

  return (
    <li className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          {showCustomer && customer && <Link to={`/pelanggan/${customer.id}?tab=followup`} className="font-medium text-brand-700 hover:underline">{customer.name}</Link>}
          <div className="text-sm">
            <span className={overdue ? 'font-medium text-red-700' : ''}>{overdue ? 'Terlambat · ' : ''}{formatDate(f.planned_date)}</span>
            {' · '}{f.products?.name ?? f.product_text ?? 'Tanpa produk'}
          </div>
          <div className="text-xs text-stone-500">
            Dibuat oleh {who(f.created_by)}
            {f.sent_at && ` · terkirim ${formatDateTime(f.sent_at)}`}
            {f.replied_at && ` · dibalas ${formatDateTime(f.replied_at)}`}
            {f.closed_at && ` · selesai ${formatDateTime(f.closed_at)} oleh ${who(f.updated_by)}`}
          </div>
        </div>
        <StatusBadge status={f.status} />
      </div>
      {f.note && <p className="text-sm text-stone-700">Catatan: {f.note}</p>}
      {f.message_text && (
        <details className="text-sm"><summary className="cursor-pointer text-stone-600">Pesan WhatsApp</summary>
          <p className="mt-1 rounded-lg bg-stone-50 p-3 whitespace-pre-wrap">{f.message_text}</p></details>
      )}

      {writable && NEXT[f.status].length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {f.status === 'planned' && (
            customer?.do_not_contact ? <span className="text-sm text-red-700">Pelanggan ditandai jangan dihubungi.</span>
              : link ? <a href={link} target="_blank" rel="noopener noreferrer" className="btn-primary" onClick={() => setOpened(true)}>Buka WhatsApp</a>
                : <span className="text-sm text-stone-600">Nomor HP tidak tersedia/tersamar: hubungi lewat chat marketplace.</span>
          )}
          {NEXT[f.status].filter((s) => !(s === 'sent' && customer?.do_not_contact)).map((s) => (
            <button key={s} className={s === 'sent' && opened ? 'btn-primary' : 'btn-ghost'} disabled={update.isPending}
              onClick={() => update.mutate({ status: s, ...(outcome !== (f.outcome_note ?? '') ? { outcome_note: outcome.trim() || null } : {}) })}>
              {ACTION_LABEL[s]}
            </button>
          ))}
        </div>
      )}
      {writable && f.status !== 'planned' && (
        <div className="flex flex-wrap gap-2">
          <input className="input flex-1" placeholder="Catatan hasil (mis. tertarik, minta dihubungi minggu depan)" value={outcome} onChange={(e) => setOutcome(e.target.value)} />
          <button className="btn-ghost" disabled={update.isPending || outcome === (f.outcome_note ?? '')} onClick={() => update.mutate({ outcome_note: outcome.trim() || null })}>Simpan catatan</button>
        </div>
      )}
      {!writable && f.outcome_note && <p className="text-sm text-stone-700">Hasil: {f.outcome_note}</p>}
      {update.error && <p role="alert" className="text-sm text-red-700">{(update.error as Error).message}</p>}
    </li>
  );
}

interface Product { id: string; sku: string | null; name: string }
function useProducts() {
  return useQuery({
    queryKey: ['products'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('products').select('id, sku, name').eq('is_active', true).order('name');
      if (error) throw error;
      return data as Product[];
    },
  });
}

/** FR-F1: product (from synced SKUs) or free text, template, planned date, note; the message is editable. */
export function FollowupForm({ customer, lastCheck, onDone }: {
  customer: { id: string; name: string; do_not_contact: boolean };
  lastCheck: LastCheck | null;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const products = useProducts();
  const templates = useTemplates();
  const active = useMemo(() => (templates.data ?? []).filter((t) => t.is_active), [templates.data]);
  const [productInput, setProductInput] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [date, setDate] = useState(() => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [edited, setEdited] = useState(false);
  const product = products.data?.find((p) => p.name === productInput || (p.sku && `${p.name} (${p.sku})` === productInput));
  const productName = product?.name ?? (productInput.trim() || null);
  const template = active.find((t) => t.id === templateId);

  useEffect(() => { if (!templateId && active[0]) setTemplateId(active[0].id); }, [active, templateId]);
  // re-render the message until the BA edits it by hand
  useEffect(() => {
    if (!edited && template) setMessage(renderTemplate(template.body, { name: customer.name, product: productName, lastCheck }));
  }, [template, productName, customer.name, lastCheck, edited]);

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('followups').insert({
        customer_id: customer.id, product_id: product?.id ?? null, product_text: product ? null : productName,
        template_id: template?.id ?? null, message_text: message.trim() || null, planned_date: date, note: note.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['followups'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); onDone(); },
  });

  return (
    <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <h3 className="font-semibold">Follow up baru</h3>
      {customer.do_not_contact && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">Pelanggan ditandai jangan dihubungi: follow up bisa dicatat, tetapi tidak bisa dikirim.</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block sm:col-span-2"><span className="label">Produk (pilih dari daftar Jubelio atau ketik bebas)</span>
          <input className="input" list="product-list" value={productInput} onChange={(e) => setProductInput(e.target.value)} placeholder="Ketik nama produk…" />
          <datalist id="product-list">{products.data?.map((p) => <option key={p.id} value={p.sku ? `${p.name} (${p.sku})` : p.name} />)}</datalist>
        </label>
        <label className="block"><span className="label">Tanggal rencana</span>
          <input className="input" type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <label className="block"><span className="label">Template pesan</span>
        <select className="input" value={templateId} onChange={(e) => { setTemplateId(e.target.value); setEdited(false); }}>
          {active.length === 0 && <option value="">Belum ada template aktif</option>}
          {active.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label className="block"><span className="label">Pesan WhatsApp {edited && <button type="button" className="ml-2 text-xs text-brand-700 underline" onClick={() => setEdited(false)}>kembalikan dari template</button>}</span>
        <textarea className="input min-h-28 py-2" value={message} onChange={(e) => { setMessage(e.target.value); setEdited(true); }} />
      </label>
      <label className="block"><span className="label">Catatan internal (opsional)</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {save.error && <p role="alert" className="text-sm text-red-700">{(save.error as Error).message}</p>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Menyimpan…' : 'Simpan follow up'}</button>
        <button type="button" className="btn-ghost" onClick={onDone}>Batal</button>
      </div>
    </form>
  );
}
