// LineVu import (spec docs/fitur-linevu-import): choose 1–10 PDFs → hash/duplicate check → read in the browser (the PDF
// never leaves the device) → BA reviews the flagged values, enters the customer's phone, confirms consent → the server
// function linevu-save validates everything again, re-encodes the 11 photos and saves in one transaction.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FileUp, UploadCloud } from 'lucide-react';
import { postForm, supabase } from '../../lib/supabase';
import { normalizePhone } from '../../lib/phone';
import { Notice, PageHeader } from '../../components/ui';
import { policyForUsage } from '../../lib/photo';
import { formatDate } from '../../lib/format';
import { checkTemplate, extractLinevu } from '../../pdf/extract';
import type { Img } from '../../pdf/image';
import { PAGE_COUNT, RENDER_SCALE } from '../../pdf/template';
import type { Metric } from '../../pdf/types';
import { browserOcr, encodePhoto, openPdf, pageSource, previewUrl, sha256 } from './browserPdf';
import { draftErrors, draftFromExtraction, toImportData, type Draft, type Flags } from './draft';
import { VerifyForm, type PhotoPreviews } from './VerifyForm';
import { CustomerPanel, type CustomerInput } from './CustomerPanel';

const MAX_FILES = 10;

type Status = 'queued' | 'reading' | 'duplicate' | 'template_error' | 'error' | 'ready' | 'saving' | 'saved';
interface Item {
  key: string;
  file: File;
  status: Status;
  message?: string;
  progress?: string;
  /** reading progress 0–100 */
  pct?: number;
  hash?: string;
  doc?: PDFDocumentProxy;
  draft?: Draft;
  flags?: Flags;
  photos?: Partial<Record<Metric, Blob>>;
  /** the saved check (or the earlier one this PDF duplicates): linked to its result page */
  resultId?: string;
}

const STATUS_LABEL: Record<Status, string> = {
  queued: 'Menunggu', reading: 'Membaca…', duplicate: 'Sudah pernah diunggah', template_error: 'Bukan format LineVu',
  error: 'Gagal dibaca', ready: 'Siap diverifikasi', saving: 'Menyimpan…', saved: 'Tersimpan',
};

export function UploadPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = useRef(false);
  const update = useCallback((key: string, patch: Partial<Item>) =>
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x))), []);

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    const pdfs = [...files].filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    const room = MAX_FILES - items.filter((i) => i.status !== 'saved').length;
    setNotice(pdfs.length > room ? `Maksimal ${MAX_FILES} file sekaligus; ${pdfs.length - room} file tidak ditambahkan.` : null);
    setItems((xs) => [...xs, ...pdfs.slice(0, Math.max(0, room)).map((file) => ({ key: crypto.randomUUID(), file, status: 'queued' as const }))]);
  };

  // spec §8: read but unsaved results would be lost; warn on reload/close and on links inside the app
  const unsaved = items.some((i) => ['queued', 'reading', 'ready', 'saving'].includes(i.status));
  useLeaveWarning(unsaved, 'Ada hasil LineVu yang belum disimpan. Tinggalkan halaman ini?');

  // warm up the OCR engine while the BA picks a file (download + init ≈ 1 s, once per session)
  useEffect(() => { browserOcr().catch(() => undefined); }, []);

  // process the queue one file at a time (FR-L6)
  useEffect(() => {
    const next = items.find((i) => i.status === 'queued');
    if (!next || busy.current) return;
    busy.current = true;
    (async () => {
      const key = next.key;
      try {
        const t0 = performance.now();
        update(key, { status: 'reading', progress: 'Memeriksa file…' });
        const buf = await next.file.arrayBuffer();
        // started together (profiled: run one after the other they left the reader idle for ~1 s per PDF): opening the
        // PDF, the storage usage for the photo budget, then the duplicate check once the hash is known
        const docP = openPdf(buf);
        const policyP = Promise.resolve(supabase.rpc('skin_photo_usage')).then(({ data }) => policyForUsage(Number(data ?? 0)));
        docP.catch(() => undefined); policyP.catch(() => undefined); // awaited below; no "unhandled" report meanwhile
        const hash = await sha256(buf);
        const dupP = supabase.from('skin_analyses').select('id, measured_at, linevu_name').eq('file_hash', hash).maybeSingle();
        const [doc, ocr, { data: dup }] = await Promise.all([docP, browserOcr(), dupP]);
        if (dup) {
          void doc.loadingTask.destroy();
          return update(key, { status: 'duplicate', hash, resultId: dup.id, message: `Sudah tersimpan: ${dup.linevu_name}, ${formatDate(dup.measured_at)}` });
        }
        update(key, { hash, doc, progress: 'Membaca halaman 1 dari 14…' });
        const src = pageSource(doc);

        // each photo is compressed (in a worker) as soon as its page is read
        const photoPs: Promise<readonly [Metric, Blob]>[] = [];
        const onPhoto = (metric: Metric, img: Img) => {
          const p = policyP.then((policy) => encodePhoto(img, policy)).then((blob) => [metric, blob] as const);
          p.catch(() => undefined);
          photoPs.push(p);
        };
        // the template check (cover title by OCR) runs alongside the reading instead of before it; a wrong PDF is
        // reported once both are done (14 pages is checked first, so other PDFs are not read at all)
        const tplP = checkTemplate(src, ocr, RENDER_SCALE);
        const exP = doc.numPages === PAGE_COUNT
          ? extractLinevu(src, ocr, RENDER_SCALE, undefined,
            (p) => update(key, { progress: `Membaca halaman ${p} dari 14…`, pct: Math.round((p / 14) * 90) }), onPhoto)
          : null;
        exP?.catch(() => undefined);
        const tplError = await tplP;
        if (tplError || !exP) {
          await exP?.catch(() => undefined);
          await Promise.allSettled(photoPs);
          return update(key, { status: 'template_error', message: tplError ?? 'Bukan laporan LineVu.' });
        }
        const { data: ex } = await exP;
        const { draft, flags } = draftFromExtraction(ex);

        update(key, { progress: 'Mengompres foto…', pct: 95 });
        const blobs = Object.fromEntries(await Promise.all(photoPs)) as Partial<Record<Metric, Blob>>;

        const photoKb = Math.round(Object.values(blobs).reduce((t, b) => t + (b?.size ?? 0), 0) / 1024);
        const secs = ((performance.now() - t0) / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 });
        update(key, { status: 'ready', draft, flags, photos: blobs, progress: undefined,
          message: `Selesai dibaca dalam ${secs} detik (foto total ${photoKb} KB, PDF ${Math.round(next.file.size / 1024)} KB)` });
      } catch (e) {
        update(key, { status: 'error', message: e instanceof Error ? e.message : String(e) });
      } finally {
        busy.current = false;
        setItems((xs) => [...xs]); // re-run the effect for the next queued file
      }
    })();
  }, [items, update]);

  // keep a file open for verification: when the open one is done (saved/removed), open the next ready one
  useEffect(() => {
    const cur = items.find((i) => i.key === selected);
    if (cur && (cur.status === 'ready' || cur.status === 'saving')) return;
    const next = items.find((i) => i.status === 'ready')?.key ?? null;
    if (next !== selected) setSelected(next);
  }, [items, selected]);

  const current = items.find((i) => i.key === selected);

  return (
    <div className="space-y-4">
      <PageHeader icon={FileUp} title="Impor Hasil LineVu"
        description="PDF dibaca di perangkat ini dan tidak dikirim ke server. Yang disimpan hanya nilai yang sudah Anda periksa dan 11 foto kulit (dikompres)." />

      <DropZone onFiles={addFiles} />
      {notice && <Notice tone="warning">{notice}</Notice>}

      {items.length > 0 && (
        <ul className="card divide-y divide-slate-100 p-0">
          {items.map((i) => (
            <li key={i.key} className={`flex flex-wrap items-center gap-3 p-3 ${selected === i.key ? 'bg-brand-50' : ''}`}>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{i.file.name}{i.draft?.linevu_name ? ` · ${i.draft.linevu_name}` : ''}</div>
                <div className="text-sm text-slate-600">{i.status === 'reading' ? i.progress : STATUS_LABEL[i.status]}{i.message && i.status !== 'reading' ? ` · ${i.message}` : ''}</div>
                {i.status === 'reading' && (
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label={`Membaca ${i.file.name}`}
                    aria-valuemin={0} aria-valuemax={100} aria-valuenow={i.pct ?? 0}>
                    <div className="h-full rounded-full bg-brand-600 transition-[width] duration-300" style={{ width: `${i.pct ?? 2}%` }} />
                  </div>
                )}
              </div>
              {(i.status === 'ready' || i.status === 'saving') && (
                <button className="btn-primary" onClick={() => setSelected(i.key)}>{selected === i.key ? 'Sedang dibuka' : 'Periksa'}</button>
              )}
              {i.resultId && (i.status === 'saved' || i.status === 'duplicate') && (
                // a new tab: the other files' reads on this page are not lost
                <a className="btn-ghost" href={`/analisis-kulit/${i.resultId}`} target="_blank" rel="noopener">Lihat hasil</a>
              )}
              {['duplicate', 'error', 'template_error', 'saved'].includes(i.status) && (
                <button className="btn-ghost" onClick={() => setItems((xs) => xs.filter((x) => x.key !== i.key))}>Hapus dari daftar</button>
              )}
            </li>
          ))}
        </ul>
      )}

      {current && current.draft && (current.status === 'ready' || current.status === 'saving') && (
        <Verify key={current.key} item={current} onSaved={(msg, resultId) => update(current.key, { status: 'saved', message: msg, photos: undefined, resultId })}
          onStatus={(s, message, resultId) => update(current.key, { status: s, message, resultId })} onDraft={(draft, flags) => update(current.key, { draft, flags })} />
      )}
    </div>
  );
}

function DropZone({ onFiles }: { onFiles: (f: FileList | null) => void }) {
  const [over, setOver] = useState(false);
  return (
    <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles(e.dataTransfer.files); }}
      className={`flex flex-col items-center gap-3 rounded-xl border-2 border-dashed bg-white px-4 py-6 text-center transition-colors ${over ? 'border-brand-400 bg-brand-50' : 'border-slate-300'}`}>
      <span className="flex size-12 items-center justify-center rounded-full bg-brand-50 text-brand-700"><UploadCloud className="size-6" aria-hidden /></span>
      <div>
        <p className="font-medium text-ink">Seret PDF hasil LineVu ke sini</p>
        <p className="text-sm text-slate-500">maksimal {MAX_FILES} file sekaligus</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <label className="btn-primary cursor-pointer"><FileUp className="size-4" aria-hidden />Pilih file PDF
          <input type="file" accept="application/pdf,.pdf" multiple className="sr-only" onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        </label>
      </div>
    </div>
  );
}

function Verify({ item, onSaved, onStatus, onDraft }: {
  item: Item;
  onSaved: (message: string, resultId?: string) => void;
  onStatus: (s: Status, message?: string, resultId?: string) => void;
  onDraft: (d: Draft, f: Flags) => void;
}) {
  const qc = useQueryClient();
  const draft = item.draft!, flags = item.flags ?? {};
  const [page, setPage] = useState(1);
  const [previews, setPreviews] = useState<Record<number, string>>({});
  const previewRef = useRef(previews);
  previewRef.current = previews;
  const [consent, setConsent] = useState(false);
  const [customer, setCustomer] = useState<CustomerInput>({ phone: '', customerName: draft.linevu_name, sharedNumber: false });
  const { phone, customerName, sharedNumber } = customer;
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const errors = useMemo(() => {
    const e: Record<string, string> = { ...draftErrors(draft) };
    if (!draft.linevu_gender) e.linevu_gender = 'Jenis kelamin wajib dipilih';
    if (normalizePhone(phone).status !== 'valid') e.phone = 'Isi nomor HP Indonesia yang valid (mis. 0812…)';
    if (!customerName.trim()) e.customer_name = 'Nama pelanggan wajib diisi';
    return e;
  }, [draft, phone, customerName]);
  const shown = showErrors ? { ...serverErrors, ...errors } : {};
  const flaggedCount = Object.keys(flags).length;
  // spec §8.1: each metric card shows its photo and the photo's size
  const photoUrls = useMemo(() => Object.fromEntries(Object.entries(item.photos ?? {})
    .map(([m, b]) => [m, { url: URL.createObjectURL(b!), kb: Math.round(b!.size / 1024) }])) as PhotoPreviews, [item.photos]);
  useEffect(() => () => Object.values(photoUrls).forEach((p) => URL.revokeObjectURL(p!.url)), [photoUrls]);

  // page preview (rendered on demand, cached per page)
  useEffect(() => {
    if (!item.doc || previews[page]) return;
    let cancelled = false;
    previewUrl(item.doc, page).then((u) => { if (!cancelled) setPreviews((p) => ({ ...p, [page]: u })); }).catch(() => {});
    return () => { cancelled = true; };
  }, [item.doc, page, previews]);
  useEffect(() => () => Object.values(previewRef.current).forEach((u) => URL.revokeObjectURL(u)), []);

  const save = async () => {
    setShowErrors(true);
    setError(null);
    setServerErrors({});
    if (Object.keys(errors).length) return setError('Masih ada isian yang perlu diperbaiki (ditandai merah).');
    if (!consent) return setError('Centang persetujuan pelanggan terlebih dahulu.');

    onStatus('saving');
    const form = new FormData();
    form.set('data', JSON.stringify(toImportData(draft, {
      file_hash: item.hash!, consent, phone, customer_name: customerName, link_mode: sharedNumber ? 'review' : 'auto',
    })));
    for (const [metric, blob] of Object.entries(item.photos ?? {})) form.set(`foto[${metric}]`, blob!, `${metric}.webp`);
    try {
      const { status, body } = await postForm<{ error?: string; fields?: Record<string, string>; existing_id?: string;
        id?: string; customer_id?: string | null; customer_created?: boolean }>('linevu-save', form);
      if (status === 201) {
        qc.invalidateQueries({ queryKey: ['review_queue'] });
        qc.invalidateQueries({ queryKey: ['notifications'] });
        qc.removeQueries({ queryKey: ['customer_by_phone'] }); // the next file must not see a stale "new number"
        return onSaved(!body.customer_id ? 'Tersimpan; menunggu di Review karena nomor HP dipakai bersama.'
          : body.customer_created ? 'Tersimpan; pelanggan baru dibuat.' : 'Tersimpan dan tertaut ke pelanggan.', body.id);
      }
      if (status === 409 && body.existing_id) return onStatus('duplicate', body.error, body.existing_id);
      onStatus('ready');
      if (status === 422 && body.fields) setServerErrors(body.fields);
      const photoProblems = Object.entries(body.fields ?? {}).filter(([k]) => k.startsWith('foto.')).map(([k, v]) => `${k.slice(5)}: ${v}`);
      setError([body.error ?? `Gagal menyimpan (${status})`, ...photoProblems].join(' · '));
    } catch (e) {
      onStatus('ready');
      setError(`Tidak bisa menghubungi server: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="space-y-2 lg:sticky lg:top-4 lg:self-start">
        {item.doc ? (
          <>
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Halaman PDF">
              {Array.from({ length: item.doc.numPages }, (_, i) => i + 1).map((p) => (
                <button key={p} role="tab" aria-selected={p === page} onClick={() => setPage(p)}
                  className={`min-h-9 min-w-9 rounded-md border text-sm ${p === page ? 'border-navy-600 bg-navy-600 text-white' : 'border-slate-300 bg-white'}`}>{p}</button>
              ))}
            </div>
            <div className="card overflow-hidden p-0">
              {previews[page] ? <img src={previews[page]} alt={`Halaman ${page} PDF LineVu`} className="w-full" /> : <p className="p-6 text-slate-500">Memuat halaman {page}…</p>}
            </div>
          </>
        ) : null}
      </div>

      <div className="space-y-4">
        {flaggedCount > 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{flaggedCount} kolom bertanda perlu dicocokkan dengan PDF sebelum disimpan (PDF di kiri). Tanda hilang setelah kolomnya Anda ubah.</p>}
        <VerifyForm draft={draft} flags={flags} errors={shown} onShowPage={setPage} photos={photoUrls}
          onChange={(d, path) => { const { [path]: _, ...rest } = flags; onDraft(d, rest); }} />

        <CustomerPanel autoFocus value={customer} onChange={setCustomer} measuredAt={draft.measured_at} errors={shown} />

        <section className="card space-y-4">
          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" className="mt-0.5 size-5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>Customer menyetujui penyimpanan foto &amp; hasil analisis kulitnya.</span>
          </label>
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          <button className="btn-primary w-full" disabled={item.status === 'saving'} onClick={save}>
            {item.status === 'saving' ? 'Menyimpan…' : 'Simpan hasil terverifikasi'}
          </button>
        </section>
      </div>
    </section>
  );
}

/** Confirm before leaving while `active`: reload/close (beforeunload) and clicks on links inside the app. */
function useLeaveWarning(active: boolean, message: string) {
  useEffect(() => {
    if (!active) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    // capture phase: runs before React Router's link handler; links opening a new tab are not affected
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey || a.origin !== location.origin) return;
      if (!window.confirm(message)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => { window.removeEventListener('beforeunload', onUnload); document.removeEventListener('click', onClick, true); };
  }, [active, message]);
}
