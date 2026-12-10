// Shared customer queries (profile, quick card, tasks) so every screen reads the same shapes and cache keys.
import { FOCUS_CHANNELS } from '../../domain/focus';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import type { Channel } from '../../domain/jubelio-map';
import type { LatestCheck, ProductRule, RfmSegment } from '../../domain/recommend';
import type { AnalysisRow } from './skin';

export interface Detail {
  customer: {
    id: string; display_name: string; phone: string | null; phone_status: string; email: string | null; gender: 'female' | 'male' | null;
    birth_date: string | null; address_text: string | null; has_jubelio: boolean; has_linevu: boolean; do_not_contact: boolean;
    notes: string | null; first_seen_at: string; is_store: boolean; registered_at: string | null; rfm_segment: RfmSegment | null;
    /** Sprint 5: WhatsApp consent (form or in person) and "data lengkap" = valid phone + birth date + gender */
    wa_consent_at: string | null; data_complete: boolean;
  };
  contacts: { jubelio_contact_id: number; name: string; category: string | null; phone_status: string; phone: string | null }[];
  stats: { order_count: number; all_orders: number; total_spend: number; first_order_at: string | null; last_order_at: string | null;
    member_since: string | null; pos_orders: number; pos_spend: number };
  channels: { channel: Channel; orders: number; spend: number }[];
  salesmen: { name: string; orders: number; last_at: string }[];
}

export function useCustomerDetail(id: string | null | undefined) {
  return useQuery({
    queryKey: ['customer', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('customer_detail', { p_id: id! });
      if (error) throw error;
      return data as Detail | null;
    },
  });
}

export function useLastOrder(id: string | null | undefined) {
  return useQuery({
    queryKey: ['last_order', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('orders')
        .select('id, ordered_at, channel, grand_total, salesman_name, order_items(product_name, qty, is_free_gift)')
        .eq('customer_id', id!).eq('status', 'COMPLETED').in('channel', FOCUS_CHANNELS).order('ordered_at', { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return data as { id: string; ordered_at: string; channel: Channel; grand_total: number; salesman_name: string | null;
        order_items: { product_name: string; qty: number; is_free_gift: boolean }[] } | null;
    },
  });
}

export function useProductRules() {
  return useQuery({
    queryKey: ['product_rules'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('product_rules')
        .select('id, kind, metric, grades, max_value, skin_type, product_id, note, priority, is_active, products(name, sku)').order('priority', { ascending: false });
      if (error) throw error;
      return data as unknown as ProductRule[];
    },
  });
}

/** The latest LineVu result in the shape the recommender needs. */
export function latestCheck(analyses: AnalysisRow[] | undefined): LatestCheck | null {
  const a = analyses?.[analyses.length - 1];
  if (!a) return null;
  return { skin_type: a.skin_type, moisture_total: a.moisture_total, metrics: a.skin_metrics.map((m) => ({ metric: m.metric, grade: m.grade })) };
}

/** Linked LineVu analyses with metrics and zones, oldest first. */
export function useAnalyses(customerId: string) {
  return useQuery({
    queryKey: ['analyses', customerId],
    enabled: !!customerId,
    queryFn: async () => {
      const { data, error } = await supabase.from('skin_analyses')
        .select(`id, measured_at, created_at, customer_id, linevu_name, linevu_birth_date, linevu_gender, skin_age, skin_type, redness_level, acne_level,
                 moisture_total, moisture_t_zone, moisture_u_zone, skin_tone_level, dark_circle_level,
                 skin_metrics(metric, avg_value, age_group_avg, grade, level, photo_path,
                   skin_metric_zones(zone_code, value, age_group_value, skin_tone_index))`)
        .eq('customer_id', customerId).order('measured_at').order('created_at').order('id');
      if (error) throw error;
      return data as unknown as AnalysisRow[];
    },
  });
}

/** Signed URLs (≤ 10 minutes, PRD §7.3) for private photos. */
export function useSignedUrls(paths: string[]) {
  return useQuery({
    queryKey: ['signed', paths],
    enabled: paths.length > 0,
    staleTime: 8 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from('skin-photos').createSignedUrls(paths, 600);
      if (error) throw error;
      return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path!, d.signedUrl]));
    },
  });
}

