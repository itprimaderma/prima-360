// FR-F2 / FR-X2: WhatsApp message templates, managed by the admin; everyone else can read them.
import { can } from '../../domain/permissions';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MessageSquareText, Pencil, Plus } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Badge, PageHeader, Spinner } from '../../components/ui';
import { useAuth } from '../auth/AuthProvider';
import { renderTemplate, TEMPLATE_VARS } from './message';
import { useTemplates, type Template } from './Followups';

const SAMPLE = {
  name: 'SINTA DEWI', product: 'Serum Vitamin C',
  lastCheck: { measured_at: '2026-11-20', skin_type: 'combination' as const, moisture_total: 18, bad: ['pores' as const, 'radiance' as const] },
};

export function TemplatesPage() {
  const { profile } = useAuth();
  const isAdmin = can(profile?.role, 'settings.edit');
  const templates = useTemplates();
  const [editing, setEditing] = useState<string | 'new' | null>(null);

  return (
    <div className="space-y-4">
      <PageHeader icon={MessageSquareText} title="Template WA"
        description={<>Variabel yang diisi otomatis: {TEMPLATE_VARS.map(([v, d]) => <span key={v} className="mr-2 inline-block whitespace-nowrap"><code className="rounded bg-slate-100 px-1 text-slate-700">{v}</code> {d}</span>)}</>}
        actions={isAdmin && editing !== 'new' && <button className="btn-primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />Template baru</button>} />
      {editing === 'new' && <Editor onDone={() => setEditing(null)} />}
      {templates.isLoading && <Spinner />}
      <ul className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {templates.data?.map((t) => editing === t.id
          ? <li key={t.id} className="lg:col-span-2 2xl:col-span-3"><Editor template={t} onDone={() => setEditing(null)} /></li>
          : (
            <li key={t.id} className={`card space-y-2 ${t.is_active ? '' : 'opacity-60'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">{t.name}{!t.is_active && <Badge>Nonaktif</Badge>}</h2>
                {isAdmin && <button className="btn-ghost btn-sm" onClick={() => setEditing(t.id)}><Pencil className="size-3.5" aria-hidden />Ubah</button>}
              </div>
              <p className="text-sm whitespace-pre-wrap text-slate-700">{t.body}</p>
            </li>
          ))}
      </ul>
    </div>
  );
}

function Editor({ template, onDone }: { template?: Template; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(template?.name ?? '');
  const [body, setBody] = useState(template?.body ?? '');
  const [active, setActive] = useState(template?.is_active ?? true);
  const save = useMutation({
    mutationFn: async () => {
      const row = { name: name.trim(), body: body.trim(), is_active: active };
      const { error } = template
        ? await supabase.from('message_templates').update(row).eq('id', template.id)
        : await supabase.from('message_templates').insert(row);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['templates'] }); onDone(); },
  });
  const insertVar = (v: string) => setBody((b) => `${b}${b.endsWith(' ') || !b ? '' : ' '}${v}`);

  return (
    <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <label className="block"><span className="label">Nama template</span>
        <input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="block"><span className="label">Isi pesan</span>
        <textarea className="input min-h-32 py-2" required value={body} onChange={(e) => setBody(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        {TEMPLATE_VARS.map(([v]) => <button key={v} type="button" className="btn-ghost min-h-9 px-3 text-xs" onClick={() => insertVar(v)}>+ {v}</button>)}
      </div>
      <div>
        <div className="label">Pratinjau (contoh data)</div>
        <p className="rounded-lg bg-emerald-50 p-3 text-sm whitespace-pre-wrap">{renderTemplate(body, SAMPLE)}</p>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={active} onChange={(e) => setActive(e.target.checked)} /> Aktif (bisa dipilih saat membuat follow up)</label>
      {save.error && <p role="alert" className="text-sm text-red-700">{(save.error as Error).message}</p>}
      <div className="flex gap-2">
        <button className="btn-primary" disabled={save.isPending}>Simpan</button>
        <button type="button" className="btn-ghost" onClick={onDone}>Batal</button>
      </div>
    </form>
  );
}
