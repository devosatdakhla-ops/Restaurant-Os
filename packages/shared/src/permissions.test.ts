import { describe, expect, it } from 'vitest';

import {
  BUILT_IN_ROLE_KEYS,
  BUILT_IN_ROLES,
  PERMISSION_KEYS,
  permissionsOfBuiltInRole,
} from './permissions.js';

/**
 * Pins the matrix to the expanded role and permission set, and the exact
 * set each role starts with. A change here is a change to the plan, and the
 * test says so.
 */
describe('the permission matrix of the built-in roles', () => {
  it('carries exactly the expanded built-in roles', () => {
    expect(BUILT_IN_ROLE_KEYS).toEqual([
      'owner',
      'global_manager',
      'branch_manager',
      'cashier',
      'kitchen',
      'waiter',
      'stockkeeper',
      'accountant',
    ]);
  });

  it('lists every key once, in the order of PERMISSION_KEYS', () => {
    for (const role of BUILT_IN_ROLES) {
      const keys = role.permissions as readonly string[];
      expect(new Set(keys).size, role.key).toBe(keys.length);
      const ordered = (PERMISSION_KEYS as readonly string[]).filter((key) =>
        keys.includes(key),
      );
      expect(keys, role.key).toEqual(ordered);
    }
  });

  it('grants the owner every key', () => {
    expect(BUILT_IN_ROLES[0]!.permissions).toEqual(PERMISSION_KEYS);
  });

  it('grants the global manager operating permissions', () => {
    const global = BUILT_IN_ROLES[1]!.permissions as readonly string[];
    expect(global).toContain('floor.write');
    expect(global).toContain('inventory.write');
    expect(global).toContain('accounting.read');
    expect(global).not.toContain('accounting.approve');
    expect(global).not.toContain('accounting.close');
  });

  it('grants the branch manager what the global manager has, minus users and roles', () => {
    const branch = BUILT_IN_ROLES[2]!.permissions as readonly string[];
    expect(branch).not.toContain('users.read');
    expect(branch).not.toContain('users.write');
    expect(branch).not.toContain('roles.write');
    // نقطة التقسيم: الفرع نعم، والمستخدمون لا.
    expect(branch).toContain('branch.write');
    expect(branch).not.toContain('users.read');
  });

  it('leaves the cashier selling, not managing', () => {
    expect(BUILT_IN_ROLES[3]!.permissions).toEqual([
      'catalog.read',
      'availability.write',
      'orders.create',
      'orders.read',
      'shifts.open',
      'shifts.close',
    ]);
  });

  it('leaves the kitchen its screens and nothing else', () => {
    expect(BUILT_IN_ROLES[4]!.permissions).toEqual([
      'catalog.read',
      'availability.write',
      'kds.read',
      'kds.write',
    ]);
  });

  it('answers an unknown role with an empty list', () => {
    expect(permissionsOfBuiltInRole('no-such-role')).toEqual([]);
  });
});
