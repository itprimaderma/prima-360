// PRD §6.3: upload 1–10 LineVu PDFs → hash/duplicate check → parse in the browser → BA verifies, confirms consent,
// links a customer → photos to the private bucket + one atomic save. Nothing is stored before the BA clicks Simpan.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FileUp, PenLine, UploadCloud } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Notice, PageHeader } from '../../components/ui';
import { policyForUsage } from '../../lib/photo';
import { formatDate } from '../../lib/format';
import { checkTemplate, extractLinevu } from '../../pdf/extract';
import { RENDER_SCALE } from '../../pdf/template';
import type { Metric } from '../../pdf/types';
import { browserOcr, encodePhoto, openPdf, pageSource, previewUrl, sha256 } from './browserPdf';
import { draftErrors, draftFromExtraction, emptyDraft, toPayload, type Draft, type Flags, type Link } from './draft';
import { VerifyForm } from './VerifyForm';
import { CustomerLinker } from './CustomerLinker';

const MAX_FILES = 10;

type Status = 'queued' | 'reading' | 'duplicate' | 'template_error' | 'error' | 'ready' | 'saving' | 'saved';
interface Item {
  key: string;
  file: File | null; // null = manual entry without a PDF
  status: Status;
  message?: string;
  progress?: string;
  hash?: string;
  doc?: PDFDocumentProxy;
  draft?: Draft;
  flags?: Flags;
  photos?: Partial<Record<Metric, Blob>>;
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

  const addManual = (fromKey?: string) => {
    const draft = emptyDraft();
    if (fromKey) return update(fromKey, { status: 'ready', draft, flags: {}, photos: {}, message: 'Input manual: isi semua nilai dari PDF.' });
    const key = crypto.randomUUID();
    setItems((xs) => [...xs, { key, file: null, status: 'ready', hash: `manual-${key}`, draft, flags: {}, photos: {} }]);
    setSelected(key);
  };

  // process the queue one file at a time (FR-L6)
  useEffect(() => {
    const next = items.find((i) => i.status === 'queued');
    if (!next || busy.current) return;
    busy.current = true;
    (async () => {
      const key = next.key;
      try {
        update(key, { status: 'reading', progress: 'Memeriksa file…' });
        const buf = await next.file!.arrayBuffer();
        const hash = await sha256(buf);
        const { data: dup } = await supabase.from('skin_analyses').select('measured_at, linevu_name').eq('file_hash', hash).maybeSingle();
        if (dup) return update(key, { status: 'duplicate', hash, message: `Sudah tersimpan: ${dup.linevu_name}, ${formatDate(dup.measured_at)}` });

        const doc = await openPdf(buf);
        update(key, { hash, doc, progress: 'Menyiapkan pembaca teks (sekali per sesi)…' });
        const ocr = await browserOcr();
        const src = pageSource(doc);
        const tplError = await checkTemplate(src, ocr, RENDER_SCALE);
        if (tplError) return update(key, { status: 'template_error', message: `${tplError} Anda bisa mengisi nilainya secara manual.` });

        const { data: ex, photos } = await extractLinevu(src, ocr, RENDER_SCALE, undefined, (p) => update(key, { progress: `Membaca halaman ${p} dari 14…` }));
        const { draft, flags } = draftFromExtraction(ex);

        update(key, { progress: 'Mengompres foto…' });
        const { data: used } = await supabase.rpc('skin_photo_usage');
        const policy = policyForUsage(Number(used ?? 0));
        const blobs: Partial<Record<Metric, Blob>> = {};
        for (const [metric, img] of Object.entries(photos)) blobs[metric as Metric] = await encodePhoto(img!, policy);

        update(key, { status: 'ready', draft, flags, photos: blobs, progress: undefined });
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
      <PageHeader icon={FileUp} title="Unggah Hasil LineVu"
        description="PDF dibaca di perangkat ini dan tidak dikirim ke server. Yang disimpan hanya nilai yang sudah Anda periksa dan 11 foto kulit (dikompres)." />

      <DropZone onFiles={addFiles} onManual={() => addManual()} />
      {notice && <Notice tone="warning">{notice}</Notice>}

      {items.length > 0 && (
        <ul className="card divide-y divide-slate-100 p-0">
          {items.map((i) => (
            <li key={i.key} className={`flex flex-wrap items-center gap-3 p-3 ${selected === i.key ? 'bg-brand-50' : ''}`}>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{i.file?.name ?? 'Input manual'}{i.draft?.linevu_name ? ` · ${i.draft.linevu_name}` : ''}</div>
                <div className="text-sm text-slate-600">{i.status === 'reading' ? i.progress : STATUS_LABEL[i.status]}{i.message && i.status !== 'reading' ? ` · ${i.message}` : ''}</div>
              </div>
              {i.status === 'template_error' && <button className="btn-ghost" onClick={() => { addManual(i.key); setSelected(i.key); }}>Input manual</button>}
              {(i.status === 'ready' || i.status === 'saving') && (
                <button className="btn-primary" onClick={() => setSelected(i.key)}>{selected === i.key ? 'Sedang dibuka' : 'Periksa'}</button>
              )}
              {['duplicate', 'error', 'template_error', 'saved'].includes(i.status) && (
                <button className="btn-ghost" onClick={() => setItems((xs) => xs.filter((x) => x.key !== i.key))}>Hapus dari daftar</button>
              )}
            </li>
          ))}
        </ul>
      )}

      {current && current.draft && (current.status === 'ready' || current.status === 'saving') && (
        <Verify key={current.key} item={current} onSaved={(msg) => update(current.key, { status: 'saved', message: msg, photos: undefined })}
          onStatus={(s, message) => update(current.key, { status: s, message })} onDraft={(draft, flags) => update(current.key, { draft, flags })} />
      )}
    </div>
  );
}

function DropZone({ onFiles, onManual }: { onFiles: (f: FileList | null) => void; onManual: () => void }) {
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
        <button className="btn-ghost" onClick={onManual}><PenLine className="size-4" aria-hidden />Input manual tanpa PDF</button>
      </div>
    </div>
  );
}

function Verify({ item, onSaved, onStatus, onDraft }: {
  item: Item;
  onSaved: (message: string) => void;
  onStatus: (s: Status, message?: string) => void;
  onDraft: (d: Draft, f: Flags) => void;
}) {
  const qc = useQueryClient();
  const draft = item.draft!, flags = item.flags ?? {};
  const [page, setPage] = useState(1);
  const [previews, setPreviews] = useState<Record<number, string>>({});
  const previewRef = useRef(previews);
  previewRef.current = previews;
  const [consent, setConsent] = useState(false);
  const [link, setLink] = useState<Link | undefined>(undefined);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errors = useMemo(() => draftErrors(draft), [draft]);
  const flaggedCount = Object.keys(flags).length;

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
    if (Object.keys(errors).length) return setError('Masih ada nilai yang perlu diperbaiki (ditandai merah).');
    if (!consent) return setError('Centang persetujuan pelanggan terlebih dahulu.');
    if (link === undefined) return setError('Pilih pelanggan, buat pelanggan baru, atau pilih "Tautkan nanti".');
    if (link?.mode === 'new' && !link.display_name) return setError('Isi nama pelanggan baru.');

    onStatus('saving');
    const id = crypto.randomUUID();
    const uploaded: string[] = [];
    const photoPaths: Partial<Record<Metric, string>> = {};
    try {
      for (const [metric, blob] of Object.entries(item.photos ?? {})) {
        const path = `${id}/${metric}.webp`;
        const { error: upErr } = await supabase.storage.from('skin-photos').upload(path, blob!, { contentType: 'image/webp' });
        if (upErr) throw new Error(`Foto ${metric} gagal diunggah: ${upErr.message}`);
        uploaded.push(path);
        photoPaths[metric as Metric] = path;
      }
      const { error: rpcErr } = await supabase.rpc('save_skin_analysis', {
        p: toPayload(draft, { id, file_hash: item.hash!, consent, photoPaths, link: link ?? null }),
      });
      if (rpcErr) throw new Error(rpcErr.message);
      qc.invalidateQueries({ queryKey: ['review_queue'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      onSaved(link ? 'Tersimpan dan tertaut ke pelanggan.' : 'Tersimpan; menunggu di Review Penggabungan.');
    } catch (e) {
      if (uploaded.length) await supabase.storage.from('skin-photos').remove(uploaded);
      onStatus('ready');
      setError(e instanceof Error ? e.message : String(e));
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
        ) : <p className="card text-sm text-slate-600">Input manual: tidak ada pratinjau PDF.</p>}
        {item.photos && Object.keys(item.photos).length > 0 && (
          <p className="text-xs text-slate-500">{Object.keys(item.photos).length} foto siap ({Math.round(Object.values(item.photos).reduce((a, b) => a + (b?.size ?? 0), 0) / 1024)} KB total).</p>
        )}
      </div>

      <div className="space-y-4">
        {flaggedCount > 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{flaggedCount} nilai ditandai kuning: cocokkan dengan PDF di kiri. Tanda hilang setelah nilainya Anda ubah.</p>}
        <VerifyForm draft={draft} flags={flags} errors={showErrors ? errors : {}} onShowPage={setPage}
          onChange={(d, path) => { const { [path]: _, ...rest } = flags; onDraft(d, rest); }} />

        <section className="card space-y-4">
          <h3 className="font-semibold">Tautkan ke pelanggan</h3>
          <CustomerLinker linevuName={draft.linevu_name} allowLater onChange={setLink} />
        </section>

        <section className="card space-y-4">
          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" className="mt-0.5 size-5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>Pelanggan sudah menyetujui pengumpulan dan pemakaian data kulit.</span>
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
