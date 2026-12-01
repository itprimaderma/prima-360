import { describe, it, expect } from 'vitest';
import { mapChannel, mapContact, mapContactDetail, mapOrder, mapProducts, parseBirthDate, parseGender, ORDER_DETAIL_VERSION } from './jubelio-map.ts';

// Shapes copied from the M0 samples, values fictional.
describe('mapChannel', () => {
  it.each([
    ['SHOPEE', 'shopee'], ['Shop | Tokopedia', 'tiktok'], ['TOKOPEDIA', 'tokopedia'],
    ['JUBELIO-POS', 'pos'], ['', 'other'], [null, 'other'], ['LAZADA', 'other'],
  ])('%s → %s', (input, out) => expect(mapChannel(input as string)).toBe(out));
});

describe('mapContact', () => {
  it('prefers a valid number from mobile or phone', () => {
    const c = mapContact({ contact_id: 7, contact_name: ' Sinta ', phone: '******12 - 998877', mobile: '0812-3456-7890',
      shipping_address: 'Jl. Mawar 1', shipping_city: 'Bandung', category_display: 'Pelanggan Primaderma Center' });
    expect(c).toEqual({ jubelio_contact_id: 7, name: 'Sinta', phone_raw: '0812-3456-7890', phone_normalized: '6281234567890',
      phone_status: 'valid', email: null, address_text: 'Jl. Mawar 1, Bandung', category: 'Pelanggan Primaderma Center' });
  });
  it('marketplace buyer: masked number, no merge key', () => {
    const c = mapContact({ contact_id: 8, contact_name: 'b***i', phone: '******99 - 123456789', mobile: null });
    expect(c.phone_status).toBe('masked');
    expect(c.phone_normalized).toBeNull();
    expect(c.phone_raw).toBe('******99 - 123456789');
  });
  it('missing number and name', () => {
    const c = mapContact({ contact_id: 9, contact_name: '', phone: null, mobile: '' });
    expect(c).toMatchObject({ name: '(tanpa nama)', phone_status: 'missing', phone_raw: null, address_text: null });
  });
});

describe('mapProducts', () => {
  it('one row per variant, duplicate SKUs dropped', () => {
    const rows = mapProducts([
      { item_name: 'Cream', variants: [{ item_id: 1, item_code: 'A1', item_name: 'Cream 10 g' }, { item_id: 2, item_code: 'A1' }] },
      { item_name: 'Toner', variants: [{ item_id: 3, item_code: 'B1', item_name: 'Toner' }] },
    ]);
    expect(rows).toEqual([
      { jubelio_item_id: 1, sku: 'A1', name: 'Cream 10 g' },
      { jubelio_item_id: 2, sku: null, name: 'Cream' },
      { jubelio_item_id: 3, sku: 'B1', name: 'Toner' },
    ]);
  });
});

describe('mapOrder', () => {
  it('merges list row and detail', () => {
    const o = mapOrder(
      { salesorder_id: 10300, salesorder_no: 'TT-1', transaction_date: '2026-04-25T10:49:19.000Z', is_paid: true,
        grand_total: '46500.0000', internal_status: 'COMPLETED', channel_name: 'Shop | Tokopedia', last_modified: '2026-04-26T14:50:17.184Z' },
      { contact_id: 11289, items: [{ salesorder_detail_id: 20963, item_id: 35, item_code: 'PD1', item_name: 'Cream', qty: '2.0000', price: '23250.4000' }] },
    );
    expect(o).toEqual({
      jubelio_order_id: 10300, jubelio_contact_id: 11289, channel: 'tiktok', order_no: 'TT-1',
      ordered_at: '2026-04-25T10:49:19.000Z', status: 'COMPLETED', is_paid: true, grand_total: 46500,
      last_modified_at: '2026-04-26T14:50:17.184Z',
      location_name: null, salesman_id: null, salesman_name: null, cashier: null, payment_methods: [],
      points_gained: 0, is_shipped: false, discount_total: 0, detail_version: ORDER_DETAIL_VERSION,
      items: [{ jubelio_detail_id: 20963, item_id: 35, sku: 'PD1', product_name: 'Cream', qty: 2, unit_price: 23250, is_free_gift: false, promotion_name: null }],
    });
  });
  it('reads the POS fields (salesman = BA, cashier, payments, promo gifts)', () => {
    const o = mapOrder({ salesorder_id: 5, channel_name: 'JUBELIO-POS', transaction_date: '2026-11-20T03:00:00Z' }, {
      contact_id: 9, location_name: 'Pusat', salesmen_id: 12, salesmen_name: ' Rina ', username: 'kasir1', point_gained: '3.0000',
      pos_payment: [{ payment_name: 'QRIS', payment_amount: '10000' }, { payment_name: 'Kas' }, { payment_name: 'QRIS' }],
      pos_is_shipping: true, add_disc: '5000.0000', total_disc: '1000.0000',
      items: [{ salesorder_detail_id: 1, item_id: 2, item_name: 'Lotion', qty: '1', price: '0', is_free_gift: true, promotion_name: 'Buy2Get3' }],
    });
    expect(o).toMatchObject({ channel: 'pos', location_name: 'Pusat', salesman_id: 12, salesman_name: 'Rina', cashier: 'kasir1',
      payment_methods: ['QRIS', 'Kas'], points_gained: 3, is_shipped: true, discount_total: 6000 });
    expect(o.items[0]).toMatchObject({ is_free_gift: true, promotion_name: 'Buy2Get3' });
  });
  it('POS item quantity comes from qty_in_base when qty is 0', () => {
    const o = mapOrder({ salesorder_id: 6, channel_name: 'JUBELIO-POS', transaction_date: '2026-11-20T03:00:00Z' }, {
      items: [{ salesorder_detail_id: 3, item_id: 4, item_name: 'Krim', qty: '0.0000', qty_in_base: '2.0000', price: '36500.0000' }],
    });
    expect(o.items[0]).toMatchObject({ qty: 2, unit_price: 36500 });
  });
  it('tolerates a missing detail', () => {
    const o = mapOrder({ salesorder_id: 1, transaction_date: '2026-01-01T00:00:00Z', channel_name: 'SHOPEE' }, null);
    expect(o).toMatchObject({ jubelio_contact_id: null, items: [], order_no: '1', status: 'UNKNOWN', grand_total: 0 });
  });
});

describe('contact details', () => {
  it.each([['P', 'female'], ['perempuan', 'female'], ['L', 'male'], ['Laki-laki', 'male'], ['', null], ['x', null]])(
    'gender %s → %s', (a, b) => expect(parseGender(a)).toBe(b));
  it('birth dates', () => {
    expect(parseBirthDate('1990-01-15T00:00:00.000Z')).toBe('1990-01-15');
    expect(parseBirthDate('1800-01-01')).toBeNull();
    expect(parseBirthDate(null)).toBeNull();
  });
  it('maps a contact detail', () => {
    expect(mapContactDetail({ contact_id: 7, created_date: '2025-12-01T02:00:00Z', b_birthday: '1992-05-06', b_sex: 'P', is_loyalty_member: false }))
      .toEqual({ jubelio_contact_id: 7, registered_at: '2025-12-01T02:00:00Z', birth_date: '1992-05-06', gender: 'female', is_loyalty_member: false });
  });
});
