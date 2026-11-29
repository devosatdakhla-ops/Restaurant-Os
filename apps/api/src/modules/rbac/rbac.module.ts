import { AuthorizationModule } from '@nestjs/authorization';
import { Module } from '@nestjs/common';

import { PermissionPolicy } from './permission.policy.js';

/**
 * The permission layer over the sessions: the policy the routes ask their
 * keys from, and the authorization package's global guard that denies by
 * default. Registered after AuthModule in AppModule, so the guard order is
 * authentication first, permissions second — the package checks that at
 * startup and refuses to start the other way around.
 *
 * `AuthorizationService` rides along globally (the module is global), which
 * the approval helper of M0-9 uses inside service transactions.
 */
@Module({
  imports: [AuthorizationModule.forRoot()],
  providers: [PermissionPolicy],
})
export class RbacModule {}
