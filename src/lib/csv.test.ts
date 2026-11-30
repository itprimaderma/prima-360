import { describe, it, expect } from 'vitest';
import { toCsv } from './csv.ts';

describe('toCsv', () => {
  it('Excel-friendly: BOM, semicolons, CRLF, quoting, phone kept as text', () => {
    const csv = toCsv([{ name: 'Sinta; "Uji"', phone: '6281234567890', spend: 150000, note: null }], [
      { header: 'Nama', value: (r) => r.name },
      { header: 'HP', value: (r) => r.phone, text: true },
      { header: 'Belanja', value: (r) => r.spend },
      { header: 'Catatan', value: (r) => r.note },
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1)).toBe('Nama;HP;Belanja;Catatan\r\n"Sinta; ""Uji""";="6281234567890";150000;\r\n');
  });
  it('short or masked phones are not wrapped', () => {
    const csv = toCsv([{ p: '62******99' }], [{ header: 'HP', value: (r) => r.p, text: true }]);
    expect(csv.slice(1)).toBe('HP\r\n62******99\r\n');
  });
});
