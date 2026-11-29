import type { CurrentUser } from '@ros/shared/schemas/auth';
import { describe, expect, it } from 'vitest';

import { hasAnyRole, landingPathFor, MANAGEMENT_ROLE_KEYS } from './roles.js';

function userWith(roles: string[]): CurrentUser {
  return {
    id: '018f6c9e-0000-7000-8000-000000000001',
    displayName: 'مستخدم',
    email: null,
    branchId: null,
    deviceId: null,
    roles,
  };
}

describe('landingPathFor', () => {
  it('opens the dashboard for the owner and the two managers', () => {
    expect(landingPathFor(userWith(['owner']))).toBe('/admin');
    expect(landingPathFor(userWith(['global_manager']))).toBe('/admin');
    expect(landingPathFor(userWith(['branch_manager']))).toBe('/admin');
  });

  it('opens the call screen for the kitchen', () => {
    expect(landingPathFor(userWith(['kitchen']))).toBe('/board');
  });

  it('opens the cashier for the cashier', () => {
    expect(landingPathFor(userWith(['cashier']))).toBe('/pos');
  });

  it('opens the waiter surface for the waiter', () => {
    expect(landingPathFor(userWith(['waiter']))).toBe('/waiter');
  });

  it('lets the manager who also cooks go to the dashboard, not the board', () => {
    expect(landingPathFor(userWith(['branch_manager', 'kitchen']))).toBe(
      '/admin',
    );
  });

  it('sends unknown and empty roles to the floor screens', () => {
    expect(landingPathFor(userWith([]))).toBe('/pos');
    expect(landingPathFor(userWith(['night_shift']))).toBe('/pos');
  });
});

describe('hasAnyRole', () => {
  it('answers true when one of the roles is allowed', () => {
    expect(
      hasAnyRole(userWith(['cashier', 'kitchen']), MANAGEMENT_ROLE_KEYS),
    ).toBe(false);
    expect(
      hasAnyRole(userWith(['cashier', 'owner']), MANAGEMENT_ROLE_KEYS),
    ).toBe(true);
    expect(hasAnyRole(userWith([]), MANAGEMENT_ROLE_KEYS)).toBe(false);
  });
});
