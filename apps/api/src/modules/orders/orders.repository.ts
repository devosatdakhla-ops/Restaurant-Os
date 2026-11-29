import { Injectable } from '@nestjs/common';
import type { Db, RefundLineJson } from '@ros/db';
import {
  branches,
  branchSettings,
  comboGroupItems,
  comboGroups,
  itemModifierGroups,
  items,
  modifierGroups,
  modifierOptions,
  orderLines,
  orders,
  payments,
  refunds,
  taxRates,
  tenderTypes,
} from '@ros/db';
import { minor } from '@ros/shared/money';
import type {
  CatalogSnapshot,
  SnapshotComboGroup,
  SnapshotItem,
} from '@ros/shared/pricing/snapshot';
import type { BilingualNameDto } from '@ros/shared/schemas/catalog';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';

/**
 * كل قراءة الطلبات وكتابتها، محصورة بنطاق المستدعي: المستأجر والفرع.
 * معرّف غريب يجيب «غير موجود» كما الغائب، فالمعرفات تبقى خاصة.
 */

export interface OrderScope {
  tenantId: string;
  branchId: string;
}

/** صف طريقة الدفع كما يحتاجها الدفع: نوعها وعلم الدرج، لقطةً لا إعادة قراءة. */
export interface TenderRow {
  id: string;
  kind: 'cash' | 'card' | 'other';
  opensDrawer: boolean;
  requiresReference: boolean;
  archivedAt: Date | null;
}

/** سياق الفرع الذي يحتاجه إنشاء الطلب: القالب والحد وكود الفرع في الرقم. */
export interface BranchOrderContext {
  invoiceNumberTemplate: string;
  discountMaxBp: number;
  branchCode: string;
}

export interface OrderRow {
  id: string;
  tenantId: string;
  branchId: string;
  invoiceNumber: string | null;
  invoiceValue: number | null;
  status: (typeof orders.$inferSelect)['status'];
  orderType: (typeof orders.$inferSelect)['orderType'];
  tableNumber: string | null;
  tableId: string | null;
  deliveryName: string | null;
  deliveryPhone: string | null;
  deliveryAddress: string | null;
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
  totalMinor: number;
  discount: unknown;
  taxByRate: unknown;
  quantityTotal: number;
  prepSecondsMax: number;
  paymentStatus: (typeof orders.$inferSelect)['paymentStatus'];
  paidMinor: number;
  refundedMinor: number;
  idempotencyKey: string | null;
  createdBy: string | null;
  /** The void's words and moment, as the cloud's adjustments report reads. */
  voidedAt: Date | null;
  voidReason: string | null;
  sentAt: Date | null;
  createdAt: Date;
}

export interface OrderLineRow {
  id: string;
  orderId: string;
  lineNo: number;
  kind: 'item' | 'delivery';
  itemId: string | null;
  name: BilingualNameDto;
  quantity: number;
  unitPriceMinor: number;
  options: unknown;
  comboChoices: unknown;
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
  taxRateId: string;
  taxRateBp: number;
  stationId: string | null;
  prepSeconds: number;
  lineStatus: (typeof orderLines.$inferSelect)['lineStatus'];
  readyAt: Date | null;
}

export interface PaymentRow {
  id: string;
  orderId: string;
  tenderTypeId: string;
  kind: 'cash' | 'card' | 'other';
  amountMinor: number;
  tenderedMinor: number | null;
  changeMinor: number | null;
  opensDrawer: boolean;
  reference: string | null;
  createdAt: Date;
}

const orderColumns = {
  id: orders.id,
  tenantId: orders.tenantId,
  branchId: orders.branchId,
  invoiceNumber: orders.invoiceNumber,
  invoiceValue: orders.invoiceValue,
  status: orders.status,
  orderType: orders.orderType,
  tableNumber: orders.tableNumber,
  tableId: orders.tableId,
  deliveryName: orders.deliveryName,
  deliveryPhone: orders.deliveryPhone,
  deliveryAddress: orders.deliveryAddress,
  grossMinor: orders.grossMinor,
  discountMinor: orders.discountMinor,
  netMinor: orders.netMinor,
  taxMinor: orders.taxMinor,
  totalMinor: orders.totalMinor,
  discount: orders.discount,
  taxByRate: orders.taxByRate,
  quantityTotal: orders.quantityTotal,
  prepSecondsMax: orders.prepSecondsMax,
  paymentStatus: orders.paymentStatus,
  paidMinor: orders.paidMinor,
  refundedMinor: orders.refundedMinor,
  idempotencyKey: orders.idempotencyKey,
  createdBy: orders.createdBy,
  voidedAt: orders.voidedAt,
  voidReason: orders.voidReason,
  sentAt: orders.sentAt,
  createdAt: orders.createdAt,
} as const;

const lineColumns = {
  id: orderLines.id,
  orderId: orderLines.orderId,
  lineNo: orderLines.lineNo,
  kind: orderLines.kind,
  itemId: orderLines.itemId,
  name: orderLines.name,
  quantity: orderLines.quantity,
  unitPriceMinor: orderLines.unitPriceMinor,
  options: orderLines.options,
  comboChoices: orderLines.comboChoices,
  grossMinor: orderLines.grossMinor,
  discountMinor: orderLines.discountMinor,
  netMinor: orderLines.netMinor,
  taxMinor: orderLines.taxMinor,
  taxRateId: orderLines.taxRateId,
  taxRateBp: orderLines.taxRateBp,
  stationId: orderLines.stationId,
  prepSeconds: orderLines.prepSeconds,
  lineStatus: orderLines.lineStatus,
  readyAt: orderLines.readyAt,
} as const;

const paymentColumns = {
  id: payments.id,
  orderId: payments.orderId,
  tenderTypeId: payments.tenderTypeId,
  kind: payments.kind,
  amountMinor: payments.amountMinor,
  tenderedMinor: payments.tenderedMinor,
  changeMinor: payments.changeMinor,
  opensDrawer: payments.opensDrawer,
  reference: payments.reference,
  createdAt: payments.createdAt,
} as const;

@Injectable()
export class OrdersRepository {
  // ------------------------------------------------------------------
  // لقطة الكتالوج للتسعير
  // ------------------------------------------------------------------

  /**
   * يجمع لقطة الفرع من الصفوف النشطة (§5.9): الأصناف بمعدلاتها، وأسئلة
   * كل صنف بخياراتها بترتيبها وبتوفرها، ومجموعات الوجبات ببدائلها
   * وافتراضيها، ومعدل أجرة التوصيل من المعدل الافتراضي للفرع.
   */
  async buildCatalogSnapshot(
    executor: Db,
    scope: OrderScope,
  ): Promise<CatalogSnapshot> {
    const branchFilter = and(
      eq(items.tenantId, scope.tenantId),
      eq(items.branchId, scope.branchId),
      isNull(items.archivedAt),
    );
    const itemRows = await executor
      .select({
        id: items.id,
        name: items.name,
        type: items.type,
        price: items.price,
        taxRateId: items.taxRateId,
        stationId: items.stationId,
        prepSeconds: items.prepSeconds,
        isAvailable: items.isAvailable,
      })
      .from(items)
      .where(branchFilter);

    const rateRows = await executor
      .select({ id: taxRates.id, rateBp: taxRates.rateBp })
      .from(taxRates)
      .where(
        and(
          eq(taxRates.tenantId, scope.tenantId),
          eq(taxRates.branchId, scope.branchId),
          isNull(taxRates.archivedAt),
        ),
      );
    const rateBpById = new Map(rateRows.map((rate) => [rate.id, rate.rateBp]));

    const itemIds = itemRows.map((item) => item.id);
    const groupLinks =
      itemIds.length === 0
        ? []
        : await executor
            .select({
              itemId: itemModifierGroups.itemId,
              sortOrder: itemModifierGroups.sortOrder,
              id: modifierGroups.id,
              name: modifierGroups.name,
              minSelections: modifierGroups.minSelections,
              maxSelections: modifierGroups.maxSelections,
            })
            .from(itemModifierGroups)
            .innerJoin(
              modifierGroups,
              eq(modifierGroups.id, itemModifierGroups.modifierGroupId),
            )
            .where(
              and(
                inArray(itemModifierGroups.itemId, itemIds),
                isNull(modifierGroups.archivedAt),
              ),
            )
            .orderBy(asc(itemModifierGroups.sortOrder));

    const optionRows = await executor
      .select({
        modifierGroupId: modifierOptions.modifierGroupId,
        id: modifierOptions.id,
        name: modifierOptions.name,
        priceDelta: modifierOptions.priceDelta,
        stationId: modifierOptions.stationId,
        isAvailable: modifierOptions.isAvailable,
        sortOrder: modifierOptions.sortOrder,
      })
      .from(modifierOptions)
      .where(
        and(
          eq(modifierOptions.tenantId, scope.tenantId),
          eq(modifierOptions.branchId, scope.branchId),
          isNull(modifierOptions.archivedAt),
        ),
      )
      .orderBy(asc(modifierOptions.sortOrder));
    const optionsByGroupId = new Map<string, typeof optionRows>();
    for (const option of optionRows) {
      const bucket = optionsByGroupId.get(option.modifierGroupId) ?? [];
      bucket.push(option);
      optionsByGroupId.set(option.modifierGroupId, bucket);
    }

    const comboGroupRows =
      itemIds.length === 0
        ? []
        : await executor
            .select({
              id: comboGroups.id,
              comboItemId: comboGroups.comboItemId,
              name: comboGroups.name,
              sortOrder: comboGroups.sortOrder,
            })
            .from(comboGroups)
            .where(
              and(
                inArray(comboGroups.comboItemId, itemIds),
                isNull(comboGroups.archivedAt),
              ),
            )
            .orderBy(asc(comboGroups.sortOrder));
    const comboGroupIds = comboGroupRows.map((group) => group.id);
    const choiceRows =
      comboGroupIds.length === 0
        ? []
        : await executor
            .select({
              comboGroupId: comboGroupItems.comboGroupId,
              itemId: comboGroupItems.itemId,
              priceDelta: comboGroupItems.priceDelta,
              isDefault: comboGroupItems.isDefault,
              sortOrder: comboGroupItems.sortOrder,
              name: items.name,
              stationId: items.stationId,
              archivedAt: items.archivedAt,
            })
            .from(comboGroupItems)
            .innerJoin(items, eq(items.id, comboGroupItems.itemId))
            .where(inArray(comboGroupItems.comboGroupId, comboGroupIds))
            .orderBy(asc(comboGroupItems.sortOrder));
    const choicesByGroupId = new Map<string, typeof choiceRows>();
    const defaultByGroupId = new Map<string, string>();
    for (const choice of choiceRows) {
      // بديلٌ صنفه مؤرشف لا يسعّر: الوجبة تُباع بما بقي نشطاً.
      if (choice.archivedAt !== null) {
        continue;
      }
      const bucket = choicesByGroupId.get(choice.comboGroupId) ?? [];
      bucket.push(choice);
      choicesByGroupId.set(choice.comboGroupId, bucket);
      if (choice.isDefault) {
        defaultByGroupId.set(choice.comboGroupId, choice.itemId);
      }
    }

    const groupsByItemId = new Map<string, SnapshotItem['modifierGroups']>();
    for (const link of groupLinks) {
      const options = (optionsByGroupId.get(link.id) ?? []).map((option) => ({
        optionId: option.id,
        name: option.name,
        priceDelta: minor(option.priceDelta),
        stationId: option.stationId,
        // توفرُ الخيار علمُه الحقيقي منذ M2-9: النافد يرفضه التسعير.
        isAvailable: option.isAvailable,
      }));
      const bucket = groupsByItemId.get(link.itemId) ?? [];
      bucket.push({
        modifierGroupId: link.id,
        name: link.name,
        minSelections: link.minSelections,
        maxSelections: link.maxSelections,
        options,
      });
      groupsByItemId.set(link.itemId, bucket);
    }

    const combosByItemId = new Map<string, SnapshotComboGroup[]>();
    for (const group of comboGroupRows) {
      const choices = (choicesByGroupId.get(group.id) ?? []).map((choice) => ({
        itemId: choice.itemId,
        name: choice.name,
        priceDelta: minor(choice.priceDelta),
        stationId: choice.stationId,
        isAvailable: true,
      }));
      const bucket = combosByItemId.get(group.comboItemId) ?? [];
      bucket.push({
        comboGroupId: group.id,
        name: group.name,
        choices,
        defaultItemId: defaultByGroupId.get(group.id) ?? null,
      });
      combosByItemId.set(group.comboItemId, bucket);
    }

    const [deliveryRate] = await executor
      .select({ id: taxRates.id, rateBp: taxRates.rateBp })
      .from(taxRates)
      .where(
        and(
          eq(taxRates.tenantId, scope.tenantId),
          eq(taxRates.branchId, scope.branchId),
          isNull(taxRates.archivedAt),
          eq(taxRates.isDefault, true),
        ),
      )
      .limit(1);

    const snapshotItems: SnapshotItem[] = itemRows.map((item) => ({
      itemId: item.id,
      name: item.name,
      type: item.type,
      price: minor(item.price),
      taxRateId: item.taxRateId,
      taxRateBp: rateBpById.get(item.taxRateId) ?? 0,
      stationId: item.stationId,
      prepSeconds: item.prepSeconds,
      isAvailable: item.isAvailable,
      modifierGroups: groupsByItemId.get(item.id) ?? [],
      comboGroups: combosByItemId.get(item.id) ?? [],
    }));

    return {
      items: snapshotItems,
      // اسم الأجرة ثابتٌ ثنائي اللغة حتى يجعل قرارُ الفرع عموداً في الإعدادات.
      deliveryFeeName:
        deliveryRate === undefined
          ? undefined
          : { ar: 'أجرة التوصيل', fr: 'Livraison' },
      deliveryTaxRateId: deliveryRate?.id,
      deliveryTaxRateBp: deliveryRate?.rateBp,
    };
  }

  // ------------------------------------------------------------------
  // طرق الدفع وسياق الفرع
  // ------------------------------------------------------------------

  async getTender(
    executor: Db,
    scope: OrderScope,
    tenderTypeId: string,
  ): Promise<TenderRow | undefined> {
    const [row] = await executor
      .select({
        id: tenderTypes.id,
        kind: tenderTypes.kind,
        opensDrawer: tenderTypes.opensDrawer,
        requiresReference: tenderTypes.requiresReference,
        archivedAt: tenderTypes.archivedAt,
      })
      .from(tenderTypes)
      .where(
        and(
          eq(tenderTypes.tenantId, scope.tenantId),
          eq(tenderTypes.branchId, scope.branchId),
          eq(tenderTypes.id, tenderTypeId),
        ),
      )
      .limit(1);
    return row;
  }

  async getBranchContext(
    executor: Db,
    scope: OrderScope,
  ): Promise<BranchOrderContext> {
    const [row] = await executor
      .select({
        invoiceNumberTemplate: branchSettings.invoiceNumberTemplate,
        discountMaxBp: branchSettings.discountMaxBp,
        branchCode: branches.code,
      })
      .from(branchSettings)
      .innerJoin(branches, eq(branches.id, branchSettings.branchId))
      .where(
        and(
          eq(branchSettings.tenantId, scope.tenantId),
          eq(branchSettings.branchId, scope.branchId),
          isNull(branchSettings.archivedAt),
        ),
      )
      .limit(1);
    if (row === undefined) {
      // فرع بلا إعدادات نشطة لا يبيع: القالب وحدّ الخصم قرارا إعدادٍ لا كود.
      throw new Error('The branch has no active settings row');
    }
    return row;
  }

  // ------------------------------------------------------------------
  // الكتابة
  // ------------------------------------------------------------------

  async insertOrder(
    executor: Db,
    scope: OrderScope,
    values: Omit<typeof orders.$inferInsert, 'id' | 'tenantId' | 'branchId'> & {
      id?: string;
    },
  ): Promise<OrderRow> {
    const id = values.id ?? uuidv7();
    // No `.returning()` here either: it does not survive the union of the two
    // engines' builders, so the row is read back in the same transaction.
    await executor.insert(orders).values({
      ...values,
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    });
    const row = await this.findOrderRow(executor, scope, id);
    if (row === undefined) {
      throw new Error('The insert of the order answered no row');
    }
    return row;
  }

  async insertLines(
    executor: Db,
    scope: OrderScope,
    orderId: string,
    lines: Array<
      Omit<
        typeof orderLines.$inferInsert,
        'id' | 'tenantId' | 'branchId' | 'orderId'
      >
    >,
  ): Promise<OrderLineRow[]> {
    if (lines.length === 0) {
      return [];
    }
    await executor.insert(orderLines).values(
      lines.map((line) => ({
        id: uuidv7(),
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId,
        ...line,
      })),
    );
    return executor
      .select(lineColumns)
      .from(orderLines)
      .where(eq(orderLines.orderId, orderId))
      .orderBy(asc(orderLines.lineNo));
  }

  async insertPayments(
    executor: Db,
    scope: OrderScope,
    orderId: string,
    paymentsToInsert: Array<
      Omit<
        typeof payments.$inferInsert,
        'id' | 'tenantId' | 'branchId' | 'orderId'
      >
    >,
  ): Promise<PaymentRow[]> {
    if (paymentsToInsert.length === 0) {
      return [];
    }
    await executor.insert(payments).values(
      paymentsToInsert.map((payment) => ({
        id: uuidv7(),
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId,
        ...payment,
      })),
    );
    return executor
      .select(paymentColumns)
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(asc(payments.createdAt));
  }

  /**
   * يكتب حقول الطلب المعدلة داخل معاملة المستدعي، ويعيد قراءته — فلا
   * `.returning()` على الاتحاد، والصف المحدث هو ما يُجاب به.
   */
  async updateOrder(
    executor: Db,
    scope: OrderScope,
    orderId: string,
    changes: Partial<
      Omit<typeof orders.$inferInsert, 'id' | 'tenantId' | 'branchId'>
    >,
  ): Promise<OrderRow> {
    await executor
      .update(orders)
      .set({ ...changes, updatedAt: new Date() })
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          eq(orders.id, orderId),
        ),
      );
    const row = await this.findOrderRow(executor, scope, orderId);
    if (row === undefined) {
      throw new Error('The update of the order answered no row');
    }
    return row;
  }

  /** يحذف أسطراً بنواتها داخل معاملة المستدعي (تقسيم السلة، M2-5). */
  async deleteLines(executor: Db, lineIds: readonly string[]): Promise<void> {
    await executor
      .delete(orderLines)
      .where(inArray(orderLines.id, [...lineIds]));
  }

  /** يكتب سطر استرجاع داخل معاملة الإجراء (إلغاءٌ يعيد المدفوع، M2-5). */
  async insertRefund(
    executor: Db,
    scope: OrderScope,
    values: Omit<typeof refunds.$inferInsert, 'id' | 'tenantId' | 'branchId'>,
  ): Promise<void> {
    await executor.insert(refunds).values({
      id: uuidv7(),
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      ...values,
    });
  }

  /**
   * يقرأ أسطر الاسترجاع التي سبقت على الطلب، بترتيبها: منها يحسب المستودع
   * ما استُرجع فعلاً على كل سطر، فلا سطر يُسترجع فوق نصيبه (M2-6).
   */
  async listOrderRefunds(
    executor: Db,
    orderId: string,
  ): Promise<Array<{ id: string; lines: RefundLineJson[] | null }>> {
    return executor
      .select({ id: refunds.id, lines: refunds.lines })
      .from(refunds)
      .where(eq(refunds.orderId, orderId))
      .orderBy(asc(refunds.createdAt));
  }

  // ------------------------------------------------------------------
  // القراءة
  // ------------------------------------------------------------------

  async findOrderRow(
    executor: Db,
    scope: OrderScope,
    orderId: string,
  ): Promise<OrderRow | undefined> {
    const [row] = await executor
      .select(orderColumns)
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          eq(orders.id, orderId),
        ),
      )
      .limit(1);
    return row;
  }

  async findIdempotentOrderRow(
    executor: Db,
    scope: OrderScope,
    idempotencyKey: string,
  ): Promise<OrderRow | undefined> {
    const [row] = await executor
      .select(orderColumns)
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          eq(orders.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);
    return row;
  }

  /** أسطر الطلب ومدفوعاته، بترتيب الأسطر الذي بيعت به. */
  async getOrderRelations(
    executor: Db,
    orderId: string,
  ): Promise<{ lines: OrderLineRow[]; payments: PaymentRow[] }> {
    const lines = await executor
      .select(lineColumns)
      .from(orderLines)
      .where(eq(orderLines.orderId, orderId))
      .orderBy(asc(orderLines.lineNo));
    const paymentRows = await executor
      .select(paymentColumns)
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .orderBy(asc(payments.createdAt));
    return { lines, payments: paymentRows };
  }

  /**
   * قائمة الطلبات، الأحدث أولاً بعدد محدود. `activeOnly` يجلب ما في المطبخ
   * أو على النداء: ما أُرسل وما لم يُسلَّم ولا أُلغي — السلة المؤجلة ليست
   * هنا، وعداد الشاشة يقرأها من مسارها.
   */
  async listOrderRows(
    executor: Db,
    scope: OrderScope,
    options: { activeOnly: boolean; limit: number },
  ): Promise<OrderRow[]> {
    return executor
      .select(orderColumns)
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          options.activeOnly
            ? inArray(orders.status, ['pending', 'preparing', 'ready'])
            : undefined,
        ),
      )
      .orderBy(desc(orders.createdAt))
      .limit(options.limit);
  }

  /**
   * طابور المطبخ: ما أُرسل ولم يُسلَّم ولا أُلغم، الأقدم أولاً — فالمطبخ
   * يطبخ بأسبقية الوصول لا بأسبقية النقر. و`sentAt` موجبٌ فيهم كلهم.
   */
  async listKitchenOrderRows(
    executor: Db,
    scope: OrderScope,
    options: { limit: number },
  ): Promise<OrderRow[]> {
    return executor
      .select(orderColumns)
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          inArray(orders.status, ['pending', 'preparing', 'ready']),
        ),
      )
      .orderBy(asc(orders.sentAt))
      .limit(options.limit);
  }

  /** محتوى شاشة النداء: الجاهز للنداء، وعدد ما قيد التحضير. */
  async boardOfBranch(
    executor: Db,
    scope: OrderScope,
  ): Promise<{ ready: OrderRow[]; preparingCount: number }> {
    const ready = await executor
      .select(orderColumns)
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          eq(orders.status, 'ready'),
        ),
      )
      // الأحدث جهوزاً يظهر أعلى الشاشة، والمجهوز حينها يفسد الترتيب فيأتي
      // createdAt خلفه.
      .orderBy(sql`${orders.readyAt} desc nulls last`, desc(orders.createdAt))
      .limit(50);
    const [count] = await executor
      .select({ total: sql<number>`count(*)::int` })
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, scope.tenantId),
          eq(orders.branchId, scope.branchId),
          inArray(orders.status, ['pending', 'preparing']),
        ),
      );
    return { ready, preparingCount: count?.total ?? 0 };
  }

  // ------------------------------------------------------------------
  // المطبخ (M2-8)
  // ------------------------------------------------------------------

  /** يحدّث حالة سطرٍ ووقت جهوزه داخل معاملة المستدعي، ويعيد قراءته. */
  async updateLine(
    executor: Db,
    lineId: string,
    changes: {
      lineStatus: (typeof orderLines.$inferInsert)['lineStatus'];
      readyAt: Date | null;
    },
  ): Promise<OrderLineRow> {
    await executor
      .update(orderLines)
      .set(changes)
      .where(eq(orderLines.id, lineId));
    const [row] = await executor
      .select(lineColumns)
      .from(orderLines)
      .where(eq(orderLines.id, lineId));
    if (row === undefined) {
      throw new Error('The update of the line answered no row');
    }
    return row;
  }

  /**
   * آخر سطرٍ أُسقط على هذا الفرع: الجاهز الأحدث جهوزاً، بطلبه — طريقُ
   * الاسترجاع يعود به إلى العمل، فلا ذاكرةً تُفقد بإعادة التشغيل.
   */
  async lastReadyLine(
    executor: Db,
    scope: OrderScope,
  ): Promise<{ line: OrderLineRow; order: OrderRow } | undefined> {
    const [row] = await executor
      .select({ line: lineColumns, order: orderColumns })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(
        and(
          eq(orderLines.tenantId, scope.tenantId),
          eq(orderLines.branchId, scope.branchId),
          eq(orderLines.lineStatus, 'ready'),
        ),
      )
      .orderBy(desc(orderLines.readyAt))
      .limit(1);
    if (row === undefined) {
      return undefined;
    }
    return { line: row.line as OrderLineRow, order: row.order as OrderRow };
  }

  /** يقرأ هذا الخادم خطأ الفرد الوحيد الذي قد يبلغ إنشاء الطلب. */
  isUniqueViolation(error: unknown, constraint: string): boolean {
    const message = error instanceof Error ? error.message : String(error);
    const cause =
      error instanceof Error && error.cause instanceof Error
        ? error.cause.message
        : '';
    return `${message} ${cause}`.includes(constraint);
  }
}
