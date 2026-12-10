// Who may do what (owner's decision, 1 Dec 2026). Menus, pages and buttons ask can(role, …); the database enforces
// the same matrix (supabase/migrations/20261206000001_roles.sql), so hiding a button is never the only guard.
import type { Role } from './username';

export type Permission =
  | 'serve'          // follow-ups, notes, LineVu review, skip tasks
  | 'linevu.upload'
  | 'linevu.delete'  // a skin check and its photos (the customer stays)
  | 'team.all'       // every BA's customers and performance (tasks, dashboard)
  | 'customers.merge'
  | 'sales.view'
  | 'export'         // sales Excel, customer CSV
  | 'quality.view'
  | 'settings.edit'  // WhatsApp templates, automatic rules
  | 'sync.run'
  | 'audit.view'
  | 'storage.view'
  | 'users.manage'   // accounts, BA ↔ Jubelio salesman links
  | 'customers.erase';

const MATRIX: Record<Permission, Role[]> = {
  serve: ['ba', 'supervisor', 'admin', 'super_admin'],
  'linevu.upload': ['ba', 'supervisor', 'admin', 'super_admin'],
  'linevu.delete': ['admin', 'super_admin'],
  'team.all': ['supervisor', 'admin', 'super_admin', 'developer'],
  'customers.merge': ['supervisor', 'admin', 'super_admin'],
  'sales.view': ['supervisor', 'admin', 'super_admin'],
  export: ['admin', 'super_admin'],
  'quality.view': ['supervisor', 'admin', 'super_admin', 'developer'],
  'settings.edit': ['admin', 'super_admin'],
  'sync.run': ['admin', 'super_admin'],
  'audit.view': ['admin', 'super_admin', 'developer'],
  'storage.view': ['admin', 'super_admin', 'developer'],
  'users.manage': ['super_admin'],
  'customers.erase': ['super_admin'],
};

export const can = (role: Role | null | undefined, p: Permission): boolean => !!role && MATRIX[p].includes(role);
export const rolesWith = (p: Permission): Role[] => MATRIX[p];
