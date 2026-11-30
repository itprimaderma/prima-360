// Indonesian labels for Jubelio values (PRD §13 rule 4).
import type { Channel } from './jubelio-map';

export const CHANNEL_LABEL: Record<Channel, string> = {
  shopee: 'Shopee', tiktok: 'TikTok Shop', tokopedia: 'Tokopedia', pos: 'Toko (POS)', other: 'Lainnya',
};

const ORDER_STATUS: Record<string, string> = {
  COMPLETED: 'Selesai', CANCELED: 'Dibatalkan', CANCELLED: 'Dibatalkan', RETURNED: 'Dikembalikan',
  PAID: 'Dibayar', PENDING: 'Menunggu', SHIPPED: 'Dikirim', PROCESSING: 'Diproses',
};
export const orderStatusLabel = (s: string) => ORDER_STATUS[s] ?? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

export const FOLLOWUP_STATUS_LABEL: Record<string, string> = {
  planned: 'Direncanakan', sent: 'Terkirim', replied: 'Dibalas', bought: 'Membeli', cancelled: 'Dibatalkan',
};
