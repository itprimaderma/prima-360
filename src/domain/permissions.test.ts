import { describe, it, expect } from 'vitest';
import { can, type Permission } from './permissions.ts';
import { ROLES, type Role } from './username.ts';

const who = (p: Permission) => ROLES.filter((r) => can(r, p));

describe('role matrix', () => {
  it('each role gets everything of the role below it (developer stays read-only)', () => {
    const order: Role[] = ['ba', 'supervisor', 'admin', 'super_admin'];
    const perms: Permission[] = ['serve', 'linevu.upload', 'team.all', 'customers.merge', 'sales.view', 'export', 'quality.view',
      'settings.edit', 'sync.run', 'audit.view', 'storage.view', 'users.manage', 'customers.erase'];
    for (const p of perms) for (let i = 0; i < order.length - 1; i++) if (can(order[i], p)) expect(can(order[i + 1], p)).toBe(true);
    for (const p of ['serve', 'linevu.upload', 'customers.merge', 'export', 'settings.edit', 'sync.run', 'users.manage', 'customers.erase'] as Permission[])
      expect(can('developer', p)).toBe(false);
  });
  it('the owner\'s decisions', () => {
    expect(who('export')).toEqual(['admin', 'super_admin']);
    expect(who('sales.view')).toEqual(['supervisor', 'admin', 'super_admin']); // BA: no sales menu
    expect(who('customers.merge')).toEqual(['supervisor', 'admin', 'super_admin']);
    expect(who('users.manage')).toEqual(['super_admin']);
    expect(who('customers.erase')).toEqual(['super_admin']);
    expect(can(null, 'serve')).toBe(false);
  });
});
