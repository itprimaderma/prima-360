// Server-side checks for a LineVu import (spec docs/fitur-linevu-import §5, §6.1, §6.2). Never trusts the browser:
// every field is validated again and every photo is checked and re-encoded before anything is stored.
import sharp from 'sharp';
import { z } from 'zod';
import { normalizePhone } from '../../src/lib/phone.ts';
import { METRICS, type Metric } from '../../src/pdf/types.ts';

export const MAX_PHOTO_BYTES = 500 * 1024;
export const MAX_PHOTO_SIDE = 1000;
export const REENCODE_QUALITY = 75;
/** Netlify synchronous functions accept ≤ 6 MB request bodies; 11 × 500 KB + fields fits. */
export const MAX_BODY_BYTES = 6 * 1024 * 1024;

const WIB_OFFSET_MS = 7 * 3600_000;
export const wibToday = (now = new Date()) => new Date(now.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Tanggal tidak valid');
const int = (lo: number, hi: number) => z.number({ error: 'Harus angka' }).int('Harus bilangan bulat')
  .min(lo, `Harus ${lo}–${hi}`).max(hi, `Harus ${lo}–${hi}`);
const optInt = (lo: number, hi: number) => int(lo, hi).nullable().optional().transform((v) => v ?? null);

const metric = (sebum: boolean) => z.object({
  avg_value: int(0, 999),
  age_group_avg: optInt(0, 999),
  grade: sebum ? z.null().optional().transform(() => null) : z.enum(['good', 'normal', 'bad'], { error: 'Status wajib dipilih' }),
  level: sebum ? int(1, 5) : z.null().optional().transform(() => null),
});

/** The `data` part of the multipart request (browser → server). */
export const importSchema = (today = wibToday()) => z.object({
  file_hash: z.string().regex(/^[0-9a-f]{64}$/, 'Sidik PDF (SHA-256) tidak valid'),
  consent: z.literal(true, { error: 'Persetujuan pelanggan wajib dicentang' }),
  phone: z.string().max(25, 'Nomor HP terlalu panjang')
    .transform((s, ctx) => {
      const p = normalizePhone(s);
      if (p.status !== 'valid') { ctx.addIssue({ code: 'custom', message: 'Nomor HP Indonesia tidak valid' }); return z.NEVER; }
      return p.normalized!;
    }),
  customer_name: z.string().trim().min(1, 'Nama pelanggan wajib diisi').max(150, 'Maks. 150 karakter'),
  link_mode: z.enum(['auto', 'review']).default('auto'),
  measured_at: isoDate.refine((d) => d >= '2015-01-01' && d <= today, 'Tanggal pemeriksaan harus antara 2015-01-01 dan hari ini'),
  linevu_name: z.string().trim().min(1, 'Nama di LineVu wajib diisi').max(150, 'Maks. 150 karakter'),
  linevu_gender: z.enum(['female', 'male'], { error: 'Jenis kelamin wajib dipilih' }),
  linevu_birth_date: isoDate.refine((d) => d <= today, 'Tanggal lahir tidak boleh di masa depan').nullable().optional().transform((v) => v ?? null),
  skin_age: optInt(1, 120),
  redness_level: optInt(1, 5),
  acne_level: optInt(1, 5),
  skin_type: z.enum(['dry', 'normal', 'oily', 'combination']).nullable().optional().transform((v) => v ?? null),
  moisture_total: optInt(0, 100),
  moisture_t_zone: optInt(0, 100),
  moisture_u_zone: optInt(0, 100),
  skin_tone_level: optInt(1, 6),
  dark_circle_level: optInt(1, 4),
  metrics: z.object(Object.fromEntries(METRICS.map((m) => [m, metric(m === 'sebum')])) as Record<Metric, ReturnType<typeof metric>>),
}).refine((d) => !d.linevu_birth_date || d.linevu_birth_date < d.measured_at,
  { path: ['linevu_birth_date'], message: 'Tanggal lahir harus sebelum tanggal pemeriksaan' });

export type ImportData = z.output<ReturnType<typeof importSchema>>;
export type FieldErrors = Record<string, string>;

/** Validated data, or per-field messages keyed by path ("metrics.pores.avg_value") for display next to the input. */
export function validateImport(raw: unknown, today = wibToday()): { data: ImportData } | { errors: FieldErrors } {
  const r = importSchema(today).safeParse(raw);
  if (r.success) return { data: r.data };
  const errors: FieldErrors = {};
  for (const i of r.error.issues) errors[i.path.join('.') || '_'] ??= i.message;
  return { errors };
}

/** RIFF....WEBP: the file really is WebP (the declared type and file name are not trusted). */
export const isWebpSignature = (b: Uint8Array) =>
  b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP';

/**
 * §6.2: size, signature, decoded format and dimensions, then a fresh WebP encode (drops metadata and anything
 * appended to the file). Returns the clean bytes or a message for the BA.
 */
export async function cleanPhoto(bytes: Uint8Array): Promise<{ webp: Buffer } | { error: string }> {
  if (!bytes.length) return { error: 'Foto kosong' };
  if (bytes.length > MAX_PHOTO_BYTES) return { error: 'Foto lebih dari 500 KB' };
  if (!isWebpSignature(bytes)) return { error: 'Foto bukan WebP' };
  try {
    // the pixel limit guards against decompression bombs; the real size rule is the side check below
    const img = sharp(bytes, { limitInputPixels: 4096 * 4096, failOn: 'error', animated: false });
    const meta = await img.metadata();
    if (meta.format !== 'webp') return { error: 'Foto bukan WebP' };
    if (!meta.width || !meta.height || meta.width > MAX_PHOTO_SIDE || meta.height > MAX_PHOTO_SIDE)
      return { error: `Sisi foto maks. ${MAX_PHOTO_SIDE} px` };
    return { webp: await img.webp({ quality: REENCODE_QUALITY }).toBuffer() };
  } catch {
    return { error: 'Foto rusak atau tidak bisa dibaca' };
  }
}

/** The save_skin_analysis payload (database contract, supabase/migrations/20261211000001_linevu_import.sql). */
export function rpcPayload(id: string, d: ImportData, photoPaths: Record<Metric, string>) {
  const { metrics, phone, consent: _consent, ...top } = d;
  return {
    ...top,
    id,
    phone_normalized: phone,
    consent_confirmed: true,
    metrics: METRICS.map((m) => ({ metric: m, ...metrics[m], photo_path: photoPaths[m] })),
  };
}
