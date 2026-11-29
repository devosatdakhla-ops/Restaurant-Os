import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import {
  createAccountingAccountSchema,
  createAccountingPeriodSchema,
  postJournalSchema,
} from '@ros/shared/schemas/accounting';

import { parseBody } from '../../common/http/parse-body.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PermissionPolicy } from '../rbac/permission.policy.js';
import { AccountingService } from './accounting.service.js';

@Controller()
export class AccountingController {
  constructor(
    @Inject(AccountingService) private readonly accounting: AccountingService,
  ) {}

  @Can(PermissionPolicy, 'accounting.read')
  @Get('accounting/accounts')
  accounts(@CurrentUser() user: AuthUser) {
    return this.accounting.listAccounts(user);
  }

  @Can(PermissionPolicy, 'accounting.write')
  @Post('accounting/accounts')
  createAccount(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.accounting.createAccount(
      user,
      parseBody(createAccountingAccountSchema, body),
    );
  }

  @Can(PermissionPolicy, 'accounting.write')
  @Post('accounting/periods')
  createPeriod(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.accounting.createPeriod(
      user,
      parseBody(createAccountingPeriodSchema, body),
    );
  }

  @Can(PermissionPolicy, 'accounting.write')
  @Post('accounting/journals')
  postJournal(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.accounting.postJournal(
      user,
      parseBody(postJournalSchema, body),
    );
  }

  @Can(PermissionPolicy, 'accounting.read')
  @Get('accounting/trial-balance')
  trialBalance(@CurrentUser() user: AuthUser) {
    return this.accounting.trialBalance(user);
  }

  @Can(PermissionPolicy, 'accounting.read')
  @Get('accounting/ledger')
  ledger(@CurrentUser() user: AuthUser) {
    return this.accounting.ledger(user);
  }

  @Can(PermissionPolicy, 'accounting.read')
  @Get('accounting/profit-and-loss')
  profitAndLoss(@CurrentUser() user: AuthUser) {
    return this.accounting.profitAndLoss(user);
  }

  @Can(PermissionPolicy, 'accounting.read')
  @Get('accounting/balance-sheet')
  balanceSheet(@CurrentUser() user: AuthUser) {
    return this.accounting.balanceSheet(user);
  }

  @Can(PermissionPolicy, 'accounting.close')
  @Post('accounting/periods/:id/close')
  closePeriod(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.accounting.closePeriod(user, id);
  }
}
