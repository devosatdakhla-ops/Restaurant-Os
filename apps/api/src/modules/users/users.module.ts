import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { PinLookupModule } from '../auth/pin-lookup.module.js';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';

/**
 * The people of the branch (M1-9): the users and the read-only roles. The
 * audit module rides along so every write commits its audit line in the
 * write's own transaction, and the PIN lookup key rides along so a PIN
 * becomes its digest with the branch's own key.
 */
@Module({
  imports: [AuditModule, PinLookupModule],
  controllers: [UsersController],
  providers: [UsersService, UsersRepository],
})
export class UsersModule {}
