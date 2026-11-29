import {
  auditLogs,
  categories,
  type Db,
  items,
  orderLines,
  orders,
  payments,
  refunds,
  users,
} from '@ros/db';
import {
  and,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  sql,
} from 'drizzle-orm';

/** The tenant and branch every query of this module is filtered by, and the
 * source the rows read from: the branch server reads its own tables, and the
 * cloud reads the parcels the branches pushed — whatever branch the query
 * narrows to (M4-8). */
export interface ReportScope {
  tenantId: string;
  branchId: string | null;
  /** The parcels, not the tables: the cloud's composition, always. */
  cloud: boolean;
}

/** A concrete branch: what the branch-table reads demand, what the branch
 * server always holds and what a cloud drill-down names (M4-8). */
export interface BranchReportScope {
  tenantId: string;
  branchId: string;
}

/** A closed report window: two instants the queries filter between. */
export interface ReportWindow {
  start: Date;
  end: Date;
}

/**
 * A sale row the reports aggregate: light columns only, the per-rate summary
 * rides in its jsonb and the hour and day are cut in the service (M3-4).
 */
export interface SaleOrderRow {
  id: string;
  sentAt: Date | null;
  createdBy: string | null;
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
  totalMinor: number;
  quantityTotal: number;
  taxByRate: Array<{
    taxRateId: string;
    taxRateBp: number;
    netMinor: number;
    taxMinor: number;
  }> | null;
}

/** One sold line as the item and category groupings read it. */
export interface SaleLineRow {
  orderId: string;
  itemId: string | null;
  categoryId: string | null;
  lineName: { ar: string };
  quantity: number;
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
}

/**
 * The reads of the office reports (M3-4). Every query names its scope and
 * its window explicitly, and the reports run on demand only — the selling
 * path never pays for them (plan §5.1, R2).
 */
export class ReportsRepository {
  /** The sold orders of the window: everything sent, voids included. */
  async saleOrders(
    db: Db,
    scope: BranchReportScope,
    window: ReportWindow,
  ): Promise<SaleOrderRow[]> {
    return db
      .select({
        id: orders.id,
        sentAt: orders.sentAt,
        createdBy: orders.createdBy,
        grossMinor: orders.grossMinor,
        discountMinor: orders.discountMinor,
        netMinor: orders.netMinor,
        taxMinor: orders.taxMinor,
        totalMinor: orders.totalMinor,
        quantityTotal: orders.quantityTotal,
        taxByRate: orders.taxByRate,
      })
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          isNotNull(orders.sentAt),
          ne(orders.status, 'parked'),
          gte(orders.sentAt, window.start),
          lt(orders.sentAt, window.end),
        ),
      );
  }

  /** The lines of those sales, with the item's category and its name snapshot. */
  async saleLines(
    db: Db,
    scope: BranchReportScope,
    window: ReportWindow,
  ): Promise<SaleLineRow[]> {
    return db
      .select({
        orderId: orderLines.orderId,
        itemId: orderLines.itemId,
        categoryId: items.categoryId,
        lineName: orderLines.name,
        quantity: orderLines.quantity,
        grossMinor: orderLines.grossMinor,
        discountMinor: orderLines.discountMinor,
        netMinor: orderLines.netMinor,
        taxMinor: orderLines.taxMinor,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orderLines.orderId, orders.id))
      .leftJoin(items, eq(items.id, orderLines.itemId))
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          isNotNull(orders.sentAt),
          ne(orders.status, 'parked'),
          gte(orders.sentAt, window.start),
          lt(orders.sentAt, window.end),
        ),
      );
  }

  /** The names of the items the sales touched, current as the menu reads. */
  async itemNames(db: Db, scope: ReportScope, itemIds: string[]) {
    if (itemIds.length === 0) {
      return new Map<string, string>();
    }
    const rows = await db
      .select({ id: items.id, name: items.name })
      .from(items)
      .where(
        and(eq(items.tenantId, scope.tenantId), inArray(items.id, itemIds)),
      );
    return new Map(rows.map((row) => [row.id, row.name['ar'] ?? '']));
  }

  /** The names of the categories the sales grouped by, current as the menu
   * reads. A named row per category the window sold — the groupings above
   * read this map, and an id the menu no longer holds answers the fallback. */
  async categoryNames(db: Db, scope: ReportScope, categoryIds: string[]) {
    if (categoryIds.length === 0) {
      return new Map<string, string>();
    }
    const conditions = [
      eq(categories.tenantId, scope.tenantId),
      inArray(categories.id, categoryIds),
    ];
    if (scope.branchId !== null) {
      conditions.push(eq(categories.branchId, scope.branchId));
    }
    const rows = await db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(and(...conditions));
    return new Map(rows.map((row) => [row.id, row.name['ar'] ?? '']));
  }

  /** The names of the users the reports credit: sellers, approvers, actors. */
  async userNames(db: Db, scope: ReportScope, userIds: string[]) {
    if (userIds.length === 0) {
      return new Map<string, string>();
    }
    const rows = await db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(
        and(eq(users.tenantId, scope.tenantId), inArray(users.id, userIds)),
      );
    return new Map(rows.map((row) => [row.id, row.displayName]));
  }

  /** The discounts of the window: sold with a discount, by their sale time. */
  async discountedOrders(
    db: Db,
    scope: BranchReportScope,
    window: ReportWindow,
  ) {
    return db
      .select({
        id: orders.id,
        invoiceNumber: orders.invoiceNumber,
        discount: orders.discount,
        discountMinor: orders.discountMinor,
        sentAt: orders.sentAt,
        createdBy: orders.createdBy,
      })
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          isNotNull(orders.sentAt),
          ne(orders.status, 'parked'),
          gte(orders.sentAt, window.start),
          lt(orders.sentAt, window.end),
          sql`${orders.discountMinor} > 0`,
        ),
      );
  }

  /** The voids of the window, by the moment they were voided. */
  async voidedOrders(db: Db, scope: BranchReportScope, window: ReportWindow) {
    return db
      .select({
        id: orders.id,
        invoiceNumber: orders.invoiceNumber,
        voidReason: orders.voidReason,
        voidedAt: orders.voidedAt,
        refundedMinor: orders.refundedMinor,
        createdBy: orders.createdBy,
      })
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          eq(orders.status, 'voided'),
          isNotNull(orders.voidedAt),
          gte(orders.voidedAt, window.start),
          lt(orders.voidedAt, window.end),
        ),
      );
  }

  /** The refunds of the window, with the invoice they returned on. */
  async refundsOf(db: Db, scope: BranchReportScope, window: ReportWindow) {
    return db
      .select({
        id: refunds.id,
        orderId: refunds.orderId,
        invoiceNumber: orders.invoiceNumber,
        amountMinor: refunds.amountMinor,
        kind: refunds.kind,
        reason: refunds.reason,
        approverId: refunds.approverId,
        createdAt: refunds.createdAt,
      })
      .from(refunds)
      .innerJoin(orders, eq(orders.id, refunds.orderId))
      .where(
        and(
          eq(refunds.tenantId, scope.tenantId),
          eq(refunds.branchId, scope.branchId),
          gte(refunds.createdAt, window.start),
          lt(refunds.createdAt, window.end),
        ),
      );
  }

  /** The payments of the window, grouped by their tender kind. */
  async paymentsByKind(db: Db, scope: BranchReportScope, window: ReportWindow) {
    return db
      .select({
        kind: payments.kind,
        paidMinor: sql<number>`coalesce(sum(${payments.amountMinor}), 0)::int`,
        paymentCount: sql<number>`count(*)::int`,
      })
      .from(payments)
      .where(
        and(
          eq(payments.tenantId, scope.tenantId),
          eq(payments.branchId, scope.branchId),
          gte(payments.createdAt, window.start),
          lt(payments.createdAt, window.end),
        ),
      )
      .groupBy(payments.kind);
  }

  /** The refunds that named their kind, grouped the same way. */
  async namedRefundsByKind(
    db: Db,
    scope: BranchReportScope,
    window: ReportWindow,
  ) {
    return db
      .select({
        kind: refunds.kind,
        refundedMinor: sql<number>`coalesce(sum(${refunds.amountMinor}), 0)::int`,
      })
      .from(refunds)
      .where(
        and(
          eq(refunds.tenantId, scope.tenantId),
          eq(refunds.branchId, scope.branchId),
          gte(refunds.createdAt, window.start),
          lt(refunds.createdAt, window.end),
          isNotNull(refunds.kind),
        ),
      )
      .groupBy(refunds.kind);
  }

  /** The refunds that named no payment, whole: the tenders report shows
   * them undistributed, and the totals count them (M3-4). */
  async unnamedRefundsTotal(
    db: Db,
    scope: BranchReportScope,
    window: ReportWindow,
  ): Promise<number> {
    const [row] = await db
      .select({
        total: sql<number>`coalesce(sum(${refunds.amountMinor}), 0)::int`,
      })
      .from(refunds)
      .where(
        and(
          eq(refunds.tenantId, scope.tenantId),
          eq(refunds.branchId, scope.branchId),
          gte(refunds.createdAt, window.start),
          lt(refunds.createdAt, window.end),
          isNull(refunds.kind),
        ),
      );
    return row?.total ?? 0;
  }

  /** The audit lines of the window, filtered and bounded, newest first. The
   * cloud holds none — a branch's audit lines stay on the branch — so an
   * all-branches scope answers an empty list, not a broken join. */
  async auditLogs(
    db: Db,
    scope: ReportScope,
    window: { start: Date | null; end: Date | null },
    filters: { userId?: string; action?: string },
    limit: number,
  ) {
    if (scope.branchId === null) {
      return [];
    }
    const conditions = [
      eq(auditLogs.tenantId, scope.tenantId),
      eq(auditLogs.branchId, scope.branchId),
    ];
    if (window.start !== null) {
      conditions.push(gte(auditLogs.createdAt, window.start));
    }
    if (window.end !== null) {
      conditions.push(lte(auditLogs.createdAt, window.end));
    }
    if (filters.userId !== undefined) {
      conditions.push(eq(auditLogs.actorUserId, filters.userId));
    }
    if (filters.action !== undefined) {
      conditions.push(eq(auditLogs.action, filters.action));
    }
    return db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        actorUserId: auditLogs.actorUserId,
        approverUserId: auditLogs.approverUserId,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        reason: auditLogs.reason,
        diff: auditLogs.diff,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(and(...conditions))
      .orderBy(sql`${auditLogs.createdAt} desc`)
      .limit(limit);
  }

  // ------------------------------------------------------------------
  // The cloud's own reads (M4-8): the branches' pushed states aggregate
}
