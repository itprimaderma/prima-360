// Maps Jubelio legacy-API rows (field names verified in M0, docs/m0-laporan.md) to the rows the
// sync_upsert_* database functions expect. Pure functions: no I/O, unit-tested.
import { normalizePhone, type PhoneStatus } from './phone.ts';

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
}
export interface OrderRow {
  jubelio_order_id: number; jubelio_contact_id: number | null; channel: Channel; order_no: string; ordered_at: string;
  status: string; is_paid: boolean; grand_total: number; last_modified_at: string | null; items: OrderItemRow[];
}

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
    items: (d.items ?? []).map((i: any): OrderItemRow => ({
      jubelio_detail_id: i.salesorder_detail_id == null ? null : Number(i.salesorder_detail_id),
      item_id: i.item_id == null ? null : Number(i.item_id),
      sku: text(i.item_code),
      product_name: text(i.item_name) ?? '(tanpa nama)',
      qty: num(i.qty),
      unit_price: rupiah(i.price),
    })),
  };
}
