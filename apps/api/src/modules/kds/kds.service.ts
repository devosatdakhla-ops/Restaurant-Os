import { Inject, Injectable } from '@nestjs/common';
import {
  type Db,
  kdsDevices,
  nodeSettings,
  type OrderDiscountJson,
  type OrderLineComboChoiceJson,
  type OrderLineOptionJson,
} from '@ros/db';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import {
  kitchenLinesAllReady,
  transitionLine,
  transitionOrder,
} from '@ros/shared/order/order-state';
import {
  type BumpInput,
  type BumpResponseDto,
  type KdsScreenInfoDto,
  type LinePatchInput,
} from '@ros/shared/schemas/kds';
import { type OrderDto, type OrderLineDto } from '@ros/shared/schemas/orders';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { DbContext } from '../../db/db-context.js';
import { type AuthUser } from '../auth/auth-user.js';
import {
  type OrderLineRow,
  type OrderRow,
  type OrderScope,
  OrdersRepository,
} from '../orders/orders.repository.js';
import { emitLineEvent, emitOrderEvent } from '../realtime/order-events.js';
import { RealtimeService } from '../realtime/realtime.service.js';

/** How the stored jsonb of a line's options and choices reads back. */
const lineStationsSchema = z.array(
  // غير صارم عمداً: الحقول الأخرى موجودة في المخزون والمهم هنا المحطة.
  z.object({ stationId: z.string().uuid().nullable() }),
);

/**
 * المطبخ (M2-8): يد السطر — التحضير والجهوز والإسقاط والاسترجاع — على نمط
 * المجال (M2-1): ما يجوزه انتقالُ السطر يجوز، وما بعد التسليم لا يُمسّ.
 *
 * القواعد التي يحفظها:
 *
 * - **الطلب يستعد ويجهز مع أسطره.** أوّلُ سطرٍ يُطبخ يوجّه الطلب من انتظار
 *   إلى تحضير، وآخرُ سطرٍ غير ملغى يجوز يجعل الطلب جاهزاً بدالة المجال —
 *   فحالته خلاصة أسطره لا نقراتٌ مستقلة.
 * - **الإسقاط ما تراه المحطة.** إسقاطُ محطةٍ يجعل جاهزاً كل سطرٍ تعرضه
 * — سطرًا على عدّتها أو خيارُ سطر أو بديل وجبة عليها — فالنموذج حالةٌ
 *   واحدة للسطر تعرضها عدّاتُه كلها، وإسقاطُها في أيٍّ منها يجوزه.
 * - **الاسترجاع تصحيحٌ صريح لا انتقال.** الجدول لا يعرف رجوعاً من الجهوز،
 *   فالاسترجاع يعيد آخر إسقاط إلى العمل ويصحّح الطلبَ إن جهاز خطأً —
 *   بوقتِ إسقاطٍ محفوظ على السطر لا بذاكرةٍ تضيع بإعادة التشغيل.
 */

/** How the stored jsonb of the per-rate tax summary reads back, for the DTO. */
const taxByRateSchema = z.array(
  z
    .object({
      taxRateId: z.string(),
      taxRateBp: z.number().int(),
      grossMinor: z.number().int(),
      discountMinor: z.number().int(),
      netMinor: z.number().int(),
      taxMinor: z.number().int(),
    })
    .strict(),
);

/** Does the line's state say the kitchen has started or is it still waiting? */
function sawWork(lines: OrderLineRow[]): boolean {
  return lines.some(
    (line) => line.lineStatus === 'cooking' || line.lineStatus === 'ready',
  );
}

/** Does this line belong to the station's counter, by its item or its parts? */
function stationSees(line: OrderLineRow, stationId: string): boolean {
  if (line.stationId === stationId) {
    return true;
  }
  const options = lineStationsSchema.parse(line.options ?? []);
  if (options.some((option) => option.stationId === stationId)) {
    return true;
  }
  const choices = lineStationsSchema.parse(line.comboChoices ?? []);
  return choices.some((choice) => choice.stationId === stationId);
}

/** Does the line still wait for the kitchen? */
function bumpable(line: OrderLineRow): boolean {
  return line.lineStatus === 'pending' || line.lineStatus === 'cooking';
}

@Injectable()
export class KdsService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(OrdersRepository) private readonly repo: OrdersRepository,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    // صندوق المزامنة (M4-4): يدُ المطبخ على السطر كتابةٌ عمليةٌ تسطر حدثها
    // في معاملتها.
  ) {}

  /**
   * يغيّر حالة سطرٍ إلى تحضير أو جهوز: الانتقال بدالة المجال، والطلب
   * يستعد ويجهز مع أسطره، والبث بعد التثبيت إلى عدّة السطر والكاشير.
   */
  async patchLine(
    user: AuthUser,
    orderId: string,
    lineId: string,
    input: LinePatchInput,
  ): Promise<OrderDto> {
    const scope = await this.resolveScope(user);
    const row = await this.mustFindOrder(scope, orderId);
    if (
      row.status !== 'pending' &&
      row.status !== 'preparing' &&
      row.status !== 'ready'
    ) {
      throw new AppError(
        ERROR_CODES.orderInvalidTransition,
        `No kitchen work on a ${row.status} order`,
        { details: { status: row.status, action: 'line.patch' } },
      );
    }
    const relations = await this.repo.getOrderRelations(this.db.db, orderId);
    const line = relations.lines.find((candidate) => candidate.id === lineId);
    if (line === undefined) {
      throw new AppError(
        ERROR_CODES.validationFailed,
        'The line is not on this order',
        {
          details: { orderLineId: lineId },
        },
      );
    }
    const action = input.lineStatus === 'cooking' ? 'cook' : 'ready';
    const next = transitionLine(line.lineStatus, action);

    const settled = await this.db.db.transaction(async (tx) => {
      await this.repo.updateLine(tx, lineId, {
        lineStatus: next,
        readyAt: next === 'ready' ? new Date() : null,
      });
      const lines = (await this.repo.getOrderRelations(tx, orderId)).lines;
      const outcome = await this.settleKitchenOrder(tx, scope, row, lines);
      // صندوق المزامنة (M4-4): يدُ المطبخ حدثٌ يسافر مع المعاملة.
      await this.recordOrderEvent(tx, scope, orderId);
      return outcome;
    });

    const order = await this.mustFindOrder(scope, orderId);
    const dto = await this.toOrderDto(scope, order);
    const patched = dto.lines.find((candidate) => candidate.id === lineId);
    emitLineEvent(
      this.realtime,
      orderId,
      [lineId],
      patched === undefined ? [] : [patched],
      scope,
    );
    if (settled.prepared) {
      emitOrderEvent(this.realtime, 'order.updated', dto, scope, {
        pos: true,
        kds: true,
        board: true,
      });
    }
    if (settled.readyFired) {
      emitOrderEvent(this.realtime, 'order.ready', dto, scope, {
        pos: true,
        kds: false,
        board: true,
      });
    }
    return dto;
  }

  /**
   * يسقط كل ما انتظر المطبخ: سطورَ طلبٍ بعينه، أو كل ما تعده محطةٌ من
   * طابورها — وكلُّ طلبٍ اكتملت أسطرُه غير الملغاة يجوز هنا.
   */
  async bump(user: AuthUser, input: BumpInput): Promise<BumpResponseDto> {
    const scope = await this.resolveScope(user);
    const now = new Date();
    const affected = new Map<
      string,
      { prepared: boolean; readyFired: boolean; lineIds: string[] }
    >();

    await this.db.db.transaction(async (tx) => {
      if (input.target === 'order') {
        const row = await this.mustFindOrder(scope, input.orderId, tx);
        this.guardKitchenOrder(row);
        const relations = await this.repo.getOrderRelations(tx, input.orderId);
        const bumpableLines = relations.lines.filter(bumpable);
        for (const line of bumpableLines) {
          await this.repo.updateLine(tx, line.id, {
            lineStatus: 'ready',
            readyAt: now,
          });
        }
        affected.set(input.orderId, {
          ...(await this.settleKitchenOrder(
            tx,
            scope,
            row,
            await this.linesOf(tx, input.orderId),
          )),
          lineIds: bumpableLines.map((line) => line.id),
        });
        await this.recordOrderEvent(tx, scope, input.orderId);
        return;
      }

      // إسقاط المحطة: طابورُها كلُّه، وسطرٌ تعده العدّةُ لا يبقى ناقصاً.
      const rows = await this.repo.listKitchenOrderRows(tx, scope, {
        limit: 100,
      });
      for (const row of rows) {
        const relations = await this.repo.getOrderRelations(tx, row.id);
        const bumpableLines = relations.lines.filter(
          (line) => bumpable(line) && stationSees(line, input.stationId),
        );
        if (bumpableLines.length === 0) {
          continue;
        }
        for (const line of bumpableLines) {
          await this.repo.updateLine(tx, line.id, {
            lineStatus: 'ready',
            readyAt: now,
          });
        }
        affected.set(row.id, {
          ...(await this.settleKitchenOrder(
            tx,
            scope,
            row,
            await this.linesOf(tx, row.id),
          )),
          lineIds: bumpableLines.map((line) => line.id),
        });
        await this.recordOrderEvent(tx, scope, row.id);
      }
    });

    const orders: OrderDto[] = [];
    for (const [orderId, outcome] of affected) {
      const dto = await this.toOrderDto(
        scope,
        await this.mustFindOrder(scope, orderId),
      );
      orders.push(dto);
      const lines = dto.lines.filter((line) =>
        outcome.lineIds.includes(line.id),
      );
      emitLineEvent(this.realtime, orderId, outcome.lineIds, lines, scope);
      if (outcome.prepared) {
        emitOrderEvent(this.realtime, 'order.updated', dto, scope, {
          pos: true,
          kds: true,
          board: true,
        });
      }
      if (outcome.readyFired) {
        emitOrderEvent(this.realtime, 'order.ready', dto, scope, {
          pos: true,
          kds: false,
          board: true,
        });
      }
    }
    return { orders };
  }

  /**
   * يعيد آخر سطرٍ أُسقط إلى العمل، ويصحّح الطلبَ إن جهاز بذلك الإسقاط —
   * فلا بقاءَ لطلبٍ على شاشة النداء وسطرُه عاد إلى المقلاة.
   */
  async recall(user: AuthUser): Promise<OrderDto> {
    const scope = await this.resolveScope(user);
    const found = await this.repo.lastReadyLine(this.db.db, scope);
    if (found === undefined) {
      throw new AppError(
        ERROR_CODES.kdsNothingToRecall,
        'Nothing has been bumped to recall',
        {},
      );
    }
    const { line, order } = found;
    this.guardKitchenOrder(order);

    let leftReady = false;
    await this.db.db.transaction(async (tx) => {
      await this.repo.updateLine(tx, line.id, {
        lineStatus: 'cooking',
        readyAt: null,
      });
      if (order.status === 'ready') {
        // الجدول لا يعرف رجوعاً من الجهوز، والاسترجاع تصحيحٌ صريح: الطلب
        // ليس جاهزاً وسطرُه عاد إلى العمل، فالحالة تعود إلى التحضير.
        await this.repo.updateOrder(tx, scope, order.id, {
          status: 'preparing',
          readyAt: null,
        });
        leftReady = true;
      }
      // صندوق المزامنة (M4-4): الاسترجاعُ يدُ مطبخٍ أيضاً، وحدثُه يسافر مع
      // المعاملة — بالحالة التي عاد إليها الطلب.
      await this.recordOrderEvent(tx, scope, order.id);
    });

    const dto = await this.toOrderDto(
      scope,
      await this.mustFindOrder(scope, order.id),
    );
    const recalled = dto.lines.find((candidate) => candidate.id === line.id);
    emitLineEvent(
      this.realtime,
      order.id,
      [line.id],
      recalled === undefined ? [] : [recalled],
      scope,
    );
    if (leftReady) {
      emitOrderEvent(this.realtime, 'order.updated', dto, scope, {
        pos: true,
        kds: true,
        board: true,
      });
    }
    return dto;
  }

  // ------------------------------------------------------------------
  // المساعدات
  // ------------------------------------------------------------------

  /**
   * هويةُ شاشة المطبخ من جهازها (M2-17): الشاشة النشيطة في فرع هذه العقدة
   * وحدها تُجاب، وغيرُها — غائباً كان أو لفرعٍ آخر — رفضٌ واحد يخفي
   * المعرّفات كما في بقية القراءات.
   */
  async screenInfo(
    user: AuthUser,
    deviceId: string,
  ): Promise<KdsScreenInfoDto> {
    const scope = await this.resolveScope(user);
    const [row] = await this.db.db
      .select({
        id: kdsDevices.id,
        name: kdsDevices.name,
        stationId: kdsDevices.stationId,
      })
      .from(kdsDevices)
      .where(
        and(
          eq(kdsDevices.id, deviceId),
          eq(kdsDevices.tenantId, scope.tenantId),
          eq(kdsDevices.branchId, scope.branchId),
          isNull(kdsDevices.archivedAt),
        ),
      )
      .limit(1);
    if (row === undefined) {
      throw new AppError(
        ERROR_CODES.kdsDeviceUnknown,
        'The kitchen screen is not known here',
        {
          details: { deviceId },
        },
      );
    }
    return { id: row.id, name: row.name, stationId: row.stationId ?? null };
  }

  /**
   * يوجه حالة الطلب مع أسطره: أولُ عملٍ يعدّ الطلب، واكتمالُ الأسطر غير
   * الملغاة يجوزه بدالة المجال — فالحالة خلاصة الأسطر لا نقراتٌ مستقلة.
   */
  private async settleKitchenOrder(
    executor: Db,
    scope: OrderScope,
    row: OrderRow,
    lines: OrderLineRow[],
  ): Promise<{ prepared: boolean; readyFired: boolean }> {
    if (row.status !== 'pending' && row.status !== 'preparing') {
      return { prepared: false, readyFired: false };
    }
    const allReady = kitchenLinesAllReady(
      lines.map((line) => ({ status: line.lineStatus })),
    );
    let status = row.status;
    let prepared = false;
    let readyFired = false;

    if (status === 'pending' && (allReady || sawWork(lines))) {
      transitionOrder(status, 'prepare');
      status = 'preparing';
      await this.repo.updateOrder(executor, scope, row.id, {
        status: 'preparing',
      });
      prepared = true;
    }
    if (allReady && status === 'preparing') {
      transitionOrder('preparing', 'ready', { allKitchenLinesReady: true });
      await this.repo.updateOrder(executor, scope, row.id, {
        status: 'ready',
        readyAt: new Date(),
      });
      readyFired = true;
    }
    return { prepared, readyFired };
  }

  /** المطبخ يعمل على ما أُرسل وحده: سلة مؤجلة أو طلب منتهٍ لا تُمسّ أسطرُه. */
  private guardKitchenOrder(row: OrderRow): void {
    if (
      row.status !== 'pending' &&
      row.status !== 'preparing' &&
      row.status !== 'ready'
    ) {
      throw new AppError(
        ERROR_CODES.orderInvalidTransition,
        `No kitchen work on a ${row.status} order`,
        { details: { status: row.status, action: 'kds' } },
      );
    }
  }

  private async linesOf(
    executor: Db,
    orderId: string,
  ): Promise<OrderLineRow[]> {
    return (await this.repo.getOrderRelations(executor, orderId)).lines;
  }

  /** صندوق المزامنة (M4-4): حدثُ الطلب داخل معاملة اليد، بالحالة بعدها. */
  private async recordOrderEvent(
    executor: Db,
    scope: OrderScope,
    orderId: string,
  ): Promise<void> {
    const row = await this.repo.findOrderRow(executor, scope, orderId);
    if (row === undefined) {
      return;
    }
  }

  private async toOrderDto(
    scope: OrderScope,
    row: OrderRow,
    executor: Db = this.db.db,
  ): Promise<OrderDto> {
    const { lines, payments } = await this.repo.getOrderRelations(
      executor,
      row.id,
    );
    const toLine = (line: OrderLineRow): OrderLineDto => ({
      id: line.id,
      lineNo: line.lineNo,
      kind: line.kind,
      itemId: line.itemId,
      name: line.name,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      grossMinor: line.grossMinor,
      discountMinor: line.discountMinor,
      netMinor: line.netMinor,
      taxMinor: line.taxMinor,
      taxRateId: line.taxRateId,
      taxRateBp: line.taxRateBp,
      stationId: line.stationId,
      prepSeconds: line.prepSeconds,
      lineStatus: line.lineStatus,
      options: (line.options ?? []) as OrderLineOptionJson[],
      comboChoices: (line.comboChoices ?? []) as OrderLineComboChoiceJson[],
    });
    return {
      id: row.id,
      status: row.status,
      orderType: row.orderType,
      tableNumber: row.tableNumber,
      deliveryName: row.deliveryName,
      deliveryPhone: row.deliveryPhone,
      deliveryAddress: row.deliveryAddress,
      discount: (row.discount as OrderDiscountJson | null) ?? null,
      invoiceNumber: row.invoiceNumber,
      invoiceValue: row.invoiceValue,
      grossMinor: row.grossMinor,
      discountMinor: row.discountMinor,
      netMinor: row.netMinor,
      taxMinor: row.taxMinor,
      totalMinor: row.totalMinor,
      quantityTotal: row.quantityTotal,
      prepSecondsMax: row.prepSecondsMax,
      paymentStatus: row.paymentStatus,
      paidMinor: row.paidMinor,
      refundedMinor: row.refundedMinor,
      taxByRate: taxByRateSchema.parse(row.taxByRate ?? []),
      lines: lines.map(toLine),
      payments: payments.map((payment) => ({
        id: payment.id,
        tenderTypeId: payment.tenderTypeId,
        kind: payment.kind,
        amountMinor: payment.amountMinor,
        tenderedMinor: payment.tenderedMinor,
        changeMinor: payment.changeMinor,
        opensDrawer: payment.opensDrawer,
        reference: payment.reference,
        createdAt: payment.createdAt.toISOString(),
      })),
      sentAt: row.sentAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async mustFindOrder(
    scope: OrderScope,
    orderId: string,
    executor: Db = this.db.db,
  ): Promise<OrderRow> {
    const row = await this.repo.findOrderRow(executor, scope, orderId);
    if (row === undefined) {
      throw new AppError(
        ERROR_CODES.orderNotFound,
        'The order is not in this branch',
        {
          details: { orderId },
        },
      );
    }
    return row;
  }

  private async resolveScope(user: AuthUser): Promise<OrderScope> {
    if (user.branchId !== null) {
      return { tenantId: user.tenantId, branchId: user.branchId };
    }
    const [node] = await this.db.db
      .select({
        tenantId: nodeSettings.tenantId,
        branchId: nodeSettings.branchId,
      })
      .from(nodeSettings)
      .limit(1);
    if (node?.tenantId !== user.tenantId || node.branchId === null) {
      throw new AppError(
        ERROR_CODES.setupRequired,
        'No branch exists to cook in yet',
      );
    }
    return { tenantId: user.tenantId, branchId: node.branchId };
  }
}
