// Edit a customer's identity on the profile (owner's decision, 10 Dec 2026): BA and up. Saved through the database
// function update_customer_profile, which validates every field, refuses a phone used by another customer and writes
// the audit log. Edited fields are not overwritten by the Jubelio sync; Jubelio itself is not changed.
import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { Notice, Sheet, Skeleton } from '../../components/ui';
import { useToast } from '../../components/toast';
import { localPhone } from '../linevu/customerLookup';
import { useCustomerDetail, type Detail } from './data';
import { changedFields, type Field, type Values } from './editFields';

const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10); // WIB

function initial(c: Detail['customer']): Values {
  return {
    display_name: c.display_name, phone: c.phone_status === 'valid' && c.phone ? localPhone(c.phone) : '',
    gender: c.gender ?? '', birth_date: c.birth_date ?? '', email: c.email ?? '', address_text: c.address_text ?? '',
  };
}

/** `focus` puts the cursor in that field (e.g. the first missing one when opened from "Lengkapi data member"). */
export function EditCustomerSheet({ customer: c, focus, onClose }: { customer: Detail['customer']; focus?: Field; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [start] = useState(() => initial(c));
  const [v, setV] = useState<Values>(start);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const set = (k: Field) => (e: { target: { value: string } }) => { setV((x) => ({ ...x, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };

  const save = useMutation({
    mutationFn: async (patch: Partial<Values>) => {
      const { data, error } = await supabase.rpc('update_customer_profile', { p_id: c.id, p: patch });
      if (error) throw error;
      return data as { changed: Field[] };
    },
    onSuccess: ({ changed }) => {
      for (const key of [['customer', c.id], ['customers'], ['customer_name', c.id], ['tasks'], ['nav_counts'], ['dashboard'], ['customer_by_phone']]) {
        void qc.invalidateQueries({ queryKey: key });
      }
      toast(changed.length ? 'Data pelanggan disimpan' : 'Tidak ada yang berubah');
      onClose();
    },
    onError: (e: { message: string; hint?: string }) => {
      const field = e.hint as Field | undefined;
      if (field && field in start) setErrors((x) => ({ ...x, [field]: e.message }));
      else setFormError(e.message);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const { patch, errors: errs } = changedFields(start, v);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    if (!Object.keys(patch).length) return onClose();
    save.mutate(patch);
  };

  const input = (k: Field, label: string, props: Record<string, unknown> = {}) => (
    <label className="block">
      <span className="label">{label}</span>
      <input className={`input ${errors[k] ? 'ring-2 ring-red-400' : ''}`} name={k} value={v[k]} onChange={set(k)} aria-invalid={!!errors[k]} autoFocus={focus === k} {...props} />
      {errors[k] && <span className="mt-0.5 block text-xs text-red-700">{errors[k]}</span>}
    </label>
  );

  return (
    <Sheet open onClose={onClose} title="Ubah data pelanggan"
      footer={(
        <div className="flex gap-2">
          <button type="submit" form="edit-customer" className="btn-primary flex-1" disabled={save.isPending}>{save.isPending ? 'Menyimpan…' : 'Simpan'}</button>
          <button type="button" className="btn-ghost" onClick={onClose}>Batal</button>
        </div>
      )}>
      <form id="edit-customer" className="space-y-3" onSubmit={submit} noValidate>
        {input('display_name', 'Nama', { maxLength: 150, autoComplete: 'off', required: true })}
        {input('phone', 'No HP (WhatsApp)', { type: 'tel', inputMode: 'tel', placeholder: '0812…', autoComplete: 'off' })}
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">Jenis kelamin</span>
            <select className={`input ${errors.gender ? 'ring-2 ring-red-400' : ''}`} name="gender" value={v.gender} onChange={set('gender')} autoFocus={focus === 'gender'}>
              <option value="">—</option><option value="female">Perempuan</option><option value="male">Laki-laki</option>
            </select>
            {errors.gender && <span className="mt-0.5 block text-xs text-red-700">{errors.gender}</span>}
          </label>
          {input('birth_date', 'Tanggal lahir', { type: 'date', min: '1900-01-01', max: today() })}
        </div>
        {input('email', 'Email', { type: 'email', inputMode: 'email', maxLength: 200, autoComplete: 'off' })}
        <label className="block">
          <span className="label">Alamat</span>
          <textarea className={`input min-h-20 py-2 ${errors.address_text ? 'ring-2 ring-red-400' : ''}`} name="address_text" rows={3} maxLength={500}
            value={v.address_text} onChange={set('address_text')} />
          {errors.address_text && <span className="mt-0.5 block text-xs text-red-700">{errors.address_text}</span>}
        </label>
        {formError && <Notice tone="danger">{formError}</Notice>}
        <p className="text-xs text-slate-500">Perubahan hanya di Prima 360; data di Jubelio tidak berubah. Kolom yang diubah di sini tidak ditimpa sync Jubelio.</p>
      </form>
    </Sheet>
  );
}

/** Same form, opened from a list that only knows the customer id (Tugas Hari Ini → Lengkapi). */
export function EditCustomerById({ customerId, focus, onClose }: { customerId: string; focus?: Field; onClose: () => void }) {
  const q = useCustomerDetail(customerId);
  if (q.data) return <EditCustomerSheet customer={q.data.customer} focus={focus} onClose={onClose} />;
  return (
    <Sheet open onClose={onClose} title="Ubah data pelanggan">
      {q.error ? <Notice tone="danger">{(q.error as Error).message}</Notice> : <Skeleton className="h-64 w-full" />}
    </Sheet>
  );
}
