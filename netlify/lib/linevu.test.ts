// Server checks for LineVu imports (spec §5, §6.1, §6.2). Images are generated here; no real photos.
import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { cleanPhoto, isWebpSignature, rpcPayload, validateImport, wibToday, MAX_PHOTO_BYTES } from './linevu.ts';
import { METRICS } from '../../src/pdf/types.ts';

const TODAY = '2026-12-09';
const valid = () => ({
  file_hash: 'a'.repeat(64), consent: true, phone: '+62 812-3456-7890', customer_name: ' Sinta ', link_mode: 'auto',
  measured_at: '2026-11-20', linevu_name: 'Sinta', linevu_gender: 'female', linevu_birth_date: '1990-01-15',
  skin_age: 31, redness_level: 2, acne_level: 1, skin_type: 'combination', moisture_total: 36, moisture_t_zone: 30,
  moisture_u_zone: 11, skin_tone_level: 3, dark_circle_level: 2,
  metrics: Object.fromEntries(METRICS.map((m) => [m, m === 'sebum'
    ? { avg_value: 40, age_group_avg: 45, grade: null, level: 3 }
    : { avg_value: 40, age_group_avg: 45, grade: 'normal', level: null }])),
});
const errorsOf = (raw: unknown) => { const r = validateImport(raw, TODAY); return 'errors' in r ? r.errors : {}; };

describe('validateImport', () => {
  it('accepts a complete import and normalises the phone and names', () => {
    const r = validateImport(valid(), TODAY);
    expect('data' in r && r.data).toMatchObject({ phone: '6281234567890', customer_name: 'Sinta', link_mode: 'auto' });
  });
  it('optional values may be empty', () => {
    const r = validateImport({ ...valid(), skin_age: null, linevu_birth_date: null, skin_type: undefined }, TODAY);
    expect('data' in r && r.data).toMatchObject({ skin_age: null, linevu_birth_date: null, skin_type: null });
  });
  it.each([
    ['consent', { consent: false }],
    ['file_hash', { file_hash: 'manual-1' }],
    ['phone', { phone: '0812' }],
    ['phone', { phone: '0812****890' }],
    ['customer_name', { customer_name: '  ' }],
    ['customer_name', { customer_name: 'x'.repeat(151) }],
    ['measured_at', { measured_at: '2014-12-31' }],
    ['measured_at', { measured_at: '2026-12-10' }],
    ['measured_at', { measured_at: '2026-02-30' }],
    ['linevu_gender', { linevu_gender: 'Perempuan' }],
    ['linevu_birth_date', { linevu_birth_date: '2026-11-20' }],
    ['skin_age', { skin_age: 0 }],
    ['redness_level', { redness_level: 6 }],
    ['moisture_total', { moisture_total: 101 }],
    ['skin_tone_level', { skin_tone_level: 7 }],
    ['dark_circle_level', { dark_circle_level: 1.5 }],
    ['link_mode', { link_mode: 'merge' }],
  ])('refuses %s (%j)', (path, patch) => expect(Object.keys(errorsOf({ ...valid(), ...patch }))).toContain(path));
  it('checks every metric value and its scale', () => {
    const v = valid() as any;
    v.metrics.pores.avg_value = 1000;
    v.metrics.wrinkles.grade = 'good-ish';
    v.metrics.sebum.level = 0;
    delete v.metrics.radiance;
    expect(Object.keys(errorsOf(v)).sort()).toEqual(['metrics.pores.avg_value', 'metrics.radiance', 'metrics.sebum.level', 'metrics.wrinkles.grade']);
  });
  it('"today" is the date in WIB (UTC+7)', () => {
    expect(wibToday(new Date('2026-12-09T17:30:00Z'))).toBe('2026-12-10');
    expect(wibToday(new Date('2026-12-09T16:59:00Z'))).toBe('2026-12-09');
  });
});

describe('rpcPayload', () => {
  it('maps to the save_skin_analysis contract with one photo per metric', () => {
    const r = validateImport(valid(), TODAY);
    if (!('data' in r)) throw new Error('invalid');
    const paths = Object.fromEntries(METRICS.map((m) => [m, `id/${m}.webp`])) as any;
    const p = rpcPayload('id', r.data, paths);
    expect(p).toMatchObject({ id: 'id', phone_normalized: '6281234567890', consent_confirmed: true, customer_name: 'Sinta' });
    expect(p).not.toHaveProperty('phone');
    expect(p.metrics).toHaveLength(11);
    expect(p.metrics.find((m) => m.metric === 'sebum')).toEqual({ metric: 'sebum', avg_value: 40, age_group_avg: 45, grade: null, level: 3, photo_path: 'id/sebum.webp' });
  });
});

describe('cleanPhoto', () => {
  const face = (w = 535, h = 720) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 214, g: 180, b: 138 } } });

  it('re-encodes a real WebP and drops its metadata', async () => {
    const input = await face().withMetadata({ exif: { IFD0: { Copyright: 'rahasia' } } }).webp({ quality: 90 }).toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const r = await cleanPhoto(new Uint8Array(input));
    if (!('webp' in r)) throw new Error(r.error);
    const meta = await sharp(r.webp).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 535, height: 720 });
    expect(meta.exif).toBeUndefined();
    expect(isWebpSignature(r.webp)).toBe(true);
  });
  it('drops bytes appended after the image', async () => {
    const input = Buffer.concat([await face().webp().toBuffer(), Buffer.from('<?php echo 1; ?>')]);
    const r = await cleanPhoto(new Uint8Array(input));
    if (!('webp' in r)) throw new Error(r.error);
    expect(r.webp.includes(Buffer.from('<?php'))).toBe(false);
  });
  it('refuses a PNG or JPEG, even when named .webp', async () => {
    expect(await cleanPhoto(new Uint8Array(await face().png().toBuffer()))).toEqual({ error: 'Foto bukan WebP' });
    expect(await cleanPhoto(new Uint8Array(await face().jpeg().toBuffer()))).toEqual({ error: 'Foto bukan WebP' });
  });
  it('refuses a file that only starts like a WebP', async () => {
    const fake = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), Buffer.alloc(200, 7)]);
    expect(await cleanPhoto(new Uint8Array(fake))).toEqual({ error: 'Foto rusak atau tidak bisa dibaca' });
  });
  it('refuses photos over 1000 px or over 500 KB, and empty files', async () => {
    expect(await cleanPhoto(new Uint8Array(await face(1001, 600).webp().toBuffer()))).toEqual({ error: 'Sisi foto maks. 1000 px' });
    const big = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), Buffer.alloc(MAX_PHOTO_BYTES)]);
    expect(await cleanPhoto(new Uint8Array(big))).toEqual({ error: 'Foto lebih dari 500 KB' });
    expect(await cleanPhoto(new Uint8Array())).toEqual({ error: 'Foto kosong' });
  });
});
