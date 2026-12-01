import { describe, it, expect } from 'vitest';
import { friendlyName, renderTemplate, skinSummary, waLink } from './message.ts';

describe('friendlyName', () => {
  it.each([['SITI AMINAH', 'Siti Aminah'], ['  dewi  sartika ', 'dewi sartika'], ['Rina', 'Rina'], ["NUR'AINI", "Nur'Aini"]])(
    '%s → %s', (a, b) => expect(friendlyName(a)).toBe(b));
});

describe('skinSummary', () => {
  it('describes type, moisture and the Bad metrics', () => {
    expect(skinSummary({ measured_at: '2026-11-20', skin_type: 'combination', moisture_total: 18, bad: ['pores', 'radiance', 'red'] }))
      .toBe('tipe kulit Kakak kombinasi dengan kelembapannya 18%, yang perlu perhatian: pori-pori, kecerahan dan kemerahan');
  });
  it('no problems / no check', () => {
    expect(skinSummary({ measured_at: '2026-11-20', skin_type: null, moisture_total: null, bad: [] })).toBe('secara umum kondisinya baik');
    expect(skinSummary(null)).toBe('kami siap membantu merawat kulit Kakak');
  });
});

describe('renderTemplate', () => {
  it('fills {cara_pakai} and {link_formulir}, with friendly fallbacks', () => {
    const t = 'Cara pakai: {cara_pakai}. Isi data: {link_formulir}';
    expect(renderTemplate(t, { name: 'Sinta', product: null, lastCheck: null, usage: 'Krim: oles tipis malam hari', formLink: 'https://x/isi-data?t=abc' }))
      .toBe('Cara pakai: Krim: oles tipis malam hari. Isi data: https://x/isi-data?t=abc');
    expect(renderTemplate(t, { name: 'Sinta', product: null, lastCheck: null }))
      .toBe('Cara pakai: ikuti petunjuk pada kemasan, dan tanyakan ke kami bila ragu. Isi data: (tautan formulir)');
  });
  it('fills all variables and leaves other braces alone', () => {
    const t = 'Halo Kak {nama}, cek {tanggal_cek}: {ringkasan_kulit}. Coba {produk}. {lainnya}';
    expect(renderTemplate(t, { name: 'SINTA', product: 'Serum C', lastCheck: { measured_at: '2026-11-20', skin_type: 'oily', moisture_total: 30, bad: [] } }))
      .toBe('Halo Kak Sinta, cek 20 Nov 2026: tipe kulit Kakak berminyak dengan kelembapannya 30%, secara umum kondisinya baik. Coba Serum C. {lainnya}');
  });
  it('fallbacks without product or skin check', () => {
    expect(renderTemplate('{produk} / {tanggal_cek}', { name: 'A', product: null, lastCheck: null }))
      .toBe('produk yang kami rekomendasikan / kunjungan terakhir');
  });
});

describe('waLink', () => {
  it('encodes the message', () => {
    expect(waLink('6281234567890', 'Halo Kak & sampai jumpa 😊')).toBe(`https://wa.me/6281234567890?text=${encodeURIComponent('Halo Kak & sampai jumpa 😊')}`);
  });
  it('no link for masked or missing numbers', () => {
    expect(waLink(null, 'x')).toBeNull();
    expect(waLink('62******12', 'x')).toBeNull();
  });
});
