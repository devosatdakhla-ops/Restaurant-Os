/**
 * The permission keys and the built-in roles, the plan §5.4 tables as data.
 *
 * Keys are stable: `role_permissions.permission` stores them, routes ask for
 * them by name, and the admin screen groups by them. A key is never renamed —
 * a new fact gets a new key, and a retired key stops being granted.
 */

/**
 * Every permission key the app knows, grouped by feature. New keys join their
 * group; the order here is the order the admin screen shows them in.
 */
export const PERMISSION_KEYS = [
  // المنيو
  'catalog.read',
  'catalog.write',
  'availability.write',
  // المستخدمون والأدوار
  'users.read',
  'users.write',
  'roles.write',
  // الفرع
  'branch.read',
  'branch.write',
  // الطلبات
  'orders.create',
  'orders.read',
  'orders.void',
  'orders.refund',
  'orders.discount',
  'orders.reprint',
  // المطبخ
  'kds.read',
  'kds.write',
  // الوردية والنقد
  'shifts.open',
  'shifts.close',
  'shifts.force_close',
  'cash.move',
  'drawer.open',
  // التقارير
  'reports.read',
  'audit.read',
  // الربط والمزامنة
  'pairing.manage',
  'sync.manage',
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

/** The stable keys of the built-in roles, in the order they are set up. */
export const BUILT_IN_ROLE_KEYS = [
  'owner',
  'global_manager',
  'branch_manager',
  'cashier',
  'kitchen',
] as const;

export type RoleKey = (typeof BUILT_IN_ROLE_KEYS)[number];

/** A role the app sets up for every tenant, with the permissions it starts with. */
export interface BuiltInRole {
  /** Stable key stored in `roles.key`; code refers to keys, never to names. */
  key: RoleKey;
  /** What the role may do. Ordered like PERMISSION_KEYS, so screens stay stable. */
  permissions: readonly PermissionKey[];
}

/**
 * The five built-in roles of plan §5.4: مالك، مدير عام، مدير فرع، كاشير، مطبخ.
 * Every tenant gets its own copy (`roles.is_system`), so a tenant can adjust
 * theirs without touching the others.
 */
export const BUILT_IN_ROLES = [
  { key: 'owner', permissions: PERMISSION_KEYS },
  {
    key: 'global_manager',
    permissions: [
      'catalog.read',
      'catalog.write',
      'availability.write',
      'users.read',
      'users.write',
      'roles.write',
      'branch.read',
      'branch.write',
      'orders.create',
      'orders.read',
      'orders.void',
      'orders.refund',
      'orders.discount',
      'orders.reprint',
      'kds.read',
      'kds.write',
      'shifts.open',
      'shifts.close',
      'shifts.force_close',
      'cash.move',
      'drawer.open',
      'reports.read',
      'audit.read',
    ],
  },
  {
    key: 'branch_manager',
    permissions: [
      'catalog.read',
      'catalog.write',
      'availability.write',
      'branch.read',
      'branch.write',
      'orders.create',
      'orders.read',
      'orders.void',
      'orders.refund',
      'orders.discount',
      'orders.reprint',
      'kds.read',
      'kds.write',
      'shifts.open',
      'shifts.close',
      'shifts.force_close',
      'cash.move',
      'drawer.open',
      'reports.read',
      'audit.read',
    ],
  },
  {
    key: 'cashier',
    permissions: [
      'catalog.read',
      'availability.write',
      'orders.create',
      'orders.read',
      'shifts.open',
      'shifts.close',
    ],
  },
  {
    key: 'kitchen',
    permissions: [
      'catalog.read',
      'availability.write',
      'kds.read',
      'kds.write',
    ],
  },
] as const satisfies readonly BuiltInRole[];

export type BuiltInRoles = typeof BUILT_IN_ROLES;

/** The permissions a role starts with. Unknown keys answer empty. */
export function permissionsOfBuiltInRole(
  key: string,
): readonly PermissionKey[] {
  return BUILT_IN_ROLES.find((role) => role.key === key)?.permissions ?? [];
}
