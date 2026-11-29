import { AppError, ERROR_CODES } from '../errors.js';

/**
 * حالة الدفع واسترجاعه (M2-1)، نقية كما جاءت المواصفة §3.2:
 *
 * `unpaid`، `partially_paid`، `paid`، `partially_refunded`، `refunded`.
 *
 * الحالة هنا **محسوبة من الأرقام لا مُعلنة**: المدفوع والمسترجع والإجمالي
 * هي الأصل، والحالة اسم ما تقوله الأرقام — فلا يمكن أن تقول الحالة شيئاً
 * تخالفه الفاتورة. والقواعد الثلاث التي يحميها هذا المجال:
 *
 * - **الاسترجاع بعد الدفع فقط:** بلا مدفوع لا استرجاع، برمز
 *   `order.refund_without_payment`.
 * - **الاسترجاع لا يتجاوز المدفوع:** مجموع المسترجع عبر مرات الاسترجاع لا
 *   يفوق المدفوع قط، وإلا رُفض بـ`order.refund_exceeds_paid`.
 * - **المدفوع لا يتجاوز الإجمالي:** الدفع فوق إجمالي الطلب مرفوض بـ
 *   `order.payment_exceeds_total` — البقشيش طريقه إن جاء، لا زحفٌ على الرقم.
 */

/** حالات الدفع. */
export const PAYMENT_STATUSES = [
  'unpaid',
  'partially_paid',
  'paid',
  'partially_refunded',
  'refunded',
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** دفتر الطلب المالي: الأرقام أصل والحالة اسم لها. */
export interface PaymentLedger {
  status: PaymentStatus;
  /** ما دفعه العميل عبر كل مرات الدفع، بالسنتيم. */
  paidMinor: number;
  /** ما استُرجع منه عبر كل مرات الاسترجاع، بالسنتيم. */
  refundedMinor: number;
  /** إجمالي المطلوب في الطلب، بالسنتيم. */
  totalMinor: number;
}

/** دفتر طلب لم يُدفع بعد: نقطة بداية كل دورة. */
export function unpaidLedger(totalMinor: number): PaymentLedger {
  return { status: 'unpaid', paidMinor: 0, refundedMinor: 0, totalMinor };
}

/**
 * دفترُ بيعٍ اكتمل تحصيله. إجماليٌ صفر (خصمُ المئة بالمئة) بيعٌ مدفوعٌ
 * بالكامل بلا دفعة: لا `recordPayment(0)` — فهي مرفوضة أصلاً — ولا `unpaid`
 * تخالف بها الفاتورةُ رقمَها.
 */
export function settledLedger(totalMinor: number): PaymentLedger {
  return {
    status: 'paid',
    paidMinor: totalMinor,
    refundedMinor: 0,
    totalMinor,
  };
}

/**
 * يسجل دفعة على الدفتر. جائز على `unpaid` و`partially_paid` فقط — طلب مدفوع
 * أو مُسترجَع لا يُدفع فيه ثانيةً. والحالة تخرج من الجمع: أدنى من الإجمالي
 * `partially_paid`، ومساوٍ له `paid`.
 */
export function recordPayment(
  ledger: PaymentLedger,
  amountMinor: number,
): PaymentLedger {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new AppError(
      ERROR_CODES.validationFailed,
      'A payment is a positive integer of cents',
      {
        details: { amountMinor },
      },
    );
  }
  if (ledger.status !== 'unpaid' && ledger.status !== 'partially_paid') {
    throw new AppError(
      ERROR_CODES.orderInvalidTransition,
      `No payment on a ${ledger.status} order`,
      { details: { status: ledger.status, action: 'pay' } },
    );
  }
  const paidMinor = ledger.paidMinor + amountMinor;
  if (paidMinor > ledger.totalMinor) {
    throw new AppError(
      ERROR_CODES.orderPaymentExceedsTotal,
      'The paid total would pass the order total',
      { details: { paidMinor, totalMinor: ledger.totalMinor } },
    );
  }
  return {
    ...ledger,
    paidMinor,
    status: paidMinor === ledger.totalMinor ? 'paid' : 'partially_paid',
  };
}

/**
 * يسجل استرجاعاً على الدفتر. جائز بعد دفعٍ ما فقط، ومجموع المسترجع لا يتجاوز
 * المدفوع قط. والحالة خلاصة الرقم: استُرجع كل المدفوع `refunded`، وإلا
 * `partially_refunded`.
 */
export function applyRefund(
  ledger: PaymentLedger,
  amountMinor: number,
): PaymentLedger {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new AppError(
      ERROR_CODES.validationFailed,
      'A refund is a positive integer of cents',
      {
        details: { amountMinor },
      },
    );
  }
  if (ledger.paidMinor <= 0) {
    throw new AppError(
      ERROR_CODES.orderRefundWithoutPayment,
      'A refund follows a payment, and nothing was paid',
      { details: { paidMinor: ledger.paidMinor, amountMinor } },
    );
  }
  const refundedMinor = ledger.refundedMinor + amountMinor;
  if (refundedMinor > ledger.paidMinor) {
    throw new AppError(
      ERROR_CODES.orderRefundExceedsPaid,
      'The refunded total would pass the paid total',
      { details: { refundedMinor, paidMinor: ledger.paidMinor } },
    );
  }
  return {
    ...ledger,
    refundedMinor,
    status:
      refundedMinor === ledger.paidMinor ? 'refunded' : 'partially_refunded',
  };
}
