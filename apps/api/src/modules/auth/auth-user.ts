/**
 * The signed-in user as every route and provider sees it, read from the
 * database with the session (the store's JOIN), never from a stale copy.
 */

export interface AuthUser {
  id: string;
  tenantId: string;
  /** Null when the user works in every branch of the tenant. */
  branchId: string | null;
  /**
   * The till this session works on, carried from the sign-in's device
   * binding (M3-2): the shift a sale stamps, and the shift the screen reads.
   * Null for an office sign-in that did not name a device.
   */
  deviceId: string | null;
  displayName: string;
  email: string | null;
  isActive: boolean;
  /** Stable role keys, such as `cashier`. */
  roleKeys: string[];
  /**
   * The permission keys of those roles, aggregated in the same query that
   * reads the session: a role whose permissions changed applies at once,
   * without waiting for a new sign-in. Checked by the permission policy
   * (M0-8) and by the approval helper (M0-9).
   */
  permissionKeys: string[];
}

// The one augmentation of the authentication package for this app: it types
// `@CurrentUser()`, `AuthenticationContext.user` and the store's `extra`.
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
    sessionExtra: AuthUser;
  }
}
