// Sprint 2 (B6): product suggestions from the latest LineVu result, using admin-managed rules (product_rules).
// Pure function, unit-tested. Suggestions only — the BA decides what to recommend.
import type { Grade, Metric, SkinType } from '../pdf/types';
import { GRADE_LABEL, METRIC_LABEL, SKIN_TYPE_LABEL } from './skin-labels';

export interface ProductRule {
  id: string;
  kind: 'metric' | 'moisture' | 'skin_type';
  metric: Metric | null;
  grades: Grade[];
  max_value: number | null;
  skin_type: SkinType | null;
  product_id: string;
  note: string | null;
  priority: number;
  is_active: boolean;
  products?: { name: string; sku: string | null } | null;
}

export interface LatestCheck {
  skin_type: SkinType | null;
  moisture_total: number | null;
  metrics: { metric: Metric; grade: Grade | null }[];
}

export interface Suggestion { product_id: string; name: string; reasons: string[]; notes: string[]; priority: number }

/** Why a rule matches this check, or null. */
export function ruleReason(rule: ProductRule, c: LatestCheck): string | null {
  if (!rule.is_active) return null;
  if (rule.kind === 'metric' && rule.metric) {
    const g = c.metrics.find((m) => m.metric === rule.metric)?.grade;
    return g && rule.grades.includes(g) ? `${METRIC_LABEL[rule.metric]}: ${GRADE_LABEL[g]}` : null;
  }
  if (rule.kind === 'moisture' && rule.max_value !== null) {
    return c.moisture_total !== null && c.moisture_total < rule.max_value ? `Kelembapan ${c.moisture_total}% (di bawah ${rule.max_value}%)` : null;
  }
  if (rule.kind === 'skin_type' && rule.skin_type) {
    return c.skin_type === rule.skin_type ? `Tipe kulit ${SKIN_TYPE_LABEL[rule.skin_type].toLowerCase()}` : null;
  }
  return null;
}

/** One entry per product, all matching reasons merged; highest priority, then most reasons, first. */
export function recommendProducts(check: LatestCheck | null, rules: ProductRule[], limit = 5): Suggestion[] {
  if (!check) return [];
  const byProduct = new Map<string, Suggestion>();
  for (const r of rules) {
    const reason = ruleReason(r, check);
    if (!reason) continue;
    const s = byProduct.get(r.product_id) ?? { product_id: r.product_id, name: r.products?.name ?? 'Produk', reasons: [], notes: [], priority: r.priority };
    if (!s.reasons.includes(reason)) s.reasons.push(reason);
    if (r.note && !s.notes.includes(r.note)) s.notes.push(r.note);
    s.priority = Math.max(s.priority, r.priority);
    byProduct.set(r.product_id, s);
  }
  return [...byProduct.values()]
    .sort((a, b) => b.priority - a.priority || b.reasons.length - a.reasons.length || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** RFM segment labels (thresholds in supabase/migrations/20261203000001_sprint2.sql, customer_rfm). */
export const RFM = {
  loyal: { label: 'Setia', tone: 'success', hint: 'belanja ≤ 60 hari lalu, ≥ 4× setahun' },
  potential: { label: 'Potensial', tone: 'info', hint: 'belanja ≤ 60 hari lalu, 2–3× setahun' },
  new: { label: 'Baru', tone: 'violet', hint: 'belanja pertama ≤ 60 hari lalu' },
  at_risk: { label: 'Perlu perhatian', tone: 'warning', hint: 'terakhir belanja 61–120 hari lalu' },
  almost_lost: { label: 'Hampir hilang', tone: 'danger', hint: 'terakhir belanja 121–240 hari lalu' },
  inactive: { label: 'Tidak aktif', tone: 'neutral', hint: 'terakhir belanja > 240 hari lalu' },
} as const;
export type RfmSegment = keyof typeof RFM;
