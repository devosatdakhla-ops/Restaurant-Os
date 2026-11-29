import { Inject, Injectable } from '@nestjs/common';
import {
  type Db,
  items,
  nodeSettings,
  type OrderDiscountJson,
  type OrderLineComboChoiceJson,
  type OrderLineOptionJson,
  orderLines,
  type OrderTaxRateSummaryJson,
  type RefundLineJson,
  refunds,
} from '@ros/db';
import { AUDIT_ACTIONS } from '@ros/shared/audit-actions';
import { AppError, ERROR_CODES } from '@ros/shared/errors';
import { transitionOrder } from '@ros/shared/order/order-state';
import {
  applyRefund,
  recordPayment,
  settledLedger,
  unpaidLedger,
} from '@ros/shared/order/payment-state';
import { priceCart } from '@ros/shared/pricing/engine';
import type { CartInput } from '@ros/shared/schemas/cart';
import { type BoardDto } from '@ros/shared/schemas/kds';
import {
  type CreateOrderInput,
  type ListOrdersQuery,
  type OrderDto,
  type OrderLineDto,
  type OrderListDto,
  type OrderPaymentDto,
  type OrderPaymentInput,
  type PayOrderInput,
  type QuoteDto,
  type QuoteLineDto,
  type RefundOrderInput,
  type SplitOrderInput,
  type SplitOrderResponseDto,
  type VoidOrderInput,
} from '@ros/shared/schemas/orders';
import { type OrderEventPayload } from '@ros/shared/schemas/sync';
import { asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';

import { DbContext } from '../../db/db-context.js';
import { ApprovalService } from '../audit/approval.service.js';
import { AuditService } from '../audit/audit.service.js';
import { type AuthUser } from '../auth/auth-user.js';
import { PrintingService } from '../printing/printing.service.js';
import {
  emitLineEvent,
  emitOrderEvent,
  stationsOfOrder,
} from '../realtime/order-events.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { ShiftsService } from '../shifts/shifts.service.js';
import {
  allocateInvoiceValue,
  dayOf,
  formatInvoiceNumber,
} from './numbering.js';
import {
  type OrderLineRow,
  type OrderRow,
  type OrderScope,
  OrdersRepository,
  type PaymentRow,
  type TenderRow,
} from './orders.repository.js';

/**
 * طلبات الكاشير (M2-4 وM2-5): المعاينة بلا صف، والبيع المدفوع برقمه في
 * معاملة واحدة، والسلة المؤجلة ودورة حياتها — الدفع الذي يرسل إلى المطبخ،
 * والإلغاء بموافقته وسببه، والتقسيم بلا فقد، والتسليم. الخادم يسعّر من
 * لقطة الفرع ولا يقبل مبلغاً من الواجهة، وكل قراءة محصورة بنطاق المستدعي.
 *
 * القواعد التي يحفظها:
 *
 * - **البيع يُدفع كاملاً.** `place` و`pay` يأخذان الدفعات التي تساوي
 *   الإجمالي المسعّر بالضبط — عدة طرق، ومجموع واحد — والدفتر يتحرك بدوال
 *   المجال (M2-1)، فالحالة المحفوظة ما تقوله الأرقام.
 * - **الرقم يولد داخل المعاملة.** تخصيص التسلسل وكتابة الطلب وأسطره
 *   ومدفوعاته معاملة واحدة؛ فشلٌ يعيد كل شيء، وتعارض رقم الفاتورة يعيد
 *   التخصيص داخلها لا أن يُظهر خطأ قاعدة بيانات.
 * - **إعادة الإرسال تجد البيع الأول.** المفتاح نفسه يجيب بالطلب الأول
 *   بلا أخ، والفحص داخل المعاملة والفهرس الفريد يسد السباق الذي قد يفوته.
 * - **الدفع يعيد التسعير.** السلة المؤجلة تُعاد سعّرتها من اللقطة الحالية
 *   عند دفعها (§5.9): ما تغير في المنيو ليلةً يظهر هنا، والنافد يرفض قبل
 *   أن يصل المطبخ — فلا يُدفع ثمن ما لا يُقدَّم.
 * - **ما بعد الإرسال بلا تعديل.** أسطر الطلب المرسل لا تُمس إلا بالإلغاء
 *   أو الاسترجاع: التقسيم سلةً مؤجلةً فقط، والإلغاء موافقته PINُ صاحب
 *   `orders.void` داخل معاملة الإجراء، وسطرُ حركته يحمل السبب والموافق.
 * - **الخصم بحد الفرع وموافقته.** نسبة فوق `discountMaxBp` تُرفض قبل أي
 *   تسعير، وكلُّ خصمٍ يصل الطلب موقّع برمز صاحب `orders.discount` داخل
 *   معاملة البيع نفسها — فيُكتب في سجل الحركات بموافقه (M2-15).
 */

const IDEMPOTENCY_CONSTRAINT = 'orders_branch_idempotency_key';
const INVOICE_CONSTRAINT = 'orders_tenant_invoice_key';
/** How many invoice-number collisions one place attempt may survive. */
const INVOICE_RETRIES = 3;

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

/** سطر جديد بلا هويته: كل ما تكتبه المعاملة قبل أن تسمي القاعدةُ الصف. */
type NewOrderLine = Omit<
  typeof orderLines.$inferInsert,
  'id' | 'tenantId' | 'branchId' | 'orderId'
>;

@Injectable()
export class OrdersService {
  constructor(
    @Inject(DbContext) private readonly db: DbContext,
    @Inject(OrdersRepository) private readonly repo: OrdersRepository,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RealtimeService) private readonly realtime: RealtimeService,
    @Inject(PrintingService) private readonly printing: PrintingService,
    @Inject(ShiftsService) private readonly shifts: ShiftsService,
  ) {}

  // ------------------------------------------------------------------
  // المعاينة
  // ------------------------------------------------------------------

  /**
   * يسعّر السلة على لقطة الفرع بلا حفظ: الجواب نفسه الذي سيلتقه الطلب
   * المحفوظ، فما يراه الكاشير هو ما سيحصّله.
   */
  async quote(user: AuthUser, cart: CartInput): Promise<QuoteDto> {
    const scope = await this.resolveScope(user);
    const snapshot = await this.repo.buildCatalogSnapshot(this.db.db, scope);
    return toQuoteDto(priceCart(cart, snapshot));
  }

  // ------------------------------------------------------------------
  // الإنشاء: place وpark
  // ------------------------------------------------------------------

  /**
   * ينشئ الطلب بوضعه: `place` يسعّر ويصادق الدفعات ويدخل الطلب وأسطره
   * ومدفوعاته ورقمه في معاملة واحدة؛ `park` يسعّر ويؤجل السلة بلا رقم
   * وبلا دفع. إعادة الإرسال بالمفتاح نفسه تجد الطلب الأول.
   */
  async place(
    user: AuthUser,
    input: CreateOrderInput,
  ): Promise<{ order: OrderDto; replayed: boolean }> {
    const scope = await this.resolveScope(user);

    // معاينةٌ أولى خارج المعاملة، فالسلة السيئة تُرفض قبل أن تُفتح
    // معاملة: المعاملة تعيش أقصر ما يمكن، والرفض لا يترك أثراً.
    const snapshot = await this.repo.buildCatalogSnapshot(this.db.db, scope);
    const priced = priceCart(input.cart, snapshot);

    if (input.mode === 'park') {
      const parked = await this.db.db.transaction(async (tx) => {
        const order = await this.repo.insertOrder(tx, scope, {
          status: 'parked',
          orderType: input.cart.orderType,
          tableNumber: input.cart.tableNumber ?? null,
          tableId: input.cart.tableId ?? null,
          deliveryName: input.cart.delivery?.name ?? null,
          deliveryPhone: input.cart.delivery?.phone ?? null,
          deliveryAddress: input.cart.delivery?.address ?? null,
          grossMinor: priced.grossMinor,
          discountMinor: priced.discountMinor,
          netMinor: priced.netMinor,
          taxMinor: priced.taxMinor,
          totalMinor: priced.totalMinor,
          discount: (input.cart.discount ?? null) as OrderDiscountJson | null,
          taxByRate: priced.taxByRate as OrderTaxRateSummaryJson[],
          quantityTotal: priced.quantityTotal,
          prepSecondsMax: priced.prepSecondsMax,
          createdBy: user.id,
        });
        await this.repo.insertLines(tx, scope, order.id, linesOf(priced));
        return order;
      });
      return { order: await this.readOrder(scope, parked.id), replayed: false };
    }

    // `place`: الدفعات قبل المعاملة — كل طريقة موجودة ونشطة، ومجموعها
    // الإجمالَي المسعّر حرفاً بحرف، والباقي حساب الخادم لا الواجهة.
    const tenderRows = await this.resolvePayments(
      scope,
      input.payments,
      priced.totalMinor,
    );

    // ورديةُ الجهاز تُقرأ قبل المعاملة: فرعٌ مشترطٌ بالوردية يرفض البيعَ
    // قبل أن يفتح معاملة، وما سوى ذلك يبيع بطابعها أو بلا طابع.
    const shiftId = await this.shifts.resolveSellingShift(
      this.db.db,
      scope,
      user,
    );

    const context = await this.repo.getBranchContext(this.db.db, scope);
    if (
      input.cart.discount?.kind === 'percent' &&
      input.cart.discount.percentBp > context.discountMaxBp
    ) {
      throw new AppError(
        ERROR_CODES.orderDiscountInvalid,
        'The discount passes the limit the branch settings set',
        {
          details: {
            percentBp: input.cart.discount.percentBp,
            discountMaxBp: context.discountMaxBp,
          },
        },
      );
    }

    const day = dayOf(new Date());
    const placed = await this.db.db.transaction(
      async (tx): Promise<{ id: string; replayed: boolean }> => {
        // مفتاح التكرار يُفحص داخل المعاملة: إعادة إرسال تجد الطلب الأول.
        if (input.idempotencyKey !== undefined) {
          const existing = await this.repo.findIdempotentOrderRow(
            tx,
            scope,
            input.idempotencyKey,
          );
          if (existing !== undefined) {
            return { id: existing.id, replayed: true };
          }
        }

        // موافقة الخصم داخل معاملة البيع نفسها: رمز صاحب `orders.discount`
        // يسمّي الموافق، وفشلُه يرفض البيع كله قبل أن يولد رقم فاتورة.
        // إعادةُ الإرسال (المفتاح المعيد) غادرت قبل هنا فلا موافقة ثانية.
        const discountJson = (input.cart.discount ??
          null) as OrderDiscountJson | null;
        const approval =
          discountJson === null
            ? undefined
            : await this.approvals.approve(
                {
                  pin: input.approval?.pin,
                  permission: 'orders.discount',
                  tenantId: user.tenantId,
                },
                tx,
              );

        // الدفعات تتحرك على الدفتر بالدوال النقية (M2-1)، فالحالة المحفوظة
        // هي ما تقوله الأرقام لا ما أعلنه أحد.
        // إجماليٌ صفر (خصمُ المئة) بيعٌ مكتمل التحصيل بلا دفعة، لا unpaid.
        let ledger =
          priced.totalMinor === 0
            ? settledLedger(0)
            : unpaidLedger(priced.totalMinor);
        for (const { payment } of tenderRows) {
          ledger = recordPayment(ledger, payment.amountMinor);
        }

        let order: OrderRow | undefined;
        // تعارض رقم الفاتورة يعيد التخصيص من التسلسل ذاته داخل المعاملة،
        // وتعارض مفتاح التكرار (السباق الذي فاته الفحص) يجيب بالطلب الأول
        // — فلا يصل خطأ قاعدة البيانات إلى الواجهة ولا يولد بيعٌ توأم.
        for (let attempt = 0; attempt < INVOICE_RETRIES; attempt += 1) {
          const value = await allocateInvoiceValue(tx, scope, day);
          const invoiceNumber = formatInvoiceNumber(
            context.invoiceNumberTemplate,
            context.branchCode,
            day,
            value,
          );
          try {
            order = await this.repo.insertOrder(tx, scope, {
              status: 'pending',
              orderType: input.cart.orderType,
              tableNumber: input.cart.tableNumber ?? null,
              deliveryName: input.cart.delivery?.name ?? null,
              deliveryPhone: input.cart.delivery?.phone ?? null,
              deliveryAddress: input.cart.delivery?.address ?? null,
              invoiceNumber,
              invoiceValue: value,
              grossMinor: priced.grossMinor,
              discountMinor: priced.discountMinor,
              netMinor: priced.netMinor,
              taxMinor: priced.taxMinor,
              totalMinor: priced.totalMinor,
              discount: discountJson,
              taxByRate: priced.taxByRate as OrderTaxRateSummaryJson[],
              quantityTotal: priced.quantityTotal,
              prepSecondsMax: priced.prepSecondsMax,
              paymentStatus: ledger.status,
              paidMinor: ledger.paidMinor,
              refundedMinor: ledger.refundedMinor,
              idempotencyKey: input.idempotencyKey ?? null,
              createdBy: user.id,
              sentAt: new Date(),
              shiftId,
            });
            break;
          } catch (error) {
            if (this.repo.isUniqueViolation(error, IDEMPOTENCY_CONSTRAINT)) {
              const winner = await this.repo.findIdempotentOrderRow(
                tx,
                scope,
                input.idempotencyKey ?? '',
              );
              if (winner === undefined) {
                throw error;
              }
              return { id: winner.id, replayed: true };
            }
            if (
              !this.repo.isUniqueViolation(error, INVOICE_CONSTRAINT) ||
              attempt === INVOICE_RETRIES - 1
            ) {
              throw error;
            }
          }
        }
        if (order === undefined) {
          throw new Error('The order insert did not answer a row');
        }

        await this.repo.insertLines(tx, scope, order.id, linesOf(priced));
        await this.repo.insertPayments(
          tx,
          scope,
          order.id,
          tenderRows.map(({ payment, tender }) => ({
            tenderTypeId: payment.tenderTypeId,
            kind: tender.kind,
            amountMinor: payment.amountMinor,
            // ما سلّمه العميل نقدياً والباقي خلاصه، لا أكثر ولا أقل.
            tenderedMinor: payment.tenderedMinor ?? null,
            changeMinor:
              payment.tenderedMinor === undefined
                ? null
                : payment.tenderedMinor - payment.amountMinor,
            opensDrawer: tender.opensDrawer,
            reference: payment.reference ?? null,
            shiftId,
          })),
        );

        // الخصم الموقّع سطرٌ في سجل الحركات داخل المعاملة ذاتها: فشلٌ لاحق
        // يمحوه مع البيع، ونجاحُه يثبت من مَن وافق.
        if (approval !== undefined) {
          await this.audit.log(
            {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              actorUserId: user.id,
              approverUserId: approval.approverUserId,
              action: AUDIT_ACTIONS.ordersDiscounted,
              entityType: 'order',
              entityId: order.id,
              diff: { before: { discount: null }, after: discountJson },
            },
            tx,
          );
        }

        // صندوق المزامنة (M4-4): حدثُ البيع في معاملة البيع نفسها، بحالته
        // كاملةً كما وُلدت — فشلٌ لاحق يمحوه مع البيع، والسحابة لا ترى إلا
        // ما ثبت.
        return { id: order.id, replayed: false };
      },
    );

    const order = await this.readOrder(scope, placed.id);
    // الإرسال إلى المطبخ بثٌّ بعد التثبيت: المعاملة منتهية، وإعادةُ الإرسال
    // (المفتاح المعيد) لا تُبثّ شيئاً — البيع الأول بثّ ما له.
    if (!placed.replayed) {
      emitOrderEvent(this.realtime, 'order.created', order, scope, {
        pos: true,
        kds: true,
        board: false,
      });
      // الفاتورة مهمةٌ دائمة تتبع البيع: تُدخل بعد التثبيت، وغيابُ الطابعة
      // شأنُ العامل لا شأنُ البيع.
      await this.printing.enqueueForOrder(scope, order.id);
    }
    return { order, replayed: placed.replayed };
  }

  // ------------------------------------------------------------------
  // دورة الحياة: الدفع والإلغاء والتقسيم والتسليم (M2-5)
  // ------------------------------------------------------------------

  /**
   * يدفع السلة المؤجلة ويرسلها إلى المطبخ: يعيد تسعيرها من اللقطة الحالية
   * (فالنافد والأسعارُ الليلة ترفض أو تعدل قبل أن يبدأ شيء)، ثم في معاملة
   * واحدة يخصص رقم الفاتورة ويحدّث الطلب وأسطره ويكتب مدفوعاته. والحالة
   * تتحرك بدالة المجال، فدفعُ ما ليس مؤجلاً رفضٌ معروف.
   */
  async pay(
    user: AuthUser,
    orderId: string,
    input: PayOrderInput,
  ): Promise<OrderDto> {
    const scope = await this.resolveScope(user);
    const row = await this.mustFindOrder(scope, orderId);

    // الدفع هو `place` على السلة المؤجلة: ما ليس parked يرفض بثابته.
    transitionOrder(row.status, 'place');

    const relations = await this.repo.getOrderRelations(this.db.db, orderId);
    const cart = cartFromStored(row, relations.lines);
    const snapshot = await this.repo.buildCatalogSnapshot(this.db.db, scope);
    const priced = priceCart(cart, snapshot);
    const tenderRows = await this.resolvePayments(
      scope,
      input.payments,
      priced.totalMinor,
    );
    // حدّ الخصم يُفحص عند البيع لا عند التأجيل: السلة رُفظت وانتظرت موافقتها.
    const context = await this.repo.getBranchContext(this.db.db, scope);
    const discount = row.discount as OrderDiscountJson | null;
    if (
      discount?.kind === 'percent' &&
      discount.percentBp > context.discountMaxBp
    ) {
      throw new AppError(
        ERROR_CODES.orderDiscountInvalid,
        'The discount passes the limit the branch settings set',
        {
          details: {
            percentBp: discount.percentBp,
            discountMaxBp: context.discountMaxBp,
          },
        },
      );
    }

    const day = dayOf(new Date());
    // ورديةُ الجهاز لحظة البيع: القاعدةُ تُقرأ قبل المعاملة، والطابعُ يسافر
    // إلى الطلب ودفعاته معاً.
    const shiftId = await this.shifts.resolveSellingShift(
      this.db.db,
      scope,
      user,
    );
    await this.db.db.transaction(async (tx) => {
      // خصمُ السلة المؤجلة ينتظر موافقته لحظة البيع (M2-5): رمز صاحب
      // `orders.discount` داخل المعاملة ذاتها، وفشلُه يرفض الدفع كله.
      const approval =
        row.discount === null
          ? undefined
          : await this.approvals.approve(
              {
                pin: input.approval?.pin,
                permission: 'orders.discount',
                tenantId: user.tenantId,
              },
              tx,
            );

      // الدفعات تتحرك على الدفتر بالدوال النقية داخل المعاملة.
      let ledger =
        priced.totalMinor === 0
          ? settledLedger(0)
          : unpaidLedger(priced.totalMinor);
      for (const { payment } of tenderRows) {
        ledger = recordPayment(ledger, payment.amountMinor);
      }

      // رقم الفاتورة يولد هنا حيث وُلد الطلب فعلاً: تعارضه يعيد التخصيص
      // داخل المعاملة ذاتها كما فعل الإنشاء.
      for (let attempt = 0; attempt < INVOICE_RETRIES; attempt += 1) {
        const value = await allocateInvoiceValue(tx, scope, day);
        try {
          await this.repo.updateOrder(tx, scope, orderId, {
            invoiceNumber: formatInvoiceNumber(
              context.invoiceNumberTemplate,
              context.branchCode,
              day,
              value,
            ),
            invoiceValue: value,
            status: 'pending',
            sentAt: new Date(),
            grossMinor: priced.grossMinor,
            discountMinor: priced.discountMinor,
            netMinor: priced.netMinor,
            taxMinor: priced.taxMinor,
            totalMinor: priced.totalMinor,
            taxByRate: priced.taxByRate as OrderTaxRateSummaryJson[],
            quantityTotal: priced.quantityTotal,
            prepSecondsMax: priced.prepSecondsMax,
            paymentStatus: ledger.status,
            paidMinor: ledger.paidMinor,
            refundedMinor: ledger.refundedMinor,
            shiftId,
          });
          break;
        } catch (error) {
          if (
            !this.repo.isUniqueViolation(error, INVOICE_CONSTRAINT) ||
            attempt === INVOICE_RETRIES - 1
          ) {
            throw error;
          }
        }
      }

      // الأسطر تُستبدل بأسطر التسعير الحالي: هذا هو لحظة الإرسال، وما قبله
      // معاينةٌ مؤجلة انتهت أمرها.
      await this.repo.deleteLines(
        tx,
        relations.lines.map((line) => line.id),
      );
      await this.repo.insertLines(tx, scope, orderId, linesOf(priced));
      await this.repo.insertPayments(
        tx,
        scope,
        orderId,
        tenderRows.map(({ payment, tender }) => ({
          tenderTypeId: payment.tenderTypeId,
          kind: tender.kind,
          amountMinor: payment.amountMinor,
          tenderedMinor: payment.tenderedMinor ?? null,
          changeMinor:
            payment.tenderedMinor === undefined
              ? null
              : payment.tenderedMinor - payment.amountMinor,
          opensDrawer: tender.opensDrawer,
          reference: payment.reference ?? null,
          shiftId,
        })),
      );

      // والخصم الموقّع هنا سطرُ حركته داخل المعاملة نفسها، كما في البيع.
      if (approval !== undefined) {
        await this.audit.log(
          {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            actorUserId: user.id,
            approverUserId: approval.approverUserId,
            action: AUDIT_ACTIONS.ordersDiscounted,
            entityType: 'order',
            entityId: orderId,
            diff: { before: { discount: null }, after: row.discount },
          },
          tx,
        );
      }

      // صندوق المزامنة (M4-4): حدثُ الدفع في معاملته، بالحالة بعد الرقم
      // والأسطر والمدفوعات — لقطةُ البيع كما أرسل.
    });

    const paid = await this.readOrder(scope, orderId);
    // الدفع أرسل الطلب إلى المطبخ: بثُ الإنشاء نفسه، إلى عدّ لا عدّته،
    // ومعه مهمةُ فاتورته الدائمة.
    emitOrderEvent(this.realtime, 'order.created', paid, scope, {
      pos: true,
      kds: true,
      board: false,
    });
    await this.printing.enqueueForOrder(scope, orderId);
    return paid;
  }

  /**
   * يلغي الطلب بموافقة وسبب: الموافقة داخل معاملة الإجراء برمز صاحب
   * `orders.void`، والمدفوع يُعاد بسطر استرجاع والدفتر يتحرك بدالة المجال،
   * وسطر الحركة يكتب في المعاملة نفسها — فشلٌ يترك لا شيء.
   */
  async void(
    user: AuthUser,
    orderId: string,
    input: VoidOrderInput,
  ): Promise<OrderDto> {
    const scope = await this.resolveScope(user);

    await this.db.db.transaction(async (tx) => {
      const row = await this.mustFindOrder(scope, orderId, tx);
      const relations = await this.repo.getOrderRelations(tx, orderId);

      // الإلغاء من كل ما قبل التسليم، ومن التسليم ذاته: ما سلّم أو أُلغي
      // دورته انتهت، والاسترجاع طريقُ دفعه لا حالةُ إلغائه.
      transitionOrder(row.status, 'void');

      const approval = await this.approvals.approve(
        {
          pin: input.approval.pin,
          permission: 'orders.void',
          tenantId: user.tenantId,
        },
        tx,
      );

      // ما دُفع يُعاد: الدفتر يتحرك بدالة المجال، وسطر الاسترجاع يحمل السبب
      // والموافق، وطلبٌ لم يُدفع فيه شيء لا يكتب استرجاعاً.
      let ledger = {
        status: row.paymentStatus,
        paidMinor: row.paidMinor,
        refundedMinor: row.refundedMinor,
        totalMinor: row.totalMinor,
      };
      // الباقي المسترجَع لا المدفوعُ كلُّه: طلبٌ استُرجع منه جزءٌ سابقاً
      // يلغى بما تبقى قابلاً للاسترجاع، وإلا صادف `refund_exceeds_paid`.
      const refundableMinor = row.paidMinor - row.refundedMinor;
      if (refundableMinor > 0) {
        ledger = applyRefund(ledger, refundableMinor);
        // طابعُ الوردية والطريقة كما الاسترجاع (M3-2): إلغاءُ طلبٍ بدفعةٍ
        // واحدةٍ يعود نقوده على دفعته، وما عداه بلا اسمٍ.
        const refundPayment =
          relations.payments.length === 1
            ? (relations.payments[0] ?? null)
            : null;
        await this.repo.insertRefund(tx, scope, {
          orderId,
          paymentId: refundPayment?.id ?? null,
          kind: refundPayment?.kind ?? null,
          shiftId: await this.shifts.openShiftIdOf(tx, scope, user.deviceId),
          amountMinor: refundableMinor,
          reason: input.reason,
          approverId: approval.approverUserId,
          lines: null,
          createdBy: user.id,
        });
      }

      await this.repo.updateOrder(tx, scope, orderId, {
        status: 'voided',
        voidedAt: new Date(),
        voidReason: input.reason,
        paymentStatus: ledger.status,
        refundedMinor: ledger.refundedMinor,
      });

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          approverUserId: approval.approverUserId,
          action: AUDIT_ACTIONS.ordersVoided,
          entityType: 'order',
          entityId: orderId,
          reason: input.reason,
          diff: {
            before: {
              status: row.status,
              paidMinor: row.paidMinor,
              refundedMinor: row.refundedMinor,
            },
            after: { status: 'voided', refundedMinor: ledger.refundedMinor },
          },
        },
        tx,
      );

      // صندوق المزامنة (M4-4): حدثُ الإلغاء في معاملته، بحالته بعد الاسترجاع
      // والحالة — لقطةٌ كاملةً تحمل السحابةَ إلى نفس الكلمات.
    });

    const voided = await this.readOrder(scope, orderId);
    emitOrderEvent(this.realtime, 'order.voided', voided, scope, {
      pos: true,
      kds: true,
      board: true,
    });
    return voided;
  }

  /**
   * يسترجع من الطلب: كلياً بما بقي مدفوعاً، أو بأسطرٍ مسمّاة كلٌّ بما بقي
   * له من نصيبه، أو بمبلغٍ مسمّى. الموافقة داخل معاملة الإجراء برمز صاحب
   * `orders.refund`، والدفتر يتحرك بدالة المجال فلا استرجاع فوق المدفوع،
   * وسطر الحركة يكتب في المعاملة نفسها — فشلٌ يترك لا شيء.
   */
  async refund(
    user: AuthUser,
    orderId: string,
    input: RefundOrderInput,
  ): Promise<OrderDto> {
    const scope = await this.resolveScope(user);
    // نطاق الأسطر يخرج من المعاملة ليبثّ حدثَ سطره بعد التثبيت. الحاوية
    // كائنٌ لا متغير: تضييقُ الأنواع لا يعبُر الإسنادَ داخل الإغلاق.
    const refundScope: { lines: RefundLineJson[] | null } = { lines: null };

    await this.db.db.transaction(async (tx) => {
      const row = await this.mustFindOrder(scope, orderId, tx);
      const relations = await this.repo.getOrderRelations(tx, orderId);

      // المبلغ ونطاقه: الكلي ما بقي، والأسطر كلٌّ بما بقي له من نصيبه —
      // والنصيب محسوب من أسطر الاسترجاع التي سبقت، لا من ظنّ أحد.
      let amount: number;
      let lineScope: RefundLineJson[] | null = null;
      if (input.mode === 'amount') {
        amount = input.amountMinor;
      } else if (input.mode === 'full') {
        amount = row.paidMinor - row.refundedMinor;
      } else {
        const ids = new Set(input.lineIds);
        if (ids.size !== input.lineIds.length) {
          throw new AppError(
            ERROR_CODES.validationFailed,
            'The same line twice in one refund',
            {
              details: { lineIds: input.lineIds },
            },
          );
        }
        const refundedOnLine = new Map<string, number>();
        for (const past of await this.repo.listOrderRefunds(tx, orderId)) {
          for (const part of past.lines ?? []) {
            refundedOnLine.set(
              part.orderLineId,
              (refundedOnLine.get(part.orderLineId) ?? 0) + part.amountMinor,
            );
          }
        }
        lineScope = [];
        for (const lineId of input.lineIds) {
          const line = relations.lines.find((row_) => row_.id === lineId);
          if (line === undefined) {
            throw new AppError(
              ERROR_CODES.validationFailed,
              'A line of the refund is not on this order',
              {
                details: { lineIds: input.lineIds },
              },
            );
          }
          const refundable =
            line.netMinor + line.taxMinor - (refundedOnLine.get(lineId) ?? 0);
          if (refundable <= 0) {
            throw new AppError(
              ERROR_CODES.validationFailed,
              'The line has nothing left to refund',
              { details: { orderLineId: lineId } },
            );
          }
          lineScope.push({ orderLineId: lineId, amountMinor: refundable });
        }
        amount = lineScope.reduce((sum, part) => sum + part.amountMinor, 0);
        refundScope.lines = lineScope;
      }
      if (amount <= 0) {
        // ما دُفع هنا لا شيء: رفضُ بثابت المجال، لا برمز صياغة الجسم.
        if (row.paidMinor <= 0) {
          throw new AppError(
            ERROR_CODES.orderRefundWithoutPayment,
            'A refund follows a payment, and nothing was paid',
            { details: { paidMinor: row.paidMinor } },
          );
        }
        throw new AppError(
          ERROR_CODES.validationFailed,
          'Nothing is left to refund',
          {
            details: {
              paidMinor: row.paidMinor,
              refundedMinor: row.refundedMinor,
            },
          },
        );
      }

      const approval = await this.approvals.approve(
        {
          pin: input.approval.pin,
          permission: 'orders.refund',
          tenantId: user.tenantId,
        },
        tx,
      );

      // الدفتر حكم القيود: بلا دفع لا استرجاع، وفوق المدفوع لا استرجاع —
      // والحالة المحفوظة خلاصة الأرقام لا ما أعلنها أحد.
      const ledger = applyRefund(
        {
          status: row.paymentStatus,
          paidMinor: row.paidMinor,
          refundedMinor: row.refundedMinor,
          totalMinor: row.totalMinor,
        },
        amount,
      );

      // الدفعةُ التي عاد عليها المال: طلبُ بدفعةٍ واحدةٍ يسميها، وما عداه
      // يعود بلا اسمٍ فلا يُختلقُ توزيعٌ لم يقرره أحد.
      const refundPayment =
        relations.payments.length === 1
          ? (relations.payments[0] ?? null)
          : null;

      await this.repo.insertRefund(tx, scope, {
        orderId,
        // طابعُ الوردية والطريقة (M3-2): الاسترجاعُ على طلبٍ بدفعةٍ واحدة
        // يعود على تلك الدفعة فيعرف التقريرُ أي درجٍ خرج منه المال، وما
        // تعدّت طرقه يعود بلا اسمٍ فيقرأه تقريرُ التعديلات كاملاً.
        paymentId: refundPayment?.id ?? null,
        kind: refundPayment?.kind ?? null,
        shiftId: await this.shifts.openShiftIdOf(tx, scope, user.deviceId),
        amountMinor: amount,
        reason: input.reason,
        approverId: approval.approverUserId,
        lines: lineScope,
        createdBy: user.id,
      });
      await this.repo.updateOrder(tx, scope, orderId, {
        paymentStatus: ledger.status,
        refundedMinor: ledger.refundedMinor,
      });

      await this.audit.log(
        {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          actorUserId: user.id,
          approverUserId: approval.approverUserId,
          action: AUDIT_ACTIONS.ordersRefunded,
          entityType: 'order',
          entityId: orderId,
          reason: input.reason,
          diff: {
            before: {
              refundedMinor: row.refundedMinor,
              paymentStatus: row.paymentStatus,
            },
            after: {
              amountMinor: amount,
              refundedMinor: ledger.refundedMinor,
              paymentStatus: ledger.status,
              lines: lineScope,
            },
          },
        },
        tx,
      );

      // صندوق المزامنة (M4-4): حدثُ الاسترجاع في معاملته — إصدارٌ أحدث من
      // الطلب نفسه، فالتغييرُ اللاحق لا يغطّيه إصدارٌ أقدم على السحابة.
    });

    const refunded = await this.readOrder(scope, orderId);
    emitOrderEvent(this.realtime, 'order.updated', refunded, scope, {
      pos: true,
      kds: true,
      board: true,
    });
    const refundedLines = refundScope.lines;
    if (refundedLines !== null) {
      // استرجاعُ الأسطر يصل المطبخ والكاشير بسطره: محطاتُه هي غرفُه.
      const lineIds = refundedLines.map((part) => part.orderLineId);
      const lines = refunded.lines.filter((line) => lineIds.includes(line.id));
      emitLineEvent(this.realtime, refunded.id, lineIds, lines, scope);
    }
    return refunded;
  }

  /**
   * ينقل أسطر السلة المؤجلة إلى سلة مؤجلة جديدة بلا فقد ولا تكرار: مجموع
   * الحقيبتين هو السلة الأصلية حرفاً بحرف، وأسطر الجديدة بترقيمها من واحد،
   * وخصم النسبة يسري على الفصلتين، وخصم المبلغ أُكل على الأسطر فلا يتكرر.
   * وما أُرسل إلى المطبخ لا يُقسم — التعديل بعد الإرسال إلغاءٌ أو استرجاع.
   */
  async split(
    user: AuthUser,
    orderId: string,
    input: SplitOrderInput,
  ): Promise<SplitOrderResponseDto> {
    const scope = await this.resolveScope(user);
    const row = await this.mustFindOrder(scope, orderId);
    if (row.status !== 'parked') {
      throw new AppError(
        ERROR_CODES.orderInvalidTransition,
        'Only a parked cart can be split; a sent order is voided or refunded, never edited',
        { details: { status: row.status, action: 'split' } },
      );
    }

    const ids = new Set(input.lineIds);
    if (ids.size !== input.lineIds.length) {
      throw new AppError(
        ERROR_CODES.validationFailed,
        'The same line twice in one split',
        {
          details: { lineIds: input.lineIds },
        },
      );
    }
    const relations = await this.repo.getOrderRelations(this.db.db, orderId);
    const moving = relations.lines.filter((line) => ids.has(line.id));
    if (moving.length !== input.lineIds.length) {
      throw new AppError(
        ERROR_CODES.validationFailed,
        'A line of the split is not on this cart',
        {
          details: { lineIds: input.lineIds },
        },
      );
    }
    if (moving.length === relations.lines.length) {
      throw new AppError(
        ERROR_CODES.validationFailed,
        'The split must leave a line on the source cart',
        { details: { lineIds: input.lineIds } },
      );
    }

    const remaining = relations.lines.filter((line) => !ids.has(line.id));
    // خصم النسبة قرارٌ للجلسة يسري على الفصلتين؛ وخصم المبلغ وزَّع على
    // الأسطر وقت سعيرته فحصصُه تسافر مع أسطرها ولا يُعاد حمله.
    const carriedDiscount: OrderDiscountJson | null =
      row.discount !== null &&
      (row.discount as OrderDiscountJson).kind === 'percent'
        ? (row.discount as OrderDiscountJson)
        : null;
    const sourceDiscount: OrderDiscountJson | null = carriedDiscount;

    const created = await this.db.db.transaction(async (tx) => {
      const movingTotals = totalsOf(moving);
      const newOrder = await this.repo.insertOrder(tx, scope, {
        status: 'parked',
        orderType: row.orderType,
        tableNumber: row.tableNumber,
        deliveryName: row.deliveryName,
        deliveryPhone: row.deliveryPhone,
        deliveryAddress: row.deliveryAddress,
        grossMinor: movingTotals.grossMinor,
        discountMinor: movingTotals.discountMinor,
        netMinor: movingTotals.netMinor,
        taxMinor: movingTotals.taxMinor,
        totalMinor: movingTotals.totalMinor,
        discount: carriedDiscount,
        quantityTotal: moving.reduce((sum, line) => sum + line.quantity, 0),
        prepSecondsMax: moving.reduce(
          (max, line) => Math.max(max, line.prepSeconds),
          0,
        ),
        createdBy: user.id,
      });
      await this.repo.insertLines(
        tx,
        scope,
        newOrder.id,
        moving.map((line, index) => ({
          lineNo: index + 1,
          kind: line.kind,
          itemId: line.itemId,
          name: line.name,
          quantity: line.quantity,
          unitPriceMinor: line.unitPriceMinor,
          options: line.options as OrderLineOptionJson[],
          comboChoices: line.comboChoices as OrderLineComboChoiceJson[],
          grossMinor: line.grossMinor,
          discountMinor: line.discountMinor,
          netMinor: line.netMinor,
          taxMinor: line.taxMinor,
          taxRateId: line.taxRateId,
          taxRateBp: line.taxRateBp,
          stationId: line.stationId,
          prepSeconds: line.prepSeconds,
          lineStatus: line.lineStatus,
        })),
      );

      await this.repo.deleteLines(
        tx,
        moving.map((line) => line.id),
      );
      const remainingTotals = totalsOf(remaining);
      await this.repo.updateOrder(tx, scope, orderId, {
        grossMinor: remainingTotals.grossMinor,
        discountMinor: remainingTotals.discountMinor,
        netMinor: remainingTotals.netMinor,
        taxMinor: remainingTotals.taxMinor,
        totalMinor: remainingTotals.totalMinor,
        discount: sourceDiscount,
        quantityTotal: remaining.reduce((sum, line) => sum + line.quantity, 0),
        prepSecondsMax: remaining.reduce(
          (max, line) => Math.max(max, line.prepSeconds),
          0,
        ),
      });

      return newOrder;
    });

    const response = {
      source: await this.readOrder(scope, orderId),
      created: await this.readOrder(scope, created.id),
    };
    // التقسيم شأنُ سلتين مؤجلتين: شأنُ الكاشير وحده، فبثُّه غرفةَ الـPOS
    // وحدها — المطبخ والنداء لا يريان سلةً لم تُرسل.
    emitOrderEvent(this.realtime, 'order.updated', response.source, scope, {
      pos: true,
      kds: false,
      board: false,
    });
    emitOrderEvent(this.realtime, 'order.updated', response.created, scope, {
      pos: true,
      kds: false,
      board: false,
    });
    return response;
  }

  /** يسلم الطلب إلى الزبون: من الجهوز فقط، فالحالة حاكمة لا المنادي. */
  async complete(user: AuthUser, orderId: string): Promise<OrderDto> {
    const scope = await this.resolveScope(user);
    const row = await this.mustFindOrder(scope, orderId);

    // الدالة النقية ترفض ما ليس ready بثابت الانتقال الثابت.
    transitionOrder(row.status, 'complete');

    await this.db.db.transaction(async (tx) => {
      await this.repo.updateOrder(tx, scope, orderId, {
        status: 'completed',
        completedAt: new Date(),
      });
    });
    const completed = await this.readOrder(scope, orderId);
    emitOrderEvent(this.realtime, 'order.updated', completed, scope, {
      pos: true,
      kds: true,
      board: true,
    });
    return completed;
  }

  // ------------------------------------------------------------------
  // القراءة
  // ------------------------------------------------------------------

  async getOrder(user: AuthUser, orderId: string): Promise<OrderDto> {
    const scope = await this.resolveScope(user);
    return this.readOrder(scope, orderId);
  }

  async listOrders(
    user: AuthUser,
    query: ListOrdersQuery,
  ): Promise<OrderListDto> {
    const scope = await this.resolveScope(user);
    const rows = await this.repo.listOrderRows(this.db.db, scope, {
      activeOnly: false,
      limit: query.limit,
    });
    return Promise.all(rows.map((row) => this.toOrderDto(this.db.db, row)));
  }

  async listActiveOrders(
    user: AuthUser,
    query: ListOrdersQuery,
  ): Promise<OrderListDto> {
    const scope = await this.resolveScope(user);
    const rows = await this.repo.listOrderRows(this.db.db, scope, {
      activeOnly: true,
      limit: query.limit,
    });
    return Promise.all(rows.map((row) => this.toOrderDto(this.db.db, row)));
  }

  /**
   * طابور المطبخ (M2-7): ما أُرسل ولم يُسلَّم، الأقدم أولاً، محصوراً بعدد.
   * ومحطةٌ مسمّاة لا ترى إلا ما يلمسها: سطرٌ عليها، أو خيارُ سطر أو بديلُ
   * وجبتها على عدّتها — فلا يصل طلبٌ إلا إلى محطاته المعنية.
   */
  async listKitchenOrders(
    user: AuthUser,
    stationId: string,
  ): Promise<OrderListDto> {
    const scope = await this.resolveScope(user);
    const rows = await this.repo.listKitchenOrderRows(this.db.db, scope, {
      limit: 100,
    });
    const orders = await Promise.all(
      rows.map((row) => this.toOrderDto(this.db.db, row)),
    );
    if (stationId === 'all') {
      return orders;
    }
    return orders.filter((order) => stationsOfOrder(order).includes(stationId));
  }

  /** شاشة النداء (M2-7): أرقام الجاهزين، وعدد من قيد التحضير. */
  async boardOfBranch(user: AuthUser): Promise<BoardDto> {
    const scope = await this.resolveScope(user);
    const { ready, preparingCount } = await this.repo.boardOfBranch(
      this.db.db,
      scope,
    );
    return {
      ready: ready.map((row) => ({
        orderId: row.id,
        invoiceNumber: row.invoiceNumber,
        invoiceValue: row.invoiceValue,
      })),
      preparingCount,
    };
  }

  // ------------------------------------------------------------------
  // المساعدات
  // ------------------------------------------------------------------

  private async readOrder(
    scope: OrderScope,
    orderId: string,
  ): Promise<OrderDto> {
    const row = await this.mustFindOrder(scope, orderId);
    return this.toOrderDto(this.db.db, row);
  }

  /** يقرأ صف الطلب في نطاق المستدعي، أو يرفض بالرمز الذي يخفي الغائب والغريب. */
  private async mustFindOrder(
    scope: OrderScope,
    orderId: string,
    executor: Db = this.db.db,
  ): Promise<OrderRow> {
    const row = await this.repo.findOrderRow(executor, scope, orderId);
    if (row === undefined) {
      // غائباً كان أو لعُطل أخرى: الإجابة واحدة، فالمعرفات تبقى خاصة.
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

  /**
   * يصادق الدفعات قبل أي كتابة: كل طريقة موجودة ونشطة، والنقدي وحده يحمل
   * ما سلّمه العميل، ومجموع الدفعات يساوي الإجمالي المسعّر حرفاً بحرف —
   * فالبيع المدفوع مرةً واحدة، والزيادة رفض لا بقشيش.
   */
  private async resolvePayments(
    scope: OrderScope,
    payments: OrderPaymentInput[],
    totalMinor: number,
  ): Promise<Array<{ payment: OrderPaymentInput; tender: TenderRow }>> {
    const tenderRows = await Promise.all(
      payments.map(async (payment) => {
        const tender = await this.repo.getTender(
          this.db.db,
          scope,
          payment.tenderTypeId,
        );
        if (tender === undefined) {
          throw new AppError(
            ERROR_CODES.orderTenderUnknown,
            'The branch does not hold this tender',
            {
              details: { tenderTypeId: payment.tenderTypeId },
            },
          );
        }
        if (tender.archivedAt !== null) {
          throw new AppError(
            ERROR_CODES.orderTenderArchived,
            'A tender the branch retired cannot take a payment',
            { details: { tenderTypeId: payment.tenderTypeId } },
          );
        }
        if (tender.kind !== 'cash' && payment.tenderedMinor !== undefined) {
          throw new AppError(
            ERROR_CODES.validationFailed,
            'Only a cash payment records what the customer handed over',
            { details: { tenderTypeId: payment.tenderTypeId } },
          );
        }
        return { payment, tender };
      }),
    );
    const paidSum = payments.reduce(
      (sum, payment) => sum + payment.amountMinor,
      0,
    );
    // الإجمالي المسعّر هو الحكم، لا طول المصفوفة: مصفوفةٌ فارغة على طلبٍ
    // بإجماليٍ موجب بيعٌ غير مدفوع يدخل المطبخ — مرفوض كما الناقص. أما
    // خصمُ المئة بالمئة (إجماليٌ صفر) فبيعٌ مدفوعٌ بالكامل بلا دفعة، ولا
    // مكان له في الدفتر إلا `paid` (recordPayment ترفض الصفراً).
    if (totalMinor === 0) {
      if (payments.length > 0) {
        throw new AppError(
          ERROR_CODES.validationFailed,
          'A zero-total order carries no payment lines',
          { details: { totalMinor, payments: payments.length } },
        );
      }
      return tenderRows;
    }
    if (paidSum < totalMinor) {
      throw new AppError(
        ERROR_CODES.orderPaymentIncomplete,
        'The payments do not cover the priced total, and a sale is paid in full',
        { details: { paidSum, totalMinor } },
      );
    }
    if (paidSum > totalMinor) {
      throw new AppError(
        ERROR_CODES.orderPaymentExceedsTotal,
        'The payments pass the priced total',
        {
          details: { paidSum, totalMinor },
        },
      );
    }
    return tenderRows;
  }

  private async toOrderDto(executor: Db, row: OrderRow): Promise<OrderDto> {
    const { lines, payments } = await this.repo.getOrderRelations(
      executor,
      row.id,
    );
    return {
      id: row.id,
      status: row.status,
      orderType: row.orderType,
      tableNumber: row.tableNumber,
      deliveryName: row.deliveryName,
      deliveryPhone: row.deliveryPhone,
      deliveryAddress: row.deliveryAddress,
      // الخصم كما حُفظ: ما يحتاجه استئنافُ السلة المؤجلة على شاشة الكاشير.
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
      lines: lines.map(toOrderLineDto),
      payments: payments.map(toOrderPaymentDto),
      sentAt: row.sentAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /**
   * بريدُ الطلب إلى السحابة (M4-8): حالةُ الـDTO نفسها، وبها حقائقُ
   * المكتب التي تجمعها تقاريرُ السحابة — فئةُ كل سطر، وكلماتُ الإلغاء
   * وزمنه، والاسترجاعاتُ حتى الآن بمبالغها وأسبابها — أرقامٌ وقائعُ
   * بلا أسماءِ ناس: الأسماءُ تبقى على الفرع، فتُقرأ خانةُ الاسم null
   * في تقارير السحابة، وتُفرى زاويةُ البائعين فيها.
   */
  private async toOrderEventPayload(
    executor: Db,
    row: OrderRow,
  ): Promise<OrderEventPayload> {
    const dto = await this.toOrderDto(executor, row);
    const itemIds = [
      ...new Set(
        dto.lines
          .map((line) => line.itemId)
          .filter((id): id is string => id !== null),
      ),
    ];
    const [categoryRows, refundRows] = await Promise.all([
      itemIds.length === 0
        ? Promise.resolve(
            [] as Array<{ id: string; categoryId: string | null }>,
          )
        : executor
            .select({ id: items.id, categoryId: items.categoryId })
            .from(items)
            .where(inArray(items.id, itemIds)),
      executor
        .select({
          id: refunds.id,
          amountMinor: refunds.amountMinor,
          kind: refunds.kind,
          reason: refunds.reason,
          createdAt: refunds.createdAt,
        })
        .from(refunds)
        .where(eq(refunds.orderId, row.id))
        .orderBy(asc(refunds.createdAt)),
    ]);
    const categories = new Map(
      categoryRows.map((entry) => [entry.id, entry.categoryId]),
    );
    return {
      ...dto,
      lines: dto.lines.map((line) => ({
        ...line,
        categoryId:
          line.itemId === null ? null : (categories.get(line.itemId) ?? null),
      })),
      createdById: row.createdBy,
      voidedAt: row.voidedAt?.toISOString() ?? null,
      voidReason: row.voidReason ?? null,
      refunds: refundRows.map((refund) => ({
        id: refund.id,
        amountMinor: refund.amountMinor,
        kind: refund.kind,
        reason: refund.reason,
        createdAt: refund.createdAt.toISOString(),
      })),
    };
  }

  /** The branch every query of this request is scoped to, as the catalog resolves it. */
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
        'No branch exists to sell in yet',
      );
    }
    return { tenantId: user.tenantId, branchId: node.branchId };
  }
}

/** أسطر الطلب من الأسطر المسعّرة: بترتيب السلة، وحالة المطبخ بدايتها انتظار. */
function linesOf(priced: ReturnType<typeof priceCart>): NewOrderLine[] {
  return priced.lines.map((line, index) => ({
    lineNo: index + 1,
    kind: line.kind,
    itemId: line.itemId,
    name: line.name,
    quantity: line.quantity,
    unitPriceMinor: line.unitPriceMinor,
    options: line.options as OrderLineOptionJson[],
    comboChoices: line.comboChoices as OrderLineComboChoiceJson[],
    grossMinor: line.grossMinor,
    discountMinor: line.discountMinor,
    netMinor: line.netMinor,
    taxMinor: line.taxMinor,
    taxRateId: line.taxRateId,
    taxRateBp: line.taxRateBp,
    stationId: line.stationId,
    prepSeconds: line.prepSeconds,
    lineStatus: 'pending' as const,
  }));
}

function toOrderLineDto(row: OrderLineRow): OrderLineDto {
  return {
    id: row.id,
    lineNo: row.lineNo,
    kind: row.kind,
    itemId: row.itemId,
    name: row.name,
    quantity: row.quantity,
    unitPriceMinor: row.unitPriceMinor,
    grossMinor: row.grossMinor,
    discountMinor: row.discountMinor,
    netMinor: row.netMinor,
    taxMinor: row.taxMinor,
    taxRateId: row.taxRateId,
    taxRateBp: row.taxRateBp,
    stationId: row.stationId,
    prepSeconds: row.prepSeconds,
    lineStatus: row.lineStatus,
    options: (row.options ?? []) as OrderLineOptionJson[],
    comboChoices: (row.comboChoices ?? []) as OrderLineComboChoiceJson[],
  };
}

function toOrderPaymentDto(row: PaymentRow): OrderPaymentDto {
  return {
    id: row.id,
    tenderTypeId: row.tenderTypeId,
    kind: row.kind,
    amountMinor: row.amountMinor,
    tenderedMinor: row.tenderedMinor,
    changeMinor: row.changeMinor,
    opensDrawer: row.opensDrawer,
    reference: row.reference,
    createdAt: row.createdAt.toISOString(),
  };
}

function toQuoteDto(priced: ReturnType<typeof priceCart>): QuoteDto {
  return {
    lines: priced.lines.map((line): QuoteLineDto => ({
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
      options: line.options,
      comboChoices: line.comboChoices,
    })),
    grossMinor: priced.grossMinor,
    discountMinor: priced.discountMinor,
    netMinor: priced.netMinor,
    taxMinor: priced.taxMinor,
    totalMinor: priced.totalMinor,
    quantityTotal: priced.quantityTotal,
    prepSecondsMax: priced.prepSecondsMax,
    taxByRate: priced.taxByRate as OrderTaxRateSummaryJson[],
  };
}

/**
 * يبني سلة الطلب من لقطة أسطره المحفوظة، بمعرّفاتها فقط — ليعيد الخادم
 * تسعيرها على اللقطة الحالية عند الدفع (§5.9): المعرفات كلها محفوظة في
 * الأسطر، والأجرة سطرها المرافق، والخصم حقله المحفوظ.
 */
function cartFromStored(row: OrderRow, lines: OrderLineRow[]): CartInput {
  const deliveryLine = lines.find((line) => line.kind === 'delivery');
  const delivery =
    row.orderType === 'delivery' && deliveryLine !== undefined
      ? {
          name: row.deliveryName ?? '',
          phone: row.deliveryPhone ?? '',
          address: row.deliveryAddress ?? '',
          feeMinor: deliveryLine.unitPriceMinor,
        }
      : undefined;
  const discount = row.discount as OrderDiscountJson | null;
  return {
    lines: lines
      .filter((line) => line.kind === 'item')
      .map((line) => ({
        itemId: line.itemId ?? '',
        quantity: line.quantity,
        modifierOptionIds: ((line.options ?? []) as OrderLineOptionJson[]).map(
          (option) => option.optionId,
        ),
        comboChoices: (
          (line.comboChoices ?? []) as OrderLineComboChoiceJson[]
        ).map((choice) => ({
          comboGroupId: choice.comboGroupId,
          itemId: choice.itemId,
        })),
      })),
    orderType: row.orderType,
    tableNumber: row.tableNumber ?? undefined,
    delivery,
    discount: discount ?? undefined,
  };
}

/** مجموع فصلتين من أسطر محفوظة: لا إعادة تسعير، لا فقد ولا تكرار. */
function totalsOf(lines: OrderLineRow[]): {
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
  totalMinor: number;
} {
  return {
    grossMinor: lines.reduce((sum, line) => sum + line.grossMinor, 0),
    discountMinor: lines.reduce((sum, line) => sum + line.discountMinor, 0),
    netMinor: lines.reduce((sum, line) => sum + line.netMinor, 0),
    taxMinor: lines.reduce((sum, line) => sum + line.taxMinor, 0),
    // الإجمالي ما دفعه العميل: الصافي زائد الضريبة، لا جمعٌ أُعيد ترتيبه.
    totalMinor: lines.reduce(
      (sum, line) => sum + line.netMinor + line.taxMinor,
      0,
    ),
  };
}
