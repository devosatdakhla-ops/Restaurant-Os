import { Inject, Injectable } from '@nestjs/common';
import {
  accountingAccounts,
  accountingJournalLines,
  accountingJournals,
  accountingPeriods,
  nodeSettings,
} from '@ros/db';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { and, eq, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

import { DbContext } from '../../db/db-context.js';
import { type AuthUser } from '../auth/auth-user.js';

@Injectable()
export class AccountingService {
  constructor(@Inject(DbContext) private readonly db: DbContext) {}

  private async scope(user: AuthUser) {
    if (user.branchId !== null)
      return { tenantId: user.tenantId, branchId: user.branchId };
    const [node] = await this.db.db
      .select({
        tenantId: nodeSettings.tenantId,
        branchId: nodeSettings.branchId,
      })
      .from(nodeSettings)
      .limit(1);
    if (node?.tenantId == null || node.branchId == null)
      throw new AppError(
        ERROR_CODES.routeNotFound,
        'Accounting branch is not configured',
      );
    return { tenantId: node.tenantId, branchId: node.branchId };
  }

  async ensureAccounts(user: AuthUser) {
    const scope = await this.scope(user);
    const required = [
      ['1000', 'النقدية', 'asset'],
      ['1100', 'المدفوعات البنكية', 'asset'],
      ['2000', 'الضرائب المستحقة', 'liability'],
      ['3000', 'رأس المال', 'equity'],
      ['4000', 'المبيعات', 'revenue'],
      ['5000', 'تكلفة المبيعات', 'expense'],
      ['5100', 'المشتريات', 'expense'],
      ['5200', 'الهدر', 'expense'],
    ] as const;
    for (const [code, name, type] of required) {
      await this.db.db
        .insert(accountingAccounts)
        .values({
          id: uuidv7(),
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          code,
          name,
          type,
          isSystem: 1,
        })
        .onConflictDoNothing();
    }
  }

  async listAccounts(user: AuthUser) {
    const scope = await this.scope(user);
    await this.ensureAccounts(user);
    return this.db.db
      .select()
      .from(accountingAccounts)
      .where(eq(accountingAccounts.branchId, scope.branchId));
  }

  async createAccount(
    user: AuthUser,
    input: {
      code: string;
      name: string;
      type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
      parentId?: string;
    },
  ) {
    const scope = await this.scope(user);
    const id = uuidv7();
    await this.db.db.insert(accountingAccounts).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      code: input.code,
      name: input.name,
      type: input.type,
      parentId: input.parentId ?? null,
    });
    return { id, code: input.code, name: input.name, type: input.type };
  }

  async createPeriod(
    user: AuthUser,
    input: { startDate: string; endDate: string },
  ) {
    const scope = await this.scope(user);
    if (input.endDate < input.startDate)
      throw new AppError(
        ERROR_CODES.requestInvalid,
        'Period end precedes start',
      );
    const id = uuidv7();
    await this.db.db.insert(accountingPeriods).values({
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      startDate: input.startDate,
      endDate: input.endDate,
    });
    return {
      id,
      startDate: input.startDate,
      endDate: input.endDate,
      status: 'open' as const,
    };
  }

  async postJournal(
    user: AuthUser,
    input: {
      sourceType: string;
      sourceId: string;
      description: string;
      lines: Array<{
        accountId: string;
        debitMinor: number;
        creditMinor: number;
        memo?: string;
      }>;
    },
  ) {
    const scope = await this.scope(user);
    const debit = input.lines.reduce((sum, line) => sum + line.debitMinor, 0);
    const credit = input.lines.reduce((sum, line) => sum + line.creditMinor, 0);
    if (debit !== credit)
      throw new AppError(
        ERROR_CODES.requestInvalid,
        'Journal entry is not balanced',
      );
    const id = uuidv7();
    await this.db.db.transaction(async (tx) => {
      await tx.insert(accountingJournals).values({
        id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        description: input.description,
      });
      await tx.insert(accountingJournalLines).values(
        input.lines.map((line) => ({
          id: uuidv7(),
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          journalId: id,
          accountId: line.accountId,
          debitMinor: line.debitMinor,
          creditMinor: line.creditMinor,
          memo: line.memo ?? null,
        })),
      );
    });
    return { id, balanced: true, debitMinor: debit, creditMinor: credit };
  }

  async trialBalance(user: AuthUser) {
    const scope = await this.scope(user);
    const rows = await this.db.db
      .select({
        accountId: accountingJournalLines.accountId,
        code: accountingAccounts.code,
        name: accountingAccounts.name,
        type: accountingAccounts.type,
        debitMinor: sql<number>`coalesce(sum(${accountingJournalLines.debitMinor}),0)`,
        creditMinor: sql<number>`coalesce(sum(${accountingJournalLines.creditMinor}),0)`,
      })
      .from(accountingAccounts)
      .leftJoin(
        accountingJournalLines,
        eq(accountingJournalLines.accountId, accountingAccounts.id),
      )
      .where(eq(accountingAccounts.branchId, scope.branchId))
      .groupBy(
        accountingJournalLines.accountId,
        accountingAccounts.code,
        accountingAccounts.name,
        accountingAccounts.type,
      );
    return rows.map((row) => ({
      accountId: row.accountId,
      code: row.code,
      name: row.name,
      type: row.type,
      debitMinor: Number(row.debitMinor),
      creditMinor: Number(row.creditMinor),
      balanceMinor: Number(row.debitMinor) - Number(row.creditMinor),
    }));
  }

  async ledger(user: AuthUser) {
    const scope = await this.scope(user);
    const rows = await this.db.db
      .select({
        journalId: accountingJournals.id,
        sourceType: accountingJournals.sourceType,
        sourceId: accountingJournals.sourceId,
        description: accountingJournals.description,
        postedAt: accountingJournals.postedAt,
        accountId: accountingJournalLines.accountId,
        debitMinor: accountingJournalLines.debitMinor,
        creditMinor: accountingJournalLines.creditMinor,
        memo: accountingJournalLines.memo,
      })
      .from(accountingJournals)
      .innerJoin(
        accountingJournalLines,
        eq(accountingJournalLines.journalId, accountingJournals.id),
      )
      .where(eq(accountingJournals.branchId, scope.branchId))
      .orderBy(accountingJournals.postedAt);
    return rows.map((row) => ({
      ...row,
      postedAt: row.postedAt.toISOString(),
    }));
  }

  async profitAndLoss(user: AuthUser) {
    const trial = await this.trialBalance(user);
    const revenueMinor = trial
      .filter((row) => row.type === 'revenue')
      .reduce((sum, row) => sum + row.creditMinor - row.debitMinor, 0);
    const expenseMinor = trial
      .filter((row) => row.type === 'expense')
      .reduce((sum, row) => sum + row.debitMinor - row.creditMinor, 0);
    return {
      revenueMinor,
      expenseMinor,
      netProfitMinor: revenueMinor - expenseMinor,
    };
  }

  async balanceSheet(user: AuthUser) {
    const trial = await this.trialBalance(user);
    const assetsMinor = trial
      .filter((row) => row.type === 'asset')
      .reduce((sum, row) => sum + row.debitMinor - row.creditMinor, 0);
    const liabilitiesMinor = trial
      .filter((row) => row.type === 'liability')
      .reduce((sum, row) => sum + row.creditMinor - row.debitMinor, 0);
    const equityMinor = trial
      .filter((row) => row.type === 'equity')
      .reduce((sum, row) => sum + row.creditMinor - row.debitMinor, 0);
    return { assetsMinor, liabilitiesMinor, equityMinor };
  }

  async closePeriod(user: AuthUser, periodId: string) {
    const scope = await this.scope(user);
    const [period] = await this.db.db
      .select()
      .from(accountingPeriods)
      .where(
        and(
          eq(accountingPeriods.id, periodId),
          eq(accountingPeriods.branchId, scope.branchId),
        ),
      )
      .limit(1);
    if (period === undefined)
      throw new AppError(
        ERROR_CODES.routeNotFound,
        'Accounting period not found',
      );
    if (period.status === 'closed')
      return { id: period.id, status: 'closed' as const };
    await this.db.db
      .update(accountingPeriods)
      .set({
        status: 'closed',
        closedAt: new Date(),
        closedBy: user.id,
      })
      .where(eq(accountingPeriods.id, periodId));
    return { id: periodId, status: 'closed' as const };
  }
}
