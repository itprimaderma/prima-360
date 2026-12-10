// PRD §8: dates as DD MMM YYYY in WIB, rupiah as Rp1.234.567.
const TZ = 'Asia/Jakarta';

export const formatDate = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(iso)) : '—';

export const formatDateTime = (iso: string | null | undefined) =>
  iso ? `${formatDate(iso)}, ${new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(iso))} WIB` : '—';

export const formatNumber = (n: number | null | undefined) => (n ?? 0).toLocaleString('id-ID');

export const formatRupiah = (n: number | null | undefined) => `Rp${formatNumber(Math.round(n ?? 0))}`;

/** "3 mnt 20 dtk" */
export function formatDuration(fromIso: string, toIso?: string | null): string {
  const s = Math.max(0, Math.round(((toIso ? Date.parse(toIso) : Date.now()) - Date.parse(fromIso)) / 1000));
  if (s < 60) return `${s} dtk`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} mnt ${s % 60} dtk` : `${Math.floor(m / 60)} jam ${m % 60} mnt`;
}

/** "baru saja", "5 mnt lalu", "3 jam lalu", "kemarin", "4 hari lalu", then the date (notifications). */
export function formatRelative(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'baru saja';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} jam lalu`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'kemarin';
  return d < 7 ? `${d} hari lalu` : formatDate(iso);
}

/** 6282230482273 → 0822-3048-2273 (also for masked numbers such as 62822*****273). Other text is returned as is. */
export function formatPhone(p: string | null | undefined): string | null {
  if (!p) return p ?? null;
  if (!/^62[\d*]{8,12}$/.test(p)) return p;
  const local = `0${p.slice(2)}`;
  return [local.slice(0, 4), local.slice(4, 8), local.slice(8)].filter(Boolean).join('-');
}
