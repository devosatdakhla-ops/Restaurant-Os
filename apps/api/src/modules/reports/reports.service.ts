import { Inject, Injectable } from '@nestjs/common';
import { nodeSettings } from '@ros/db';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  type AdjustmentsReportDto,
  type AuditLogRowDto,
  type AuditLogsQuery,
  type ReportRange,
  type SalesReportDto,
  type TendersReportDto,
  type VatReportDto,
} from '@ros/shared/schemas/reports';

import { DbContext } from '../../db/db-context.js';
import { type AuthUser } from '../auth/auth-user.js';
import {
  type BranchReportScope,
  type ReportScope,
  ReportsRepository,
  type ReportWindow,
  type SaleLineRow,
  type SaleOrderRow,
} from './reports.repository.js';

/**
 * الإزاحةُ الثابتة لساعة الفرع: المغرب على UTC+01:00 طوال السنة عدا أيام
 * رمضان (قرار §9.30) — واليومُ يُقطع بهذا الثابت حتى يجيء قرار المنطقة
 * الزمنية في الإعدادات (M4).
 */
const BRANCH_OFFSET = '+01:00';

/**
 * تقارير المكتب (M3-4): خمسةُ زوايا للمبيعات، وملخصُ الضريبة، والتعديلات
 * الثلاثة مفصّلين، ومجاميعُ طرق الدفع — كلها قراءةٌ عند الطلب على نطاق
 * المستدعي، وأرقامُ الورديةِ الواحدةِ تطابق تقريرَ Z المخزن (الاختبارُ
 * يثبت)، وCSV يُبنى من الجدولِ الرئيسِ لكل تقرير.
 */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(ReportsRepository) private readonly repo: ReportsRepository,
  ) {}

  // ------------------------------------------------------------------
  // المبيعات والضريبة
  // ------------------------------------------------------------------

  /** تقرير المبيعات: الزوايا الخمس، ومجموعٌ واحد يجمعها جميعاً. */
  async sales(user: AuthUser, range: ReportRange): Promise<SalesReportDto> {
    const scope = await this.resolveScope(user);
    const window = this.windowOf(range);
    const db = this.db.db;
    const [orderRows, lineRows] = await Promise.all([
      this.ordersOf(db, scope, window),
      this.linesOf(db, scope, window),
    ]);

    const itemNames = await this.repo.itemNames(db, scope, [
      ...new Set(
        lineRows
          .map((row) => row.itemId)
          .filter((id): id is string => id !== null),
      ),
    ]);
    // الفئةُ باسمها لا برقمها: خريطةُ الأصناف لا تحمل أسماء الفئات،
    // واللجوءُ إليها كان يجعل كل فئةٍ «أخرى» — خطأُ تسميةٍ أصلحه M4-8.
    const categoryNames = await this.repo.categoryNames(db, scope, [
      ...new Set(
        lineRows
          .map((row) => row.categoryId)
          .filter((id): id is string => id !== null),
      ),
    ]);

    const byItem = this.groupByItem(lineRows, itemNames);
    const byCategory = this.groupByCategory(lineRows, categoryNames);
    const byHour = this.groupByHour(orderRows);
    const byDay = this.groupByDay(orderRows);
    // The sellers' corner is the branch's own story: the cloud holds the
    // branch's numbers, never its people (M4-4), so the aggregate view
    // leaves the corner empty instead of naming everyone unknown.
    const byUser = scope.cloud
      ? []
      : await this.groupByUser(db, scope, orderRows);
    const taxByRate = this.mergeRates(orderRows);

    return {
      from: range.from,
      to: range.to,
      totals: {
        grossMinor: sum(orderRows.map((row) => row.grossMinor)),
        discountMinor: sum(orderRows.map((row) => row.discountMinor)),
        netMinor: sum(orderRows.map((row) => row.netMinor)),
        taxMinor: sum(orderRows.map((row) => row.taxMinor)),
        totalMinor: sum(orderRows.map((row) => row.totalMinor)),
        orderCount: orderRows.length,
        quantityTotal: sum(orderRows.map((row) => row.quantityTotal)),
      },
      taxByRate,
      byItem,
      byCategory,
      byHour,
      byUser,
      byDay,
    };
  }

  /** تقرير الضريبة: المعدلاتُ كما قرأها الطلبات، ومجموعُها. */
  async vat(user: AuthUser, range: ReportRange): Promise<VatReportDto> {
    const scope = await this.resolveScope(user);
    const orderRows = await this.ordersOf(
      this.db.db,
      scope,
      this.windowOf(range),
    );
    const taxByRate = this.mergeRates(orderRows);
    return {
      from: range.from,
      to: range.to,
      taxByRate,
      totals: {
        netMinor: sum(taxByRate.map((row) => row.netMinor)),
        taxMinor: sum(taxByRate.map((row) => row.taxMinor)),
      },
    };
  }

  // ------------------------------------------------------------------
  // التعديلات وطرق الدفع
  // ------------------------------------------------------------------

  /** تقرير التعديلات: الخصوماتُ والإلغاءاتُ والاسترجاعاتُ مفصّلين. */
  async adjustments(
    user: AuthUser,
    range: ReportRange,
  ): Promise<AdjustmentsReportDto> {
    const scope = await this.resolveScope(user);
    const db = this.db.db;
    const window = this.windowOf(range);

    const [discountRows, voidRows, refundRows] = await Promise.all([
      this.discountsOf(db, scope, window),
      this.voidsOf(db, scope, window),
      this.refundsOf(db, scope, window),
    ]);
    const userNames = await this.repo.userNames(
      db,
      scope,
      [
        ...discountRows.map((row) => row.createdBy),
        ...voidRows.map((row) => row.createdBy),
        ...refundRows.map((row) => row.approverId),
      ].filter((id): id is string => id !== null),
    );

    return {
      from: range.from,
      to: range.to,
      discounts: {
        rows: discountRows.map((row) => ({
          orderId: row.id,
          invoiceNumber: row.invoiceNumber,
          discount: row.discount,
          discountMinor: row.discountMinor,
          createdAt: (row.sentAt ?? new Date()).toISOString(),
          createdByName:
            row.createdBy === null
              ? null
              : (userNames.get(row.createdBy) ?? null),
        })),
        totalMinor: sum(discountRows.map((row) => row.discountMinor)),
      },
      voids: {
        rows: voidRows.map((row) => ({
          orderId: row.id,
          invoiceNumber: row.invoiceNumber,
          voidReason: row.voidReason ?? '',
          voidedAt: row.voidedAt?.toISOString() ?? null,
          refundedMinor: row.refundedMinor,
          createdByName:
            row.createdBy === null
              ? null
              : (userNames.get(row.createdBy) ?? null),
        })),
        refundedMinor: sum(voidRows.map((row) => row.refundedMinor)),
      },
      refunds: {
        rows: refundRows.map((row) => ({
          refundId: row.id,
          orderId: row.orderId,
          invoiceNumber: row.invoiceNumber,
          amountMinor: row.amountMinor,
          kind: row.kind,
          reason: row.reason,
          approverName:
            row.approverId === null
              ? null
              : (userNames.get(row.approverId) ?? null),
          createdAt: row.createdAt.toISOString(),
        })),
        totalMinor: sum(refundRows.map((row) => row.amountMinor)),
      },
    };
  }

  /** تقرير طرق الدفع: المأخوذُ لكل طريقة، والمسترجعُ عليها، والصافي. */
  async tenders(user: AuthUser, range: ReportRange): Promise<TendersReportDto> {
    const scope = await this.resolveScope(user);
    const window = this.windowOf(range);
    const db = this.db.db;
    const [paidRows, refundedRows, unnamedRefunded] = await Promise.all([
      this.paymentsOf(db, scope, window),
      this.namedRefundsOf(db, scope, window),
      this.unnamedRefundsOf(db, scope, window),
    ]);
    const namedRefunded = sum(refundedRows.map((row) => row.refundedMinor));

    const byKind = (['cash', 'card', 'other'] as const).map((kind) => {
      const paid = paidRows.find((row) => row.kind === kind);
      const refunded =
        refundedRows.find((row) => row.kind === kind)?.refundedMinor ?? 0;
      return {
        kind,
        paidMinor: paid?.paidMinor ?? 0,
        refundedMinor: refunded,
        collectedMinor: (paid?.paidMinor ?? 0) - refunded,
        paymentCount: paid?.paymentCount ?? 0,
      };
    });

    return {
      from: range.from,
      to: range.to,
      byKind,
      // استرجاعٌ لم يسمِّ طريقةً يظهر هنا كاملاً لا موزعاً، والمجاميعُ
      // تعدّه — وإلا كذب الصافي (M3-4، ووضع المبلغ بلا دفعةٍ مسمّاة).
      unnamedRefundedMinor: unnamedRefunded,
      totals: {
        paidMinor: sum(byKind.map((row) => row.paidMinor)),
        refundedMinor: namedRefunded + unnamedRefunded,
        collectedMinor:
          sum(byKind.map((row) => row.paidMinor)) -
          namedRefunded -
          unnamedRefunded,
      },
    };
  }

  // ------------------------------------------------------------------
  // لوحة السحابة (M4-8)
  // ------------------------------------------------------------------

  /** لوحة الفروع: سطرُ كل فرع بأرقام نافذته، وحالُ وصله، وآخرُ مزامنة. */
  // ------------------------------------------------------------------
  // سجل الحركات (M3-8 يقرأ من هنا)
  // ------------------------------------------------------------------

  /** سطرُ سجل الحركات مُصفّىً بالأيامِ والمستخدمِ والإجراء، بلا تعديلٍ عليه. */
  async auditLogs(
    user: AuthUser,
    query: AuditLogsQuery,
  ): Promise<AuditLogRowDto[]> {
    const scope = await this.resolveScope(user);
    const window = {
      start:
        query.from === undefined
          ? null
          : new Date(`${query.from}T00:00:00${BRANCH_OFFSET}`),
      end:
        query.to === undefined
          ? null
          : new Date(`${query.to}T23:59:59.999${BRANCH_OFFSET}`),
    };
    const rows = await this.repo.auditLogs(
      this.db.db,
      scope,
      window,
      query,
      query.limit,
    );
    const userNames = await this.repo.userNames(
      this.db.db,
      scope,
      [
        ...rows.map((row) => row.actorUserId),
        ...rows.map((row) => row.approverUserId),
      ].filter((id): id is string => id !== null),
    );
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      actorName:
        row.actorUserId === null
          ? null
          : (userNames.get(row.actorUserId) ?? null),
      approverName:
        row.approverUserId === null
          ? null
          : (userNames.get(row.approverUserId) ?? null),
      entityType: row.entityType,
      entityId: row.entityId,
      reason: row.reason,
      diff: row.diff,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  // ------------------------------------------------------------------
  // المساعدات
  // ------------------------------------------------------------------

  /**
   * The readers the scope picks: a named branch reads its own tables, and
   * the cloud's all-branches scope reads the parcels the branches pushed
   * (M4-8). Both answer the same row shapes, so the groupings below run
   * unchanged — one aggregation story, two data sources.
   */
  private ordersOf(
    db: import('@ros/db').Db,
    scope: ReportScope,
    window: ReportWindow,
  ) {
    return this.repo.saleOrders(db, scope as BranchReportScope, window);
  }

  private linesOf(
    db: import('@ros/db').Db,
    scope: ReportScope,
    window: ReportWindow,
  ) {
    return this.repo.saleLines(db, scope as BranchReportScope, window);
  }

  private discountsOf(
    db: import('@ros/db').Db,
    scope: ReportScope,
    window: ReportWindow,
  ) {
    return this.repo.discountedOrders(db, scope as BranchReportScope, window);
  }

  private voidsOf(
    db: import('@ros/db').Db,
    scope: ReportScope,
    window: ReportWindow,
  ) {
    return this.repo.voidedOrders(db, scope as BranchReportScope, window);
  }

  private refundsOf(
    db: import('@ros/db').Db,
    scope: ReportScope,
    window: ReportWindow,
  ) {
    return this.repo.refundsOf(db, scope as BranchReportScope, window);
  }

  private paymentsOf(
    db: import('@ros/db').Db,
    scope: ReportScope,
    window: ReportWindow,
  ) {
    return this.repo.paymentsByKind(db, scope as BranchReportScope, window);
  }

  private namedRefundsOf(
    db: import('@ros/db').Db,
    scope: ReportScope,
    window: ReportWindow,
  ) {
    return this.repo.namedRefundsByKind(db, scope as BranchReportScope, window);
  }

  /** The refunds that named no payment: whole on the branch tables, and the
   * parcels carry them with a null kind (M4-8). */
  private async unnamedRefundsOf(
    db: import('@ros/db').Db,
    scope: ReportScope,
    window: ReportWindow,
  ): Promise<number> {
    return this.repo.unnamedRefundsTotal(
      db,
      scope as BranchReportScope,
      window,
    );
  }

  /** نطاقُ المستدعي: الفرعُ يحمل فرعه، والسحابةُ تحمل كل فروعه، أو الفرعَ
   * الذي سمّاه استعلامُها — والمصدرُ هو الرمزُ لا الفرعُ (M4-8). */
  private async resolveScope(user: AuthUser): Promise<ReportScope> {
    if (user.branchId !== null) {
      return { tenantId: user.tenantId, branchId: user.branchId, cloud: false };
    }
    const [node] = await this.db.db
      .select({
        tenantId: nodeSettings.tenantId,
        branchId: nodeSettings.branchId,
      })
      .from(nodeSettings)
      .limit(1);
    if (node?.tenantId !== user.tenantId || node.branchId === null) {
      return { tenantId: user.tenantId, branchId: null, cloud: false };
    }
    return { tenantId: user.tenantId, branchId: node.branchId, cloud: false };
  }

  /** نافذةُ المدى بيومَيْ الفرع: من أولِ ساعةٍ إلى آخرِ ميلي ثانية. */
  private windowOf(range: ReportRange): ReportWindow {
    const start = new Date(`${range.from}T00:00:00${BRANCH_OFFSET}`);
    const end = new Date(`${range.to}T23:59:59.999${BRANCH_OFFSET}`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new AppError(
        ERROR_CODES.validationFailed,
        'The report range is not a real date',
      );
    }
    return { start, end };
  }

  /** تجميعُ الأسطر على أصنافها: أجرةُ التوصيل سطرٌ باسمها لا صنفٍ لها. */
  private groupByItem(
    lines: SaleLineRow[],
    itemNames: Map<string, string>,
  ): SalesReportDto['byItem'] {
    const groups = new Map<
      string,
      { itemId: string | null; name: string; rows: SaleLineRow[] }
    >();
    for (const line of lines) {
      const key =
        line.itemId ?? `delivery:${line.orderId}:${line.lineName['ar']}`;
      const group = groups.get(key) ?? {
        itemId: line.itemId,
        name:
          line.itemId === null
            ? line.lineName['ar']
            : (itemNames.get(line.itemId) ?? line.lineName['ar']),
        rows: [],
      };
      group.rows.push(line);
      groups.set(key, group);
    }
    return [...groups.values()].map((group) => ({
      itemId: group.itemId,
      name: group.name,
      quantity: sum(group.rows.map((row) => row.quantity)),
      grossMinor: sum(group.rows.map((row) => row.grossMinor)),
      discountMinor: sum(group.rows.map((row) => row.discountMinor)),
      totalMinor: sum(group.rows.map((row) => row.netMinor + row.taxMinor)),
    }));
  }

  /** تجميعُ الأسطر على فئات أصنافها، وسطرُ التوصيل فئةٌ باسمه. */
  private groupByCategory(
    lines: SaleLineRow[],
    categoryNames: Map<string, string>,
  ): SalesReportDto['byCategory'] {
    const groups = new Map<string, { name: string; rows: SaleLineRow[] }>();
    for (const line of lines) {
      const key = line.categoryId ?? 'delivery';
      const group = groups.get(key) ?? {
        name:
          line.categoryId === null
            ? line.lineName['ar']
            : (categoryNames.get(line.categoryId) ?? 'أخرى'),
        rows: [],
      };
      group.rows.push(line);
      groups.set(key, group);
    }
    return [...groups.values()].map((group) => ({
      name: group.name,
      quantity: sum(group.rows.map((row) => row.quantity)),
      grossMinor: sum(group.rows.map((row) => row.grossMinor)),
      discountMinor: sum(group.rows.map((row) => row.discountMinor)),
      totalMinor: sum(group.rows.map((row) => row.netMinor + row.taxMinor)),
    }));
  }

  /** ساعةُ البيع بتوقيت الفرع، بوسم `YYYY-MM-DDTHH`. */
  private groupByHour(orders: SaleOrderRow[]): SalesReportDto['byHour'] {
    const groups = new Map<
      string,
      { orderCount: number; totalMinor: number }
    >();
    for (const row of orders) {
      if (row.sentAt === null) {
        continue;
      }
      const hour = branchHour(row.sentAt);
      const group = groups.get(hour) ?? { orderCount: 0, totalMinor: 0 };
      group.orderCount += 1;
      group.totalMinor += row.totalMinor;
      groups.set(hour, group);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([hour, group]) => ({ hour, ...group }));
  }

  /** يومُ البيع بتوقيت الفرع: `YYYY-MM-DD`. */
  private groupByDay(orders: SaleOrderRow[]): SalesReportDto['byDay'] {
    const groups = new Map<
      string,
      { orderCount: number; totalMinor: number }
    >();
    for (const row of orders) {
      if (row.sentAt === null) {
        continue;
      }
      const day = branchDay(row.sentAt);
      const group = groups.get(day) ?? { orderCount: 0, totalMinor: 0 };
      group.orderCount += 1;
      group.totalMinor += row.totalMinor;
      groups.set(day, group);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, group]) => ({ day, ...group }));
  }

  /** تجميعُ الطلبات على موظفيها بأسمائهم. */
  private async groupByUser(
    db: import('@ros/db').Db,
    scope: ReportScope,
    orders: SaleOrderRow[],
  ): Promise<SalesReportDto['byUser']> {
    const names = await this.repo.userNames(
      db,
      scope,
      orders
        .map((row) => row.createdBy)
        .filter((id): id is string => id !== null),
    );
    const groups = new Map<
      string,
      {
        userId: string | null;
        name: string;
        orderCount: number;
        totalMinor: number;
      }
    >();
    for (const row of orders) {
      const key = row.createdBy ?? 'unknown';
      const group = groups.get(key) ?? {
        userId: row.createdBy,
        name: names.get(key) ?? 'غير معروف',
        orderCount: 0,
        totalMinor: 0,
      };
      group.orderCount += 1;
      group.totalMinor += row.totalMinor;
      groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => b.totalMinor - a.totalMinor);
  }

  /** دمجُ ملخصات المعدلات من صفوف الطلبات إلى سطرٍ لكل معدل. */
  private mergeRates(orders: SaleOrderRow[]): SalesReportDto['taxByRate'] {
    const merged = new Map<
      string,
      {
        taxRateId: string;
        taxRateBp: number;
        netMinor: number;
        taxMinor: number;
      }
    >();
    for (const row of orders) {
      for (const rate of row.taxByRate ?? []) {
        const group = merged.get(rate.taxRateId) ?? {
          taxRateId: rate.taxRateId,
          taxRateBp: rate.taxRateBp,
          netMinor: 0,
          taxMinor: 0,
        };
        group.netMinor += rate.netMinor;
        group.taxMinor += rate.taxMinor;
        merged.set(rate.taxRateId, group);
      }
    }
    return [...merged.values()];
  }
}

/** مجموعُ أعدادٍ صحيحة، وفراغٌ يعني صفراً. */
function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** ساعةُ الفرع من لحظةٍ بتوقيته الثابت: `YYYY-MM-DDTHH`. */
export function branchHour(at: Date): string {
  return branchStamp(at).slice(0, 13);
}

/** يومُ الفرع من لحظةٍ بتوقيته الثابت: `YYYY-MM-DD`. */
export function branchDay(at: Date): string {
  return branchStamp(at).slice(0, 10);
}

/** طابعُ ISO بعد إزاحة الفرع، بلا ثواني القاع: لا توقيتَ مزدوجاً. */
function branchStamp(at: Date): string {
  const shifted = new Date(at.getTime() + 60 * 60 * 1000);
  return shifted.toISOString().replace('Z', '');
}

/** CSV لجدولٍ واحد: أعمدةٌ بفواصل منقوطة، ورأسٌ عربي، وترويسة BOM لقارئ Excel. */
export function toCsv(
  headers: string[],
  rows: Array<Array<string | number | null>>,
): string {
  const escape = (value: string | number | null): string => {
    const text = value === null ? '' : String(value);
    return text.includes(';') || text.includes('"') || text.includes('\n')
      ? `"${text.replaceAll('"', '""')}"`
      : text;
  };
  const lines = [headers.map(escape).join(';')];
  for (const row of rows) {
    lines.push(row.map(escape).join(';'));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
