// Menu structure shared by the sidebar, the command palette (E18) and the page help (E19).
import {
  ClipboardCheck, FileUp, GitMerge, HardDrive, LayoutDashboard, ListChecks, MessageCircle, MessageSquareText,
  RefreshCw, ScrollText, UserCog, Users, Wand2, type LucideIcon,
} from 'lucide-react';
import type { Role } from '../lib/username';

export interface NavItem { to: string; label: string; icon: LucideIcon; roles: Role[]; badge?: 'tasks' | 'review'; keywords?: string }
const ALL: Role[] = ['admin', 'ba', 'developer'];

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: 'Operasional',
    items: [
      { to: '/tugas', label: 'Tugas Hari Ini', icon: ListChecks, roles: ALL, badge: 'tasks', keywords: 'todo ulang tahun hubungi' },
      { to: '/', label: 'Ringkasan', icon: LayoutDashboard, roles: ALL, keywords: 'dashboard beranda kinerja ba statistik' },
      { to: '/pelanggan', label: 'Pelanggan', icon: Users, roles: ALL, keywords: 'customer member daftar ekspor csv' },
      { to: '/unggah-linevu', label: 'Unggah LineVu', icon: FileUp, roles: ['admin', 'ba'], keywords: 'pdf analisis kulit upload' },
      { to: '/review', label: 'Review Penggabungan', icon: GitMerge, roles: ALL, badge: 'review', keywords: 'cocokkan linevu antrean' },
      { to: '/followup', label: 'Follow Up', icon: MessageCircle, roles: ALL, keywords: 'whatsapp wa pesan' },
    ],
  },
  {
    group: 'Pengaturan',
    items: [
      { to: '/kualitas-data', label: 'Kualitas Data', icon: ClipboardCheck, roles: ['admin', 'developer'], keywords: 'ganda duplikat rapikan' },
      { to: '/template', label: 'Template WA', icon: MessageSquareText, roles: ALL, keywords: 'pesan whatsapp' },
      { to: '/aturan', label: 'Aturan Otomatis', icon: Wand2, roles: ALL, keywords: 'saran produk rule' },
      { to: '/sinkronisasi', label: 'Sinkronisasi', icon: RefreshCw, roles: ALL, keywords: 'sync jubelio' },
      { to: '/pengguna', label: 'Pengguna', icon: UserCog, roles: ['admin'], keywords: 'user akun ba kata sandi' },
      { to: '/penyimpanan', label: 'Penyimpanan', icon: HardDrive, roles: ['admin', 'developer'], keywords: 'storage foto kuota' },
      { to: '/audit', label: 'Audit Log', icon: ScrollText, roles: ['admin', 'developer'], keywords: 'riwayat aktivitas error log' },
    ],
  },
];

export const navFor = (role: Role) => NAV.flatMap((g) => g.items).filter((n) => n.roles.includes(role));
