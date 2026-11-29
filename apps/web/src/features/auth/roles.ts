import type { RoleKey } from '@ros/shared/permissions';
import type { CurrentUser } from '@ros/shared/schemas/auth';

/**
 * Route access and landing places, by the role keys the session carries.
 *
 * The server checks permissions on every request; these lists only steer the
 * interface — which screen opens after signing in, and which skeletons refuse
 * a walk-in. The built-in keys of plan §5.4 are the ones the seed creates; a
 * custom role lands on the floor screens until M2 moves this decision onto
 * the permission keys the session will carry.
 */

/** The roles the dashboard opens for: the owner and the two managers. */
export const MANAGEMENT_ROLE_KEYS: readonly RoleKey[] = [
  'owner',
  'global_manager',
  'branch_manager',
];

/** The roles the kitchen and call screens open for. */
export const KDS_ROLE_KEYS: readonly RoleKey[] = [
  'owner',
  'global_manager',
  'branch_manager',
  'kitchen',
];

export const WAITER_ROLE_KEYS: readonly RoleKey[] = ['waiter', 'owner'];

export function hasAnyRole(
  user: CurrentUser,
  allowed: readonly RoleKey[],
): boolean {
  return user.roles.some((role) => allowed.includes(role as RoleKey));
}

/** Where a user lands after signing in: the screen their roles work from. */
export function landingPathFor(user: CurrentUser): string {
  if (hasAnyRole(user, MANAGEMENT_ROLE_KEYS)) {
    return '/admin';
  }
  if (hasAnyRole(user, KDS_ROLE_KEYS)) {
    return '/board';
  }
  if (hasAnyRole(user, WAITER_ROLE_KEYS)) {
    return '/waiter';
  }
  return '/pos';
}
