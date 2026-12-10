// The one route table (Dec 2026): every signed-in page with its path, title, icon, roles and code-split loader.
// The router (main.tsx), the sidebar, the tabs, the command palette, page titles and preloading all read it.
// SIDEBAR = the short menu: pages that belong together share one menu item and are switched with tabs.
import {
  Activity, ClipboardCheck, ClipboardList, FileSpreadsheet, Package, FileUp, GitMerge, HardDrive, LayoutDashboard, ListChecks, MessageCircle, MessageSquareText,
  RefreshCw, ScanFace, ScrollText, Settings, UserCog, Users, Wand2, type LucideIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { ROLES, type Role } from '../domain/username';
import { rolesWith } from '../domain/permissions';

export type BadgeKey = 'tasks' | 'review' | 'forms';
export interface NavItem {
  to: string; label: string; tab?: string; icon: LucideIcon; roles: Role[]; badge?: BadgeKey; keywords?: string;
  /** code-split page; also called on hover to preload */
  load: () => Promise<{ default: ComponentType }>;
  /** not in the menu or the command palette (e.g. a customer profile) */
  hidden?: boolean;
}
const ALL: Role[] = [...ROLES];

export const PAGES: NavItem[] = [
  { to: '/tugas', load: () => import('../features/tasks/TasksPage').then((m) => ({ default: m.TasksPage })), label: 'Tugas Hari Ini', icon: ListChecks, roles: ALL, badge: 'tasks', keywords: 'todo ulang tahun hubungi' },
  { to: '/', load: () => import('../features/dashboard/HomePage').then((m) => ({ default: m.HomePage })), label: 'Ringkasan', icon: LayoutDashboard, roles: ALL, keywords: 'dashboard beranda kinerja ba statistik' },
  { to: '/pelanggan', load: () => import('../features/customers/CustomersPage').then((m) => ({ default: m.CustomersPage })), label: 'Pelanggan', tab: 'Daftar', icon: Users, roles: ALL, keywords: 'customer member daftar ekspor csv' },
  { to: '/isian-qr', load: () => import('../features/forms/SubmissionsPage').then((m) => ({ default: m.SubmissionsPage })), label: 'Isian formulir QR', tab: 'Isian QR', icon: ClipboardList, roles: ALL, badge: 'forms', keywords: 'qr formulir data lengkap persetujuan whatsapp' },
  { to: '/followup', load: () => import('../features/followups/FollowupsPage').then((m) => ({ default: m.FollowupsPage })), label: 'Follow Up', tab: 'Daftar', icon: MessageCircle, roles: ALL, keywords: 'whatsapp wa pesan' },
  { to: '/aktivitas-followup', load: () => import('../features/followups/ActivityPage').then((m) => ({ default: m.ActivityPage })), label: 'Aktivitas follow up BA', tab: 'Aktivitas BA', icon: Activity, roles: rolesWith('team.all'), keywords: 'kinerja ba follow up dibalas laporan' },
  { to: '/analisis-kulit', load: () => import('../features/linevu/AnalysesPage').then((m) => ({ default: m.AnalysesPage })), label: 'Analisis Kulit', tab: 'Daftar', icon: ScanFace, roles: ALL, keywords: 'linevu hasil kulit perbandingan foto' },
  { to: '/analisis-kulit/tambah', load: () => import('../features/linevu/UploadPage').then((m) => ({ default: m.UploadPage })), label: 'Impor LineVu', tab: 'Impor PDF', icon: FileUp, roles: rolesWith('linevu.upload'), keywords: 'pdf analisis kulit upload unggah' },
  { to: '/review', load: () => import('../features/linevu/ReviewPage').then((m) => ({ default: m.ReviewPage })), label: 'Review LineVu', tab: 'Review', icon: GitMerge, roles: ALL, badge: 'review', keywords: 'cocokkan penggabungan antrean' },
  { to: '/penjualan', load: () => import('../features/sales/SalesPage').then((m) => ({ default: m.SalesPage })), label: 'Penjualan', icon: FileSpreadsheet, roles: rolesWith('sales.view'), keywords: 'ekspor excel laporan omzet harian bulanan tahunan' },
  { to: '/template', load: () => import('../features/followups/TemplatesPage').then((m) => ({ default: m.TemplatesPage })), label: 'Template WA', icon: MessageSquareText, roles: ALL, keywords: 'pesan whatsapp pengaturan' },
  { to: '/aturan', load: () => import('../features/rules/RulesPage').then((m) => ({ default: m.RulesPage })), label: 'Aturan Otomatis', tab: 'Aturan', icon: Wand2, roles: ALL, keywords: 'saran produk rule pengaturan' },
  { to: '/produk', load: () => import('../features/products/ProductsPage').then((m) => ({ default: m.ProductsPage })), label: 'Produk & cara pakai', tab: 'Produk', icon: Package, roles: ALL, keywords: 'cara pakai produk pengaturan' },
  { to: '/sinkronisasi', load: () => import('../features/sync/SyncPage').then((m) => ({ default: m.SyncPage })), label: 'Sinkronisasi', icon: RefreshCw, roles: ALL, keywords: 'sync jubelio pengaturan' },
  { to: '/kualitas-data', load: () => import('../features/data-quality/DataQualityPage').then((m) => ({ default: m.DataQualityPage })), label: 'Kualitas Data', icon: ClipboardCheck, roles: rolesWith('quality.view'), keywords: 'ganda duplikat rapikan pengaturan' },
  { to: '/pengguna', load: () => import('../features/users/UsersPage').then((m) => ({ default: m.UsersPage })), label: 'Pengguna', icon: UserCog, roles: rolesWith('users.manage'), keywords: 'user akun ba kata sandi pengaturan' },
  { to: '/penyimpanan', load: () => import('../features/storage/StoragePage').then((m) => ({ default: m.StoragePage })), label: 'Penyimpanan', icon: HardDrive, roles: rolesWith('storage.view'), keywords: 'storage foto kuota pengaturan' },
  { to: '/analisis-kulit/:id', load: () => import('../features/linevu/AnalysisPage').then((m) => ({ default: m.AnalysisPage })), label: 'Hasil analisis kulit', icon: ScanFace, roles: ALL, hidden: true },
  { to: '/pelanggan/:id', load: () => import('../features/customers/CustomerPage').then((m) => ({ default: m.CustomerPage })), label: 'Profil pelanggan', icon: Users, roles: ALL, hidden: true },
  { to: '/audit', load: () => import('../features/audit/AuditPage').then((m) => ({ default: m.AuditPage })), label: 'Audit Log', icon: ScrollText, roles: rolesWith('audit.view'), keywords: 'riwayat aktivitas error log pengaturan' },
];

export interface SideItem { label: string; icon: LucideIcon; pages: string[]; badge?: BadgeKey }
export const SIDEBAR: SideItem[][] = [
  [
    { label: 'Tugas Hari Ini', icon: ListChecks, pages: ['/tugas'], badge: 'tasks' },
    { label: 'Ringkasan', icon: LayoutDashboard, pages: ['/'] },
    { label: 'Pelanggan', icon: Users, pages: ['/pelanggan', '/isian-qr'], badge: 'forms' },
    { label: 'Follow Up', icon: MessageCircle, pages: ['/followup', '/aktivitas-followup'] },
    { label: 'Analisis Kulit', icon: ScanFace, pages: ['/analisis-kulit', '/analisis-kulit/tambah', '/review'], badge: 'review' },
    { label: 'Penjualan', icon: FileSpreadsheet, pages: ['/penjualan'] },
  ],
  [
    { label: 'Pengaturan', icon: Settings, pages: ['/template', '/aturan', '/produk', '/sinkronisasi', '/kualitas-data', '/pengguna', '/penyimpanan', '/audit'] },
  ],
];

const byPath = new Map(PAGES.map((p) => [p.to, p]));
export const page = (to: string) => byPath.get(to)!;
export const navFor = (role: Role) => PAGES.filter((n) => !n.hidden && n.roles.includes(role));
/** The pages of a menu item this role may open (the first one is where the menu item links to). */
export const pagesFor = (item: SideItem, role: Role) => item.pages.map(page).filter((p) => p.roles.includes(role));
export const onPath = (path: string, to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`));
/** The menu item that holds the current page. */
export const sideItemFor = (path: string) => SIDEBAR.flat().find((i) => i.pages.some((p) => onPath(path, p)));
/** The page for a path (with :params), e.g. for the browser tab title. */
export const pageFor = (path: string) => PAGES.find((p) => (p.to.includes(':') ? new RegExp(`^${p.to.replace(/:[^/]+/g, '[^/]+')}$`).test(path) : p.to === path));

export interface Crumb { label: string; to?: string }

/** The trail for a path (pure, unit-tested). `detail` = the last step's own name (e.g. a customer). */
export function crumbsFor(path: string, role: Role, detail?: string | null): Crumb[] {
  const home: Crumb = { label: 'Ringkasan', to: '/' };
  if (path === '/') return [{ label: 'Ringkasan' }];
  const page = pageFor(path);
  if (!page) return [home, { label: 'Halaman tidak ditemukan' }];
  const item = sideItemFor(page.hidden ? page.to.replace(/\/:.*$/, '') : page.to);
  const trail: Crumb[] = [home];
  if (item) {
    const first = pagesFor(item, role)[0] ?? pagesFor(item, 'super_admin')[0];
    trail.push({ label: item.label, to: first?.to });
  }
  if (page.hidden) trail.push({ label: detail || page.label });
  else if (!item || page.label !== item.label) trail.push({ label: page.label });
  // the last step is the current page: never a link
  const last = trail[trail.length - 1];
  trail[trail.length - 1] = { label: last.label };
  return trail;
}
