import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { presetRange, summarize, type SaleItem, type SaleOrder } from './sales.ts';
import { buildXlsx, colName, excelDate } from '../../lib/xlsx.ts';

describe('period presets (WIB, weeks start Monday)', () => {
  const today = '2026-12-03'; // Thursday
  it.each([
    ['today', '2026-12-03', '2026-12-03'], ['yesterday', '2026-12-02', '2026-12-02'],
    ['this_week', '2026-11-30', '2026-12-03'], ['last_week', '2026-11-23', '2026-11-29'],
    ['this_month', '2026-12-01', '2026-12-03'], ['last_month', '2026-11-01', '2026-11-30'],
    ['this_year', '2026-01-01', '2026-12-03'], ['last_year', '2025-01-01', '2025-12-31'],
  ] as const)('%s', (p, from, to) => expect(presetRange(p, today)).toEqual({ from, to }));
  it('last month across a year and a Monday "this week"', () => {
    expect(presetRange('last_month', '2027-01-15')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(presetRange('this_week', '2026-11-30')).toEqual({ from: '2026-11-30', to: '2026-11-30' });
  });
});

const order = (o: Partial<SaleOrder>): SaleOrder => ({ order_no: 'X', ordered_at: '2026-12-01T03:00:00Z', status: 'COMPLETED', customer_id: 'c1', customer: 'A',
  phone: null, salesman: 'Rina', cashier: 'k', payments: ['QRIS'], discount: 0, total: 100_000, points: null, items: 1, ...o });
const item = (i: Partial<SaleItem>): SaleItem => ({ order_no: 'X', ordered_at: '2026-12-01T03:00:00Z', status: 'COMPLETED', customer: 'A', salesman: 'Rina',
  sku: null, product: 'Krim', qty: 1, price: 100_000, subtotal: 100_000, free_gift: false, promotion: null, ...i });

describe('sales summary', () => {
  it('counts completed only, per WIB day, BA, payment, product', () => {
    const s = summarize([
      order({ order_no: '1', total: 100_000, discount: 5_000 }),
      order({ order_no: '2', ordered_at: '2026-12-01T18:00:00Z', total: 50_000, salesman: null, customer_id: 'c2', payments: ['Kas', 'QRIS'] }), // 2 Dec 01:00 WIB
      order({ order_no: '3', status: 'CANCELED', total: 999_000 }),
    ], [
      item({ order_no: '1', product: 'Krim', qty: 2, subtotal: 100_000 }),
      item({ order_no: '2', product: 'Serum', qty: 1, subtotal: 50_000 }),
      item({ order_no: '2', product: 'Sampel', qty: 1, subtotal: 0, free_gift: true }),
      item({ order_no: '3', status: 'CANCELED', product: 'Krim', qty: 9, subtotal: 900_000 }),
    ]);
    expect(s).toMatchObject({ orders: 2, revenue: 150_000, avg: 75_000, customers: 2, items: 3, discount: 5_000, cancelled: 1 });
    expect(s.byDay).toEqual([{ day: '2026-12-01', orders: 1, revenue: 100_000 }, { day: '2026-12-02', orders: 1, revenue: 50_000 }]);
    expect(s.byBa.map((b) => b.name)).toEqual(['Rina', '(tanpa BA)']);
    expect(s.byPayment).toEqual([{ name: 'QRIS', orders: 2 }, { name: 'Kas', orders: 1 }]);
    expect(s.topProducts).toEqual([{ product: 'Krim', qty: 2, revenue: 100_000 }, { product: 'Serum', qty: 1, revenue: 50_000 }]);
  });
});

describe('xlsx writer', () => {
  it('column names and Excel dates', () => {
    expect([colName(0), colName(25), colName(26), colName(701), colName(702)]).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA']);
    expect(excelDate(new Date('2026-12-01T00:00:00+07:00'))).toBeCloseTo(46357, 6);
  });
  it('a valid package with typed cells, escaped text and one sheet per tab', () => {
    const zip = unzipSync(buildXlsx([
      { name: 'Transaksi', rows: [{ n: 'A & <B>', t: 150000, d: '2026-12-01T03:00:00Z' }], columns: [
        { header: 'Nama', value: (r) => r.n }, { header: 'Total', type: 'rupiah', value: (r) => r.t }, { header: 'Waktu', type: 'datetime', value: (r) => r.d }] },
      { name: 'Ringkasan/x', rows: [], columns: [{ header: 'Kosong', value: () => null }] },
    ]));
    expect(Object.keys(zip).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml',
      'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
    const s1 = strFromU8(zip['xl/worksheets/sheet1.xml']);
    expect(s1).toContain('<t xml:space="preserve">A &amp; &lt;B&gt;</t>');
    expect(s1).toContain('<c r="B2" s="3"><v>150000</v></c>');
    expect(s1).toMatch(/<c r="C2" s="5"><v>46357\.4166/);
    expect(s1).toContain('<autoFilter ref="A1:C2"/>');
    expect(strFromU8(zip['xl/workbook.xml'])).toContain('<sheet name="Ringkasan x" sheetId="2" r:id="rId2"/>');
  });
});
