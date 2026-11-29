import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Body, Controller, Get, Inject, Module, Post } from '@nestjs/common';

import { DbContext } from '../../src/db/db-context.js';
import { type ApprovalInput } from '../../src/modules/audit/approval.service.js';
import { ApprovalService } from '../../src/modules/audit/approval.service.js';
import { AuditModule } from '../../src/modules/audit/audit.module.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { type AuthUser } from '../../src/modules/auth/auth-user.js';
import { PermissionPolicy } from '../../src/modules/rbac/permission.policy.js';

/**
 * Routes that exercise the permission guard and the approval pattern on real
 * paths, next to the real AppModule. Not app surface: the matrix test and the
 * audit test lean on these shapes — one key per route, an `@Can.Anyone()`
 * route, a route with no check at all (the deny-by-default proof), a public
 * one, and two that run the full approval pattern of a protected action
 * (plan §5.3): verify the PIN and write the audit line inside the action's
 * own transaction.
 */

/** What the whoami route answers: the user exactly as the session read it. */
interface WhoAmI {
  roleKeys: string[];
  permissionKeys: string[];
}

interface ProbeApprovalBody {
  pin?: unknown;
}

@Controller('probe')
export class ProbeController {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
  ) {}

  @Can.Anyone()
  @Get('whoami')
  whoami(@CurrentUser() user: AuthUser): WhoAmI {
    return { roleKeys: user.roleKeys, permissionKeys: user.permissionKeys };
  }

  // A permission the managers hold and the cashier does not.
  @Can(PermissionPolicy, 'orders.void')
  @Get('orders-void')
  ordersVoid(): { ok: true } {
    return { ok: true };
  }

  // A permission only the owner holds.
  @Can(PermissionPolicy, 'waiter.serve')
  @Get('sync-manage')
  syncManage(): { ok: true } {
    return { ok: true };
  }

  // No @Can and no @Can.Anyone: the global guard must deny it, signed in or not.
  @Get('no-check')
  noCheck(): { ok: true } {
    return { ok: true };
  }

  // Public routes reach neither guard: no session, no permission, yet 200.
  @Public()
  @Get('open')
  open(): { ok: true } {
    return { ok: true };
  }

  // The protected-action pattern that M1+ routes follow: the approval and the
  // audit line join the transaction, and the route answers when it commits.
  @Can(PermissionPolicy, 'orders.void')
  @Post('approved-action')
  async approvedAction(
    @CurrentUser() user: AuthUser,
    @Body() body: ProbeApprovalBody,
  ): Promise<{ ok: true }> {
    await this.db.db.transaction(async (tx) => {
      const approval: ApprovalInput = {
        pin: body.pin,
        permission: 'orders.void',
        tenantId: user.tenantId,
      };
      const { approverUserId } = await this.approvals.approve(approval, tx);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.id,
          approverUserId,
          action: 'probe.approved_action',
          entityType: 'probe',
          reason: 'the matrix test needs a protected action',
        },
        tx,
      );
    });
    return { ok: true };
  }

  // The same pattern, but the action throws after the audit line is written:
  // the line must not survive its failed action.
  @Can(PermissionPolicy, 'orders.void')
  @Post('approved-failing')
  async approvedFailing(
    @CurrentUser() user: AuthUser,
    @Body() body: ProbeApprovalBody,
  ): Promise<never> {
    await this.db.db.transaction(async (tx) => {
      const approval: ApprovalInput = {
        pin: body.pin,
        permission: 'orders.void',
        tenantId: user.tenantId,
      };
      const { approverUserId } = await this.approvals.approve(approval, tx);
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.id,
          approverUserId,
          action: 'probe.approved_failing',
          entityType: 'probe',
        },
        tx,
      );
      throw new Error('the action failed after the line was written');
    });
    throw new Error('unreachable');
  }
}

@Module({ controllers: [ProbeController], imports: [AuditModule] })
export class ProbeRoutesModule {}
