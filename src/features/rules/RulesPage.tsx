// Sprint 2 (B6, B7): admin-managed rules. Product suggestions from skin results; follow-up suggestions N days after
// a store purchase. Both only produce suggestions — a BA always decides and sends.
import { can } from '../../domain/permissions';
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { GRADE_LABEL, METRIC_LABEL, SKIN_TYPE_LABEL } from '../../domain/skin-labels';
import { METRICS, type Grade, type Metric, type SkinType } from '../../pdf/types';
import type { ProductRule } from '../../domain/recommend';
import { Badge, DataTable, EmptyState, Notice, PageHeader, Spinner, td, th } from '../../components/ui';
import { useToast } from '../../components/toast';
import { useAuth } from '../auth/AuthProvider';
import { useProductRules } from '../customers/data';
import { useTemplates } from '../followups/Followups';

interface Product { id: string; name: string; sku: string | null }
interface FollowupRule { id: string; name: string; days_after: number; trigger: 'purchase' | 'skin_check'; auto_create: boolean; product_id: string | null; template_id: string | null; is_active: boolean; products: { name: string } | null; message_templates: { name: string } | null }

function useProducts() {
  return useQuery({
    queryKey: ['products_all'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('products').select('id, name, sku').eq('is_active', true).order('name');
      if (error) throw error;
      return data as Product[];
    },
  });
}
function useFollowupRules() {
  return useQuery({
    queryKey: ['followup_rules'],
    queryFn: async () => {
      const { data, error } = await supabase.from('followup_rules').select('id, name, days_after, trigger, auto_create, product_id, template_id, is_active, products(name), message_templates(name)').order('trigger').order('days_after');
      if (error) throw error;
      return data as unknown as FollowupRule[];
    },
  });
}

export const conditionLabel = (r: Pick<ProductRule, 'kind' | 'metric' | 'grades' | 'max_value' | 'skin_type'>) =>
  r.kind === 'metric' && r.metric ? `${METRIC_LABEL[r.metric]}: ${r.grades.map((g) => GRADE_LABEL[g]).join(' / ')}`
    : r.kind === 'moisture' ? `Kelembapan di bawah ${r.max_value}%`
      : r.skin_type ? `Tipe kulit ${SKIN_TYPE_LABEL[r.skin_type].toLowerCase()}` : '—';

export function RulesPage() {
  const { profile } = useAuth();
  const isAdmin = can(profile?.role, 'settings.edit');
  return (
    <div className="space-y-4">
      <PageHeader icon={Wand2} title="Aturan Otomatis"
        description="Aturan hanya menghasilkan saran. BA tetap memilih produk dan menekan kirim sendiri; tidak ada pesan yang terkirim otomatis." />
      {!isAdmin && <Notice tone="info">Hanya admin dan super admin yang bisa mengubah aturan.</Notice>}
      <ProductRules isAdmin={isAdmin} />
      <FollowupRules isAdmin={isAdmin} />
    </div>
  );
}

// ---- product suggestions ---------------------------------------------------------------------
function ProductRules({ isAdmin }: { isAdmin: boolean }) {
  const rules = useProductRules();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<ProductRule | 'new' | null>(null);
  const del = useMutation({
    mutationFn: async (id: string) => { const { error } = await supabase.from('product_rules').delete().eq('id', id); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['product_rules'] }); toast('Aturan dihapus'); },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Sparkles className="size-5 text-slate-400" aria-hidden />Saran produk dari hasil kulit</h2>
          <p className="text-sm text-slate-500">Muncul di Kartu Pelanggan, profil, dan formulir follow up berdasarkan hasil LineVu terakhir.</p>
        </div>
        {isAdmin && editing !== 'new' && <button className="btn-primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />Aturan baru</button>}
      </div>
      {editing && <ProductRuleForm rule={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      {rules.isLoading ? <Spinner /> : rules.data?.length === 0 ? (
        <EmptyState icon={Sparkles} title="Belum ada aturan saran produk" description="Contoh: Kelembapan di bawah 25% → pelembap; Pori-pori Buruk → toner." />
      ) : (
        <DataTable>
          <thead><tr><th className={th}>Jika</th><th className={th}>Sarankan</th><th className={th}>Catatan</th><th className={`${th} text-right`}>Prioritas</th><th className={th}>Status</th>{isAdmin && <th className={th} />}</tr></thead>
          <tbody>
            {rules.data?.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50/60">
                <td className={td}>{conditionLabel(r)}</td>
                <td className={`${td} font-medium`}>{r.products?.name ?? '—'}</td>
                <td className={`${td} text-slate-600`}>{r.note ?? '—'}</td>
                <td className={`${td} text-right tabular-nums`}>{r.priority}</td>
                <td className={td}>{r.is_active ? <Badge tone="success">Aktif</Badge> : <Badge>Nonaktif</Badge>}</td>
                {isAdmin && (
                  <td className={td}>
                    <div className="flex gap-2">
                      <button className="btn-ghost btn-sm" onClick={() => setEditing(r)} aria-label="Ubah aturan"><Pencil className="size-3.5" /></button>
                      <button className="btn-ghost btn-sm" disabled={del.isPending} aria-label="Hapus aturan"
                        onClick={() => window.confirm('Hapus aturan ini?') && del.mutate(r.id)}><Trash2 className="size-3.5" /></button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </section>
  );
}

function ProductRuleForm({ rule, onDone }: { rule: ProductRule | null; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const products = useProducts();
  const [f, setF] = useState({
    kind: rule?.kind ?? 'metric', metric: (rule?.metric ?? 'pores') as Metric, grades: rule?.grades ?? (['bad'] as Grade[]),
    max_value: rule?.max_value ?? 25, skin_type: (rule?.skin_type ?? 'oily') as SkinType, product_id: rule?.product_id ?? '',
    note: rule?.note ?? '', priority: rule?.priority ?? 0, is_active: rule?.is_active ?? true,
  });
  const save = useMutation({
    mutationFn: async () => {
      const row = {
        kind: f.kind, metric: f.kind === 'metric' ? f.metric : null, grades: f.grades, max_value: f.kind === 'moisture' ? f.max_value : null,
        skin_type: f.kind === 'skin_type' ? f.skin_type : null, product_id: f.product_id, note: f.note.trim() || null, priority: f.priority, is_active: f.is_active,
      };
      const { error } = rule ? await supabase.from('product_rules').update(row).eq('id', rule.id) : await supabase.from('product_rules').insert(row);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['product_rules'] }); toast('Aturan disimpan'); onDone(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (f.product_id) save.mutate(); };
  const toggleGrade = (g: Grade) => setF({ ...f, grades: f.grades.includes(g) ? f.grades.filter((x) => x !== g) : [...f.grades, g] });

  return (
    <form onSubmit={submit} className="card space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <label className="block"><span className="label">Jenis kondisi</span>
          <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}>
            <option value="metric">Metrik LineVu</option><option value="moisture">Kelembapan</option><option value="skin_type">Tipe kulit</option>
          </select></label>
        {f.kind === 'metric' && (
          <>
            <label className="block"><span className="label">Metrik</span>
              <select className="input" value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value as Metric })}>
                {METRICS.filter((m) => m !== 'sebum').map((m) => <option key={m} value={m}>{METRIC_LABEL[m]}</option>)}
              </select></label>
            <fieldset><legend className="label">Grade</legend>
              <div className="flex gap-3 pt-2">{(['bad', 'normal'] as Grade[]).map((g) => (
                <label key={g} className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={f.grades.includes(g)} onChange={() => toggleGrade(g)} />{GRADE_LABEL[g]}</label>
              ))}</div>
            </fieldset>
          </>
        )}
        {f.kind === 'moisture' && (
          <label className="block"><span className="label">Kelembapan total di bawah (%)</span>
            <input className="input" inputMode="numeric" value={f.max_value} onChange={(e) => setF({ ...f, max_value: Number(e.target.value.replace(/\D/g, '') || 0) })} /></label>
        )}
        {f.kind === 'skin_type' && (
          <label className="block"><span className="label">Tipe kulit</span>
            <select className="input" value={f.skin_type} onChange={(e) => setF({ ...f, skin_type: e.target.value as SkinType })}>
              {Object.entries(SKIN_TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></label>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <label className="block md:col-span-2"><span className="label">Produk yang disarankan</span>
          <select className="input" required value={f.product_id} onChange={(e) => setF({ ...f, product_id: e.target.value })}>
            <option value="">Pilih produk…</option>
            {products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.sku ? ` (${p.sku})` : ''}</option>)}
          </select></label>
        <label className="block"><span className="label">Prioritas (lebih besar = lebih dulu)</span>
          <input className="input" inputMode="numeric" value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value.replace(/\D/g, '') || 0) })} /></label>
      </div>
      <label className="block"><span className="label">Catatan untuk BA (opsional)</span>
        <input className="input" value={f.note} placeholder="mis. pakai malam hari, hindari bila iritasi" onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Aktif</label>
      {save.error && <Notice tone="danger">{(save.error as Error).message}</Notice>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={save.isPending || !f.product_id || (f.kind === 'metric' && !f.grades.length)}>Simpan</button>
        <button type="button" className="btn-ghost" onClick={onDone}>Batal</button>
      </div>
    </form>
  );
}

// ---- follow-up suggestions -------------------------------------------------------------------
function FollowupRules({ isAdmin }: { isAdmin: boolean }) {
  const rules = useFollowupRules();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<FollowupRule | 'new' | null>(null);
  const toggle = useMutation({
    mutationFn: async (r: FollowupRule) => { const { error } = await supabase.from('followup_rules').update({ is_active: !r.is_active }).eq('id', r.id); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['followup_rules'] }); qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['nav_counts'] }); toast('Aturan diperbarui'); },
  });
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Wand2 className="size-5 text-slate-400" aria-hidden />Saran follow up otomatis</h2>
          <p className="text-sm text-slate-500">N hari setelah pelanggan belanja di toko atau cek kulit LineVu terakhir. "Otomatis": follow up langsung dibuat saat ada penjualan baru; "Saran": muncul di Tugas Hari Ini (berlaku 7 hari).</p>
        </div>
        {isAdmin && editing !== 'new' && <button className="btn-primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />Aturan baru</button>}
      </div>
      {editing && <FollowupRuleForm rule={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      {rules.isLoading ? <Spinner /> : (
        <DataTable>
          <thead><tr><th className={th}>Nama</th><th className={th}>Kapan</th><th className={th}>Cara</th><th className={th}>Produk</th><th className={th}>Template</th><th className={th}>Status</th>{isAdmin && <th className={th} />}</tr></thead>
          <tbody>
            {rules.data?.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50/60">
                <td className={`${td} font-medium`}>{r.name}</td>
                <td className={`${td} whitespace-nowrap`}>{r.days_after} hari setelah {r.trigger === 'skin_check' ? 'cek kulit terakhir' : 'belanja'}</td>
                <td className={td}>{r.auto_create ? <Badge tone="navy" title="Follow up langsung dibuat saat ada penjualan baru">Otomatis</Badge> : <Badge title="Muncul sebagai saran di Tugas Hari Ini">Saran</Badge>}</td>
                <td className={td}>{r.trigger === 'skin_check' ? '—' : r.products?.name ?? 'Semua produk'}</td>
                <td className={td}>{r.message_templates?.name ?? '—'}</td>
                <td className={td}>
                  {isAdmin ? (
                    <button className={r.is_active ? 'btn-secondary btn-sm' : 'btn-ghost btn-sm'} aria-pressed={r.is_active} disabled={toggle.isPending} onClick={() => toggle.mutate(r)}>
                      {r.is_active ? 'Aktif' : 'Nonaktif'}</button>
                  ) : r.is_active ? <Badge tone="success">Aktif</Badge> : <Badge>Nonaktif</Badge>}
                </td>
                {isAdmin && <td className={td}><button className="btn-ghost btn-sm" onClick={() => setEditing(r)} aria-label="Ubah aturan"><Pencil className="size-3.5" /></button></td>}
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </section>
  );
}

function FollowupRuleForm({ rule, onDone }: { rule: FollowupRule | null; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const products = useProducts();
  const templates = useTemplates();
  const [f, setF] = useState({ name: rule?.name ?? '', days_after: rule?.days_after ?? 14, trigger: rule?.trigger ?? 'purchase', auto_create: rule?.auto_create ?? false, product_id: rule?.product_id ?? '', template_id: rule?.template_id ?? '', is_active: rule?.is_active ?? true });
  const save = useMutation({
    mutationFn: async () => {
      const row = { name: f.name.trim(), days_after: f.days_after, trigger: f.trigger, auto_create: f.trigger === 'purchase' && f.auto_create, product_id: f.trigger === 'skin_check' ? null : f.product_id || null, template_id: f.template_id || null, is_active: f.is_active };
      const { error } = rule ? await supabase.from('followup_rules').update(row).eq('id', rule.id) : await supabase.from('followup_rules').insert(row);
      if (error) throw error;
    },
    onSuccess: () => { for (const k of ['followup_rules', 'tasks', 'nav_counts']) qc.invalidateQueries({ queryKey: [k] }); toast('Aturan disimpan'); onDone(); },
  });
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="card space-y-4">
      <div className="grid gap-3 md:grid-cols-5">
        <label className="block md:col-span-2"><span className="label">Nama aturan</span>
          <input className="input" required value={f.name} placeholder="mis. Pengingat restock serum" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="block"><span className="label">Hari setelah</span>
          <select className="input" value={f.trigger} onChange={(e) => setF({ ...f, trigger: e.target.value as FollowupRule['trigger'] })}>
            <option value="purchase">belanja di toko</option>
            <option value="skin_check">cek kulit LineVu terakhir</option>
          </select></label>
        <label className="block"><span className="label">Jumlah hari</span>
          <input className="input" inputMode="numeric" required value={f.days_after} onChange={(e) => setF({ ...f, days_after: Math.min(365, Math.max(1, Number(e.target.value.replace(/\D/g, '') || 1))) })} /></label>
        <label className="flex items-end gap-2 pb-3 text-sm"><input type="checkbox" className="size-5" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Aktif</label>
      </div>
      <div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-5" disabled={f.trigger !== 'purchase'} checked={f.trigger === 'purchase' && f.auto_create} onChange={(e) => setF({ ...f, auto_create: e.target.checked })} />
          <span>Langsung buat follow up saat ada penjualan baru<span className="block text-xs text-slate-500">Kalau tidak dicentang, aturan ini hanya muncul sebagai saran di Tugas Hari Ini.</span></span>
        </label>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block"><span className="label">Hanya untuk produk (opsional)</span>
          <select className="input" disabled={f.trigger === 'skin_check'} value={f.product_id} onChange={(e) => setF({ ...f, product_id: e.target.value })}>
            <option value="">Semua produk</option>
            {products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        <label className="block"><span className="label">Template pesan</span>
          <select className="input" value={f.template_id} onChange={(e) => setF({ ...f, template_id: e.target.value })}>
            <option value="">Pilih saat membuat follow up</option>
            {templates.data?.filter((t) => t.is_active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></label>
      </div>
      {save.error && <Notice tone="danger">{(save.error as Error).message}</Notice>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={save.isPending}>Simpan</button>
        <button type="button" className="btn-ghost" onClick={onDone}>Batal</button>
      </div>
    </form>
  );
}
