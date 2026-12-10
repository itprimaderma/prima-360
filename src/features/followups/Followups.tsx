// §6.8 building blocks: create a follow-up (FR-F1/F2), open WhatsApp with the prepared text (FR-F3),
// move it through planned → sent → replied → bought / cancelled (FR-F4), never for "jangan dihubungi" (FR-F6).
import { can } from '../../domain/permissions';
import type { Role } from '../../domain/username';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { supabase } from '../../lib/supabase';
import type { TablesUpdate } from '../../lib/database.types';
import { formatDate, formatDateTime } from '../../lib/format';
import { FOLLOWUP_STATUS_LABEL } from '../../domain/labels';
import { useAuth } from '../auth/AuthProvider';
import { useToast } from '../../components/toast';
import { Badge } from '../../components/ui';
import { recommendProducts, type LatestCheck } from '../../domain/recommend';
import { useProductRules } from '../customers/data';
import { renderTemplate, waLink, type LastCheck } from './message';

export interface Followup {
  id: string; customer_id: string; planned_date: string; status: 'planned' | 'sent' | 'replied' | 'bought' | 'cancelled';
  product_text: string | null; message_text: string | null; note: string | null; outcome_note: string | null;
  sent_at: string | null; replied_at: string | null; closed_at: string | null; created_by: string | null; updated_by: string | null;
  /** automatic follow-ups (created_by null) belong to the BA who made the sale */
  assigned_to: string | null;
  kind: FollowupKind; products: { name: string } | null;
}
export type FollowupKind = 'manual' | 'birthday' | 'new_member' | 'rule' | 'opportunity' | 'at_risk' | 'complete_data';
export const FOLLOWUP_COLUMNS = 'id, customer_id, planned_date, status, product_text, message_text, note, outcome_note, sent_at, replied_at, closed_at, created_by, updated_by, assigned_to, kind, products(name)';
export const KIND_LABEL: Record<FollowupKind, string> = {
  manual: 'Manual', birthday: 'Ulang tahun', new_member: 'Member baru', rule: 'Aturan otomatis', opportunity: 'Peluang', at_risk: 'Perlu perhatian', complete_data: 'Lengkapi data',
};

/** Sprint 2 (B8): the first purchase within 14 days after a follow-up was sent. */
export interface Attribution { followup_id: string; order_id: string; ordered_at: string; grand_total: number; product_match: boolean }
export function useAttribution(ids: string[]) {
  return useQuery({
    queryKey: ['followup_attribution', ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('followup_attribution').select('followup_id, order_id, ordered_at, grand_total, product_match').in('followup_id', ids);
      if (error) throw error;
      return Object.fromEntries((data as Attribution[]).map((a) => [a.followup_id, a]));
    },
  });
}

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

const canWrite = (role?: Role) => can(role, 'serve');
const STATUS_CLS: Record<Followup['status'], string> = {
  planned: 'bg-slate-100 text-slate-700', sent: 'bg-sky-100 text-sky-800', replied: 'bg-violet-100 text-violet-800',
  bought: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-slate-100 text-slate-600',
};
const NEXT: Record<Followup['status'], Followup['status'][]> = {
  planned: ['sent', 'cancelled'], sent: ['replied', 'bought', 'cancelled'], replied: ['bought', 'cancelled'], bought: [], cancelled: [],
};
const ACTION_LABEL: Record<string, string> = { sent: 'Tandai terkirim', replied: 'Dibalas', bought: 'Membeli', cancelled: 'Batal' };

export function StatusBadge({ status }: { status: Followup['status'] }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLS[status]}`}>{FOLLOWUP_STATUS_LABEL[status]}</span>;
}

/** One follow-up with its actions. `customer` supplies the phone and the do-not-contact flag. */
export function FollowupCard({ f, customer, showCustomer, today, attribution }: {
  f: Followup;
  customer: { id: string; name: string; phone: string | null; do_not_contact: boolean } | undefined;
  showCustomer?: boolean;
  today: string;
  attribution?: Attribution;
}) {
  const toast = useToast();
  const { profile } = useAuth();
  const qc = useQueryClient();
  const staff = useStaffNames();
  const [outcome, setOutcome] = useState(f.outcome_note ?? '');
  const [opened, setOpened] = useState(false);
  const update = useMutation({
    mutationFn: async (patch: TablesUpdate<'followups'>) => {
      const { error } = await supabase.from('followups').update(patch).eq('id', f.id);
      if (error) throw error;
    },
    onSuccess: (_d, patch) => {
      qc.invalidateQueries({ queryKey: ['followups'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); qc.invalidateQueries({ queryKey: ['nav_counts'] }); qc.invalidateQueries({ queryKey: ['notifications'] });
      toast(patch.status ? `Status: ${FOLLOWUP_STATUS_LABEL[patch.status]}` : 'Catatan disimpan');
    },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  const link = customer && !customer.do_not_contact ? waLink(customer.phone, f.message_text ?? '') : null;
  const overdue = f.status === 'planned' && f.planned_date < today;
  const writable = canWrite(profile?.role);
  const who = (id: string | null) => (id && staff.data?.[id]) || '—';

  // one line says where it came from; the system note (order number) and the message live under "Pesan & detail"
  const source = f.created_by ? `Dibuat oleh ${who(f.created_by)}` : f.kind === 'rule' ? 'Otomatis dari penjualan' : `Otomatis · ${KIND_LABEL[f.kind]}`;
  const systemNote = !f.created_by && f.note;

  return (
    <li className="card space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {showCustomer && customer && <Link to={`/pelanggan/${customer.id}?tab=followup`} className="font-medium text-navy-600 hover:underline">{customer.name}</Link>}
          <div className="text-sm">
            <span className={overdue ? 'font-medium text-red-700' : ''}>{overdue ? 'Terlambat · ' : ''}{formatDate(f.planned_date)}</span>
            {' · '}{f.products?.name ?? f.product_text ?? 'Tanpa produk'}
          </div>
          <div className="text-xs text-slate-500">
            {source}{f.assigned_to && !f.created_by ? ` · untuk ${who(f.assigned_to)}` : ''}
            {f.sent_at && ` · terkirim ${formatDateTime(f.sent_at)}`}
            {f.replied_at && ` · dibalas ${formatDateTime(f.replied_at)}`}
            {f.closed_at && ` · selesai ${formatDateTime(f.closed_at)} oleh ${who(f.updated_by)}`}
          </div>
        </div>
        <div className="shrink-0"><StatusBadge status={f.status} /></div>
      </div>
      {attribution && (
        <div><Badge tone="success" title="Pembelian pertama dalam 14 hari setelah follow up terkirim">
          Membeli {formatDate(attribution.ordered_at)} · Rp{attribution.grand_total.toLocaleString('id-ID')}{attribution.product_match ? ' · produk sesuai' : ''}
        </Badge></div>
      )}
      {f.note && !systemNote && <p className="text-sm text-slate-700">Catatan: {f.note}</p>}
      {(f.message_text || systemNote) && (
        <details className="text-sm"><summary className="cursor-pointer text-slate-600">{f.message_text ? 'Pesan WhatsApp' : 'Detail'}{f.message_text && systemNote ? ' & detail' : ''}</summary>
          {f.message_text && <p className="mt-1 rounded-lg bg-slate-50 p-3 whitespace-pre-wrap">{f.message_text}</p>}
          {systemNote && <p className="mt-1 text-xs text-slate-500">{f.note}</p>}
        </details>
      )}

      {writable && NEXT[f.status].length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {f.status === 'planned' && (
            customer?.do_not_contact ? <span className="text-sm text-red-700">Pelanggan ditandai jangan dihubungi.</span>
              : link ? <a href={link} target="_blank" rel="noopener noreferrer" className="btn-primary" onClick={() => setOpened(true)}>Buka WhatsApp</a>
                : <span className="text-sm text-slate-600">Nomor HP tidak tersedia/tersamar: hubungi lewat chat marketplace.</span>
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
      {!writable && f.outcome_note && <p className="text-sm text-slate-700">Hasil: {f.outcome_note}</p>}
      {update.error && <p role="alert" className="text-sm text-red-700">{(update.error as Error).message}</p>}
    </li>
  );
}

interface Product { id: string; sku: string | null; name: string; usage_note: string | null }
function useProducts() {
  return useQuery({
    queryKey: ['products'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('products').select('id, sku, name, usage_note').eq('is_active', true).order('name');
      if (error) throw error;
      return data as Product[];
    },
  });
}

/** FR-F1: product (from synced SKUs) or free text, template, planned date, note; the message is editable. */
export interface FollowupPrefill {
  kind?: FollowupKind;
  templateId?: string | null;
  templateName?: string;
  productName?: string | null;
  ruleId?: string | null;
  sourceOrderId?: string | null;
  sourceAnalysisId?: string | null;
  /** how-to-use notes of the purchased products ({cara_pakai}) */
  usage?: string | null;
  note?: string;
}

/** Public form link for {link_formulir} (the same link as the QR at the till). */
export function useFormLink() {
  return useQuery({
    queryKey: ['qr_form_token'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('qr_form_token');
      if (error) throw error;
      return data ? `${window.location.origin}/isi-data?t=${data}` : null;
    },
  });
}

export function FollowupForm({ customer, lastCheck, check, prefill, onDone, onSaved }: {
  customer: { id: string; name: string; do_not_contact: boolean };
  lastCheck: LastCheck | null;
  /** latest LineVu result → product suggestions (Sprint 2, B6) */
  check?: LatestCheck | null;
  prefill?: FollowupPrefill;
  onDone: () => void;
  /** after saving (defaults to onDone) */
  onSaved?: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const products = useProducts();
  const templates = useTemplates();
  const rules = useProductRules();
  const active = useMemo(() => (templates.data ?? []).filter((t) => t.is_active), [templates.data]);
  const suggestions = useMemo(() => recommendProducts(check ?? null, rules.data ?? [], 4), [check, rules.data]);
  const [productInput, setProductInput] = useState(prefill?.productName ?? '');
  const [templateId, setTemplateId] = useState(prefill?.templateId ?? '');
  const [date, setDate] = useState(() => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10));
  const [note, setNote] = useState(prefill?.note ?? '');
  const [message, setMessage] = useState('');
  const [edited, setEdited] = useState(false);
  const product = products.data?.find((p) => p.name === productInput || (p.sku && `${p.name} (${p.sku})` === productInput));
  const productName = product?.name ?? (productInput.trim() || null);
  const template = active.find((t) => t.id === templateId);
  const usage = prefill?.usage ?? (product?.usage_note ? `${product.name}: ${product.usage_note}` : null);
  const formLink = useFormLink().data ?? null;

  useEffect(() => {
    if (templateId || !active.length) return;
    setTemplateId((prefill?.templateName && active.find((t) => t.name === prefill.templateName)?.id) || active[0].id);
  }, [active, templateId, prefill?.templateName]);
  // re-render the message until the BA edits it by hand
  useEffect(() => {
    if (!edited && template) setMessage(renderTemplate(template.body, { name: customer.name, product: productName, lastCheck, usage, formLink }));
  }, [template, productName, customer.name, lastCheck, edited, usage, formLink]);

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('followups').insert({
        customer_id: customer.id, product_id: product?.id ?? null, product_text: product ? null : productName,
        template_id: template?.id ?? null, message_text: message.trim() || null, planned_date: date, note: note.trim() || null,
        kind: prefill?.kind ?? 'manual', followup_rule_id: prefill?.ruleId ?? null, source_order_id: prefill?.sourceOrderId ?? null,
        source_analysis_id: prefill?.sourceAnalysisId ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of ['followups', 'dashboard', 'nav_counts', 'tasks']) qc.invalidateQueries({ queryKey: [k] });
      toast('Follow up dibuat'); (onSaved ?? onDone)();
    },
  });

  return (
    <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <h3 className="font-semibold">Follow up baru</h3>
      {customer.do_not_contact && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">Pelanggan ditandai jangan dihubungi: follow up bisa dicatat, tetapi tidak bisa dikirim.</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block sm:col-span-2"><span className="label">Produk (pilih dari daftar Jubelio atau ketik bebas)</span>
          <input className="input" list="product-list" value={productInput} onChange={(e) => setProductInput(e.target.value)} placeholder="Ketik nama produk…" />
          <datalist id="product-list">{products.data?.map((p) => <option key={p.id} value={p.sku ? `${p.name} (${p.sku})` : p.name} />)}</datalist>
          {suggestions.length > 0 && (
            <span className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-500">Saran dari hasil kulit:</span>
              {suggestions.map((sg) => (
                <button key={sg.product_id} type="button" title={sg.reasons.join(' · ')} onClick={() => setProductInput(sg.name)}
                  className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors ${productInput === sg.name ? 'border-navy-600 bg-navy-50 text-navy-700' : 'border-slate-200 hover:border-navy-300'}`}>
                  {sg.name}
                </button>
              ))}
            </span>
          )}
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
