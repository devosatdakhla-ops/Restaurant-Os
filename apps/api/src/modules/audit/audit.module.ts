import { Module } from '@nestjs/common';

import { PinLookupModule } from '../auth/pin-lookup.module.js';
import { ApprovalService } from './approval.service.js';
import { AuditService } from './audit.service.js';

/**
 * The audit trail and the approval of protected actions. Both join the
 * caller's transaction, so a line is written only when the action happened,
 * and an approval is verified inside the action it protects (plan §5.3).
 */
@Module({
  imports: [PinLookupModule],
  providers: [AuditService, ApprovalService],
  exports: [AuditService, ApprovalService],
})
export class AuditModule {}
