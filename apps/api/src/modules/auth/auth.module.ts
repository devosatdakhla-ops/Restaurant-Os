import { AuthenticationModule } from '@nestjs/authentication';
import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';

import { DbContext } from '../../db/db-context.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthController } from './auth.controller.js';
import { AuthOptions } from './auth.options.js';
import { AuthService } from './auth.service.js';
import { DrizzleSessionStore } from './drizzle-session.store.js';
import { LOGIN_ATTEMPTS_PER_WINDOW, LOGIN_WINDOW_MS } from './limits.js';
import { PinLookupModule } from './pin-lookup.module.js';
import { SessionAuth } from './session-auth.js';
import { SessionStorageSource } from './session-storage.source.js';

@Module({
  imports: [
    AuditModule,
    AuthenticationModule.forRootAsync({ useClass: AuthOptions }),
    PinLookupModule,
    // The storage behind the throttler is in-memory on purpose: a branch server
    // is one process, and the login limits are per IP over one minute.
    ThrottlerModule.forRoot([
      { ttl: LOGIN_WINDOW_MS, limit: LOGIN_ATTEMPTS_PER_WINDOW },
    ]),
  ],
  controllers: [AuthController],
  providers: [
    AuthOptions,
    {
      provide: DrizzleSessionStore,
      inject: [DbContext],
      useFactory: (db: DbContext) => new DrizzleSessionStore(db.db),
    },
    SessionStorageSource,
    SessionAuth,
    AuthService,
  ],
  exports: [AuthService],
})
export class AuthModule {}
