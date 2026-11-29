import { Policy } from '@nestjs/authorization';

import { type AuthUser } from '../auth/auth-user.js';

/**
 * Whether the signed-in user holds a permission key. A guest holds nothing,
 * and the guard turns that into 401 before the route runs.
 */
function holds(user: AuthUser | null, key: string): boolean {
  return user !== null && user.permissionKeys.includes(key);
}

/**
 * The permission checks of the whole app, one ability per key of
 * `@ros/shared/permissions` (plan §5.4). Routes ask for one with
 * `@Can(PermissionPolicy, 'orders.void')`; the authorization package
 * validates the name at startup, and the global guard denies a route that
 * declares no check, so a route cannot silently open.
 *
 * The keys come from the user the session store read with its JOIN
 * (`AuthUser.permissionKeys`), so a role whose permissions changed applies
 * on the very next request. The keys live on the routes; nothing here
 * decides what a role holds — that is the `role_permissions` table.
 */
@Policy()
export class PermissionPolicy {
  'catalog.read'(user: AuthUser | null): boolean {
    return holds(user, 'catalog.read');
  }

  'catalog.write'(user: AuthUser | null): boolean {
    return holds(user, 'catalog.write');
  }

  'availability.write'(user: AuthUser | null): boolean {
    return holds(user, 'availability.write');
  }

  'users.read'(user: AuthUser | null): boolean {
    return holds(user, 'users.read');
  }

  'users.write'(user: AuthUser | null): boolean {
    return holds(user, 'users.write');
  }

  'roles.write'(user: AuthUser | null): boolean {
    return holds(user, 'roles.write');
  }

  'branch.read'(user: AuthUser | null): boolean {
    return holds(user, 'branch.read');
  }

  'branch.write'(user: AuthUser | null): boolean {
    return holds(user, 'branch.write');
  }

  'orders.create'(user: AuthUser | null): boolean {
    return holds(user, 'orders.create');
  }

  'orders.read'(user: AuthUser | null): boolean {
    return holds(user, 'orders.read');
  }

  'orders.void'(user: AuthUser | null): boolean {
    return holds(user, 'orders.void');
  }

  'orders.refund'(user: AuthUser | null): boolean {
    return holds(user, 'orders.refund');
  }

  'orders.discount'(user: AuthUser | null): boolean {
    return holds(user, 'orders.discount');
  }

  'orders.reprint'(user: AuthUser | null): boolean {
    return holds(user, 'orders.reprint');
  }

  'kds.read'(user: AuthUser | null): boolean {
    return holds(user, 'kds.read');
  }

  'kds.write'(user: AuthUser | null): boolean {
    return holds(user, 'kds.write');
  }

  'shifts.open'(user: AuthUser | null): boolean {
    return holds(user, 'shifts.open');
  }

  'shifts.close'(user: AuthUser | null): boolean {
    return holds(user, 'shifts.close');
  }

  'shifts.force_close'(user: AuthUser | null): boolean {
    return holds(user, 'shifts.force_close');
  }

  'cash.move'(user: AuthUser | null): boolean {
    return holds(user, 'cash.move');
  }

  'drawer.open'(user: AuthUser | null): boolean {
    return holds(user, 'drawer.open');
  }

  'reports.read'(user: AuthUser | null): boolean {
    return holds(user, 'reports.read');
  }

  'audit.read'(user: AuthUser | null): boolean {
    return holds(user, 'audit.read');
  }

  'floor.read'(user: AuthUser | null): boolean {
    return holds(user, 'floor.read');
  }
  'floor.write'(user: AuthUser | null): boolean {
    return holds(user, 'floor.write');
  }
  'waiter.serve'(user: AuthUser | null): boolean {
    return holds(user, 'waiter.serve');
  }
  'customer.view'(user: AuthUser | null): boolean {
    return holds(user, 'customer.view');
  }
  'inventory.read'(user: AuthUser | null): boolean {
    return holds(user, 'inventory.read');
  }
  'inventory.write'(user: AuthUser | null): boolean {
    return holds(user, 'inventory.write');
  }
  'inventory.approve'(user: AuthUser | null): boolean {
    return holds(user, 'inventory.approve');
  }
  'purchases.read'(user: AuthUser | null): boolean {
    return holds(user, 'purchases.read');
  }
  'purchases.write'(user: AuthUser | null): boolean {
    return holds(user, 'purchases.write');
  }
  'purchases.approve'(user: AuthUser | null): boolean {
    return holds(user, 'purchases.approve');
  }
  'accounting.read'(user: AuthUser | null): boolean {
    return holds(user, 'accounting.read');
  }
  'accounting.write'(user: AuthUser | null): boolean {
    return holds(user, 'accounting.write');
  }
  'accounting.approve'(user: AuthUser | null): boolean {
    return holds(user, 'accounting.approve');
  }
  'accounting.close'(user: AuthUser | null): boolean {
    return holds(user, 'accounting.close');
  }
  'employees.read'(user: AuthUser | null): boolean {
    return holds(user, 'employees.read');
  }
  'employees.write'(user: AuthUser | null): boolean {
    return holds(user, 'employees.write');
  }
  'attendance.read'(user: AuthUser | null): boolean {
    return holds(user, 'attendance.read');
  }
  'attendance.write'(user: AuthUser | null): boolean {
    return holds(user, 'attendance.write');
  }
  'customers.read'(user: AuthUser | null): boolean {
    return holds(user, 'customers.read');
  }
  'customers.write'(user: AuthUser | null): boolean {
    return holds(user, 'customers.write');
  }
  'delivery.read'(user: AuthUser | null): boolean {
    return holds(user, 'delivery.read');
  }
  'delivery.write'(user: AuthUser | null): boolean {
    return holds(user, 'delivery.write');
  }
  'delivery.dispatch'(user: AuthUser | null): boolean {
    return holds(user, 'delivery.dispatch');
  }
}
