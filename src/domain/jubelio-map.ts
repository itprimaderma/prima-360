// Maps Jubelio legacy-API rows (field names verified in M0, docs/m0-laporan.md) to the rows the
// sync_upsert_* database functions expect. Pure functions: no I/O, unit-tested.
import { normalizePhone, type PhoneStatus } from '../lib/phone.ts';

export type Channel = 'shopee' | 'tiktok' | 'tokopedia' | 'pos' | 'other';

/** PRD §7.1: SHOPEE → shopee, "Shop | Tokopedia" (TikTok Shop) → tiktok, TOKOPEDIA → tokopedia, JUBELIO-POS → pos. */
export function mapChannel(name: string | null | undefined): Channel {
  const n = (name ?? '').trim().toUpperCase();
  if (n.includes('SHOPEE')) return 'shopee';
  if (n.startsWith('SHOP |') || n.includes('TIKTOK')) return 'tiktok';
  if (n.includes('TOKOPEDIA')) return 'tokopedia';
  if (n.includes('POS')) return 'pos';
  return 'other';
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const rupiah = (v: unknown): number => Math.round(num(v));

export interface ContactRow {
  jubelio_contact_id: number; name: string; phone_raw: string | null; phone_normalized: string | null;
  phone_status: PhoneStatus; email: string | null; address_text: string | null; category: string | null;
}

/** Uses the best of `mobile` / `phone` (valid > masked > missing); the real number only ever lives on contacts. */
export function mapContact(c: any): ContactRow {
  const candidates = [c.mobile, c.phone].map((v) => normalizePhone(text(v)));
  const best = candidates.find((p) => p.status === 'valid') ?? candidates.find((p) => p.status === 'masked') ?? candidates[0];
  const address = [c.shipping_address, c.shipping_area, c.shipping_city, c.shipping_province].map(text).filter(Boolean).join(', ');
  return {
    jubelio_contact_id: Number(c.contact_id),
    name: text(c.contact_name) ?? '(tanpa nama)',
    phone_raw: best.raw,
    phone_normalized: best.normalized,
    phone_status: best.status,
    email: text(c.email),
    address_text: address || null,
    category: text(c.category_display),
  };
}

export interface ProductRow { jubelio_item_id: number; sku: string | null; name: string }

/** /inventory/items/ returns item groups; order lines point at the variant's item_id. */
export function mapProducts(groups: any[]): ProductRow[] {
  const rows = new Map<number, ProductRow>();
  const skuSeen = new Set<string>();
  for (const g of groups) {
    for (const v of g.variants ?? []) {
      if (v.item_id == null) continue;
      let sku = text(v.item_code);
      if (sku && skuSeen.has(sku)) sku = null; // products.sku is unique
      if (sku) skuSeen.add(sku);
      rows.set(Number(v.item_id), { jubelio_item_id: Number(v.item_id), sku, name: text(v.item_name) ?? text(g.item_name) ?? '(tanpa nama)' });
    }
  }
  return [...rows.values()];
}

export interface OrderItemRow {
  jubelio_detail_id: number | null; item_id: number | null; sku: string | null; product_name: string; qty: number; unit_price: number;
  is_free_gift: boolean; promotion_name: string | null;
}
export interface OrderRow {
  jubelio_order_id: number; jubelio_contact_id: number | null; channel: Channel; order_no: string; ordered_at: string;
  status: string; is_paid: boolean; grand_total: number; last_modified_at: string | null;
  location_name: string | null; salesman_id: number | null; salesman_name: string | null; cashier: string | null;
  payment_methods: string[]; points_gained: number; is_shipped: boolean; discount_total: number;
  /** ORDER_DETAIL_VERSION when built from a detail; older POS rows are re-read once by the sync */
  detail_version: number;
  items: OrderItemRow[];
}

/** Bump when mapOrder reads more from the order detail; the sync then re-reads POS orders below this version. */
// 3: POS item quantities come from qty_in_base (qty is always 0 on POS details)
export const ORDER_DETAIL_VERSION = 3;

/**
 * `list` is the row from /sales/orders/, `detail` the one from /sales/orders/{id} (contact_id and items live only
 * there). Every list field also exists on the detail, so a retry can pass just `{ salesorder_id }` as `list`.
 */
export function mapOrder(list: any, detail: any): OrderRow {
  const d = detail ?? {};
  const f = (k: string) => list[k] ?? d[k];
  return {
    jubelio_order_id: Number(f('salesorder_id')),
    jubelio_contact_id: d.contact_id == null ? null : Number(d.contact_id),
    channel: mapChannel(list.channel_name ?? d.source_name),
    order_no: text(f('salesorder_no')) ?? String(f('salesorder_id')),
    ordered_at: f('transaction_date') ?? f('created_date'),
    status: text(f('internal_status')) ?? 'UNKNOWN',
    is_paid: Boolean(f('is_paid')),
    grand_total: rupiah(f('grand_total')),
    last_modified_at: f('last_modified') ?? null,
    // POS details (verified on 300 orders, 30 Nov 2026): salesmen = the BA who served, username = cashier
    location_name: text(f('location_name')),
    salesman_id: d.salesmen_id == null ? null : Number(d.salesmen_id),
    salesman_name: text(d.salesmen_name),
    cashier: text(d.username ?? d.user_name),
    payment_methods: [...new Set<string>((d.pos_payment ?? []).map((p: any) => text(p.payment_name)).filter(Boolean))],
    points_gained: num(d.point_gained),
    is_shipped: Boolean(d.pos_is_shipping),
    discount_total: rupiah(d.add_disc) + rupiah(d.total_disc),
    detail_version: detail ? ORDER_DETAIL_VERSION : 1,
    items: (d.items ?? []).map((i: any): OrderItemRow => ({
      jubelio_detail_id: i.salesorder_detail_id == null ? null : Number(i.salesorder_detail_id),
      item_id: i.item_id == null ? null : Number(i.item_id),
      sku: text(i.item_code),
      product_name: text(i.item_name) ?? '(tanpa nama)',
      // POS details send qty = 0 and the real quantity in qty_in_base (all 677 sampled POS items, 1 Dec 2026)
      qty: num(i.qty) > 0 ? num(i.qty) : num(i.qty_in_base),
      unit_price: rupiah(i.price),
      is_free_gift: Boolean(i.is_free_gift),
      promotion_name: text(i.promotion_name),
    })),
  };
}

export interface ContactDetailRow {
  jubelio_contact_id: number; registered_at: string | null; birth_date: string | null;
  gender: 'female' | 'male' | null; is_loyalty_member: boolean | null;
}

/** Jubelio's sex field is free-form in practice (L/P, M/F, words); unknown values stay null. */
export function parseGender(v: unknown): 'female' | 'male' | null {
  const s = String(v ?? '').trim().toLowerCase();
  if (/^(p|f|w|perempuan|wanita|female|2)$/.test(s)) return 'female';
  if (/^(l|m|laki|laki-laki|pria|male|1)$/.test(s)) return 'male';
  return null;
}

/** "1990-01-15", "1990-01-15T00:00:00.000Z" → "1990-01-15"; implausible years → null. */
export function parseBirthDate(v: unknown): string | null {
  const m = String(v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]);
  return y >= 1900 && y <= new Date().getFullYear() ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** GET /contacts/{id} → registration date, birthday, gender, loyalty flag. */
export function mapContactDetail(c: any): ContactDetailRow {
  return {
    jubelio_contact_id: Number(c.contact_id),
    registered_at: text(c.created_date),
    birth_date: parseBirthDate(c.b_birthday ?? c.dob),
    gender: parseGender(c.b_sex),
    is_loyalty_member: typeof c.is_loyalty_member === 'boolean' ? c.is_loyalty_member : null,
  };
}

/** GET /contacts/{id} uses s_* address fields; give it the /contacts/customers/ list shape for mapContact. */
export function contactRowFromDetail(c: any) {
  return {
    contact_id: c.contact_id, contact_name: c.contact_name, phone: c.phone, mobile: c.mobile, email: c.email,
    shipping_address: c.s_address ?? c.b_address, shipping_area: c.s_area, shipping_city: c.s_city, shipping_province: c.s_province,
    category_display: c.category_display,
  };
}
