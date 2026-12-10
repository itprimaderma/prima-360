// Save a reviewed LineVu import (spec docs/fitur-linevu-import §6). The PDF never reaches the server: the browser
// sends the reviewed values (`data`, JSON) and 11 WebP photos (`foto[<metric>]`) as multipart/form-data.
// Order: who is asking → validate every field → known PDF? (409) → check + re-encode every photo → store photos
// (service role, <id>/<uuid>.webp in the private bucket) → save in one transaction as the BA → on any failure the
// stored photos are removed again (all or nothing).
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { rolesWith } from '../../src/domain/permissions.ts';
import { METRICS, type Metric } from '../../src/pdf/types.ts';
import { caller, fail, json, serviceClient } from '../lib/server.ts';
import { MAX_BODY_BYTES, cleanPhoto, rpcPayload, validateImport, type FieldErrors } from '../lib/linevu.ts';

const BUCKET = 'skin-photos';
const invalid = (fields: FieldErrors) => json(422, { error: 'Periksa kembali isian yang ditandai', fields });

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return fail(405, 'Metode tidak didukung');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return fail(413, 'Kiriman terlalu besar');
  const sb = serviceClient();
  const me = await caller(sb, req, rolesWith('linevu.upload'));
  if (!me) return fail(403, 'Tidak berwenang mengimpor analisis kulit');

  let form: FormData;
  try { form = await req.formData(); } catch { return fail(400, 'Kiriman bukan multipart/form-data'); }

  // 1. fields
  let raw: unknown;
  try { raw = JSON.parse(String(form.get('data') ?? '')); } catch { return fail(400, 'Bagian data bukan JSON'); }
  const v = validateImport(raw);
  if ('errors' in v) return invalid(v.errors);
  const d = v.data;

  // 2. known PDF: answer before touching any photo
  const { data: dup } = await sb.from('skin_analyses').select('id').eq('file_hash', d.file_hash).maybeSingle();
  if (dup) return json(409, { error: 'Laporan PDF ini sudah pernah disimpan.', existing_id: dup.id });

  // 3. photos: all 11 must pass before any is stored
  const clean = {} as Record<Metric, Buffer>;
  const photoErrors: FieldErrors = {};
  for (const m of METRICS) {
    const f = form.get(`foto[${m}]`);
    if (!(f instanceof Blob)) { photoErrors[`foto.${m}`] = 'Foto wajib ada'; continue; }
    const r = await cleanPhoto(new Uint8Array(await f.arrayBuffer()));
    if ('error' in r) photoErrors[`foto.${m}`] = r.error; else clean[m] = r.webp;
  }
  if (Object.keys(photoErrors).length) return invalid(photoErrors);

  // 4. store under random names, then save as the BA (auth.uid(), roles and audit stay in the database)
  const id = randomUUID();
  const paths = Object.fromEntries(METRICS.map((m) => [m, `${id}/${randomUUID()}.webp`])) as Record<Metric, string>;
  const stored: string[] = [];
  const removeStored = async () => { if (stored.length) await sb.storage.from(BUCKET).remove(stored); };
  try {
    for (const m of METRICS) {
      const { error } = await sb.storage.from(BUCKET).upload(paths[m], clean[m], { contentType: 'image/webp', upsert: false });
      if (error) throw new Error(`foto ${m}: ${error.message}`);
      stored.push(paths[m]);
    }
    const token = req.headers.get('authorization')!.replace(/^Bearer\s+/i, '');
    const asUser = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } }, // PostgREST runs the RPC as this user
    });
    const { data, error } = await asUser.rpc('save_skin_analysis', { p: rpcPayload(id, d, paths) });
    if (error) {
      await removeStored();
      if (error.code === 'PT409') return json(409, { error: error.message, existing_id: error.details });
      if (error.code === '42501') return fail(403, error.message);
      if (error.code === '22023' && error.hint) return invalid({ [error.hint]: error.message });
      if (error.code === '23514') return invalid({ _: 'Ada nilai di luar rentang yang diizinkan' });
      return fail(400, error.message);
    }
    return json(201, data);
  } catch (e) {
    await removeStored();
    return fail(500, `Gagal menyimpan: ${e instanceof Error ? e.message : String(e)}`);
  }
};
