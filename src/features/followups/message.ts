// §6.8: WhatsApp follow-up text from a template (FR-F2) and the wa.me link (FR-F3). Pure, unit-tested.
import { METRIC_LABEL, SKIN_TYPE_LABEL } from '../../domain/skin-labels';
import { formatDate } from '../../lib/format';
import type { Metric, SkinType } from '../../pdf/types';

export const TEMPLATE_VARS = [
  ['{nama}', 'nama pelanggan'],
  ['{produk}', 'produk yang dipilih'],
  ['{tanggal_cek}', 'tanggal cek kulit terakhir'],
  ['{ringkasan_kulit}', 'ringkasan hasil kulit terakhir'],
  ['{cara_pakai}', 'cara pakai produk'],
  ['{link_formulir}', 'tautan formulir data'],
] as const;

/** "SITI AMINAH" → "Siti Aminah"; mixed-case names are kept as typed. */
export function friendlyName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (n !== n.toUpperCase()) return n;
  return n.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

export interface LastCheck {
  measured_at: string;
  skin_type: SkinType | null;
  moisture_total: number | null;
  bad: Metric[];
}

/** Plain-language summary of the latest LineVu result for {ringkasan_kulit}. */
export function skinSummary(c: LastCheck | null): string {
  if (!c) return 'kami siap membantu merawat kulit Kakak';
  const parts: string[] = [];
  if (c.skin_type) parts.push(`tipe kulit Kakak ${SKIN_TYPE_LABEL[c.skin_type].toLowerCase()}`);
  if (c.moisture_total !== null) parts.push(`kelembapannya ${c.moisture_total}%`);
  const bad = c.bad.map((m) => METRIC_LABEL[m].toLowerCase());
  const care = bad.length === 0 ? 'secara umum kondisinya baik'
    : `yang perlu perhatian: ${bad.length === 1 ? bad[0] : `${bad.slice(0, -1).join(', ')} dan ${bad[bad.length - 1]}`}`;
  return [parts.join(' dengan '), care].filter(Boolean).join(', ');
}

export interface MessageVars { name: string; product: string | null; lastCheck: LastCheck | null; usage?: string | null; formLink?: string | null }

export function renderTemplate(body: string, v: MessageVars): string {
  const values: Record<string, string> = {
    '{nama}': friendlyName(v.name),
    '{produk}': v.product?.trim() || 'produk yang kami rekomendasikan',
    '{tanggal_cek}': v.lastCheck ? formatDate(v.lastCheck.measured_at) : 'kunjungan terakhir',
    '{ringkasan_kulit}': skinSummary(v.lastCheck),
    '{cara_pakai}': v.usage?.trim() || 'ikuti petunjuk pada kemasan, dan tanyakan ke kami bila ragu',
    '{link_formulir}': v.formLink || '(tautan formulir)',
  };
  return body.replace(/\{(nama|produk|tanggal_cek|ringkasan_kulit|cara_pakai|link_formulir)\}/g, (m) => values[m]);
}

/** wa.me link; null when the number cannot receive WhatsApp from us (masked / missing). */
export function waLink(phoneNormalized: string | null, text: string): string | null {
  if (!phoneNormalized || !/^62\d{8,12}$/.test(phoneNormalized)) return null;
  return `https://wa.me/${phoneNormalized}?text=${encodeURIComponent(text)}`;
}
