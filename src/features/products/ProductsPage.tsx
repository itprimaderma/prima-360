// Sprint 5 (A3): how-to-use notes per product for {cara_pakai} in follow-up messages. Products come from Jubelio;
// only the note is ours (the sync never touches it). Admin and up edit, everyone else reads.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Package, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { can } from '../../domain/permissions';
import { matches } from '../../lib/match';
import { useAuth } from '../auth/AuthProvider';
import { useToast } from '../../components/toast';
import { DataTable, EmptyState, Notice, PageHeader, Skeleton, td, th } from '../../components/ui';

interface Product { id: string; sku: string | null; name: string; usage_note: string | null }

export function ProductsPage() {
  const { profile } = useAuth();
  const editable = can(profile?.role, 'settings.edit');
  const [q, setQ] = useState('');
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const products = useQuery({
    queryKey: ['products', 'usage'],
    queryFn: async () => {
      const { data, error } = await supabase.from('products').select('id, sku, name, usage_note').eq('is_active', true).order('name');
      if (error) throw error;
      return data as Product[];
    },
  });
  const rows = useMemo(() => (products.data ?? []).filter((p) => matches(q, p.name, p.sku ?? undefined) && (!onlyEmpty || !p.usage_note)), [products.data, q, onlyEmpty]);
  const filled = (products.data ?? []).filter((p) => p.usage_note).length;

  return (
    <div className="space-y-3">
      <PageHeader icon={Package} title="Produk & cara pakai"
        description={<>Cara pakai singkat dipakai di pesan follow up lewat <code className="rounded bg-slate-100 px-1 text-slate-700">{'{cara_pakai}'}</code>, misalnya pada H+7 setelah belanja. {products.data ? `${filled} dari ${products.data.length} produk sudah diisi.` : ''}</>} />
      {!editable && <Notice tone="info">Hanya admin dan super admin yang bisa mengubah cara pakai.</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
          <input className="input pl-9" type="search" placeholder="Cari nama produk atau SKU…" aria-label="Cari produk" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" className="size-4" checked={onlyEmpty} onChange={(e) => setOnlyEmpty(e.target.checked)} />Hanya yang belum diisi</label>
      </div>
      {products.isLoading ? <Skeleton className="h-64 w-full" /> : rows.length === 0 ? <EmptyState icon={Package} title="Tidak ada produk" description="Ubah pencarian." /> : (
        <DataTable>
          <thead><tr><th className={th}>Produk</th><th className={`${th} w-1/2`}>Cara pakai</th></tr></thead>
          <tbody>{rows.map((p) => <ProductRow key={p.id} p={p} editable={editable} />)}</tbody>
        </DataTable>
      )}
    </div>
  );
}

function ProductRow({ p, editable }: { p: Product; editable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [note, setNote] = useState(p.usage_note ?? '');
  const dirty = note.trim() !== (p.usage_note ?? '');
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('products').update({ usage_note: note.trim() || null }).eq('id', p.id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['products'] }); toast('Cara pakai disimpan'); },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  return (
    <tr className="align-top hover:bg-slate-50/60">
      <td className={td}><div className="font-medium">{p.name}</div>{p.sku && <div className="text-xs text-slate-500">{p.sku}</div>}</td>
      <td className={td}>
        {editable ? (
          <form className="flex items-start gap-2" onSubmit={(e) => { e.preventDefault(); if (dirty) save.mutate(); }}>
            <textarea className="input min-h-9 flex-1 py-1.5" rows={1} maxLength={300} value={note} aria-label={`Cara pakai ${p.name}`}
              placeholder="mis. Oles tipis di malam hari setelah toner, hindari area mata." onChange={(e) => setNote(e.target.value)} />
            <button className="btn-ghost btn-sm shrink-0" disabled={!dirty || save.isPending} aria-label="Simpan"><Check className="size-3.5" aria-hidden />Simpan</button>
          </form>
        ) : <span className="text-sm text-slate-700">{p.usage_note || <span className="text-slate-500">—</span>}</span>}
      </td>
    </tr>
  );
}
