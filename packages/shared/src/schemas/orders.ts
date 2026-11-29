import { z } from 'zod';

import { LINE_STATUSES, ORDER_STATUSES } from '../order/order-state.js';
import { PAYMENT_STATUSES } from '../order/payment-state.js';
import { cartDiscountSchema, cartSchema } from './cart.js';
import { bilingualNameSchema } from './catalog.js';

/**
 * طلبات الكاشير (M2-4): جسم `POST /orders/quote` هو السلة نفسها (M2-2)،
 * وجسم `POST /orders` اتحاد على `mode`: `park` سلة مؤجلة بلا دفع، و`place`
 * طلبٌ يُدفع ويرسل في الجلسة نفسها — الأسعار منها محوّلة، فالخادم يسعّر
 * ولا يقبل مبلغاً من الواجهة. والأجسام صارمة كسائر أجسام التطبيق.
 *
 * جواب quote هو `quoteSchema`، وجواب الطلب المحفوظ `orderSchema` — امتداد
 * لسطر quote بالهوية التي أعادتها القاعدة، فسطر المعاينة وسطر الطلب شكلٌ واحد.
 */

/** الدفع الواحد عند الإنشاء: طريقة دفع موجودة ونشطة، ومبلغٌ بالسنتيم. */
export const orderPaymentInputSchema = z
  .object({
    tenderTypeId: z.string().uuid(),
    amountMinor: z.number().int().min(1),
    /** نقداً فقط: ما سلّمه العميل؛ والباقي يحسبه الخادم لا الواجهة. */
    tenderedMinor: z.number().int().min(1).optional(),
    /** ما تُركه إيصال البطاقة، حين تشترط الطريقة مرجعاً. */
    reference: z.string().trim().min(1).max(80).optional(),
  })
  .strict()
  .superRefine((payment, ctx) => {
    if (
      payment.tenderedMinor !== undefined &&
      payment.tenderedMinor < payment.amountMinor
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['tenderedMinor'],
        message: 'The cash handed over does not cover the amount',
      });
    }
  });

export type OrderPaymentInput = z.infer<typeof orderPaymentInputSchema>;

/**
 * الموافقة التي تفرضها سلةٌ تحمل خصماً: رمز صاحب `orders.discount`، يُفحص
 * في الخادم داخل معاملة البيع (M2-15). شكلها هنا لا يفحص رمزاً — الفشل
 * الأربعة كلها تجيب برمزٍ واحد كما اشترطت §5.3.
 */
const discountApprovalSchema = z.object({ pin: z.unknown() }).strict();

/** وضع `place`: الطلب والدفعات معاً، ومفتاح منع التكرار إن أرسله الكاشير. */
export const placeOrderSchema = z
  .object({
    mode: z.literal('place'),
    cart: cartSchema,
    payments: z.array(orderPaymentInputSchema).max(5).default([]),
    /** إعادة إرسال الطلب بالمفتاح نفسه تجد الطلب الأول لا أخاً له. */
    idempotencyKey: z.string().min(8).max(64).optional(),
    /** مطلوبٌ في الخادم حين تحمل السلة خصماً؛ وبلا خصمٍ لا معنى له. */
    approval: discountApprovalSchema.optional(),
  })
  .strict();

/** وضع `park`: سلة مؤجلة بلا رقم فاتورة وبلا دفع. */
export const parkOrderSchema = z
  .object({
    mode: z.literal('park'),
    cart: cartSchema,
  })
  .strict();

export const createOrderSchema = z.discriminatedUnion('mode', [
  placeOrderSchema,
  parkOrderSchema,
]);

export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
export type ParkOrderInput = z.infer<typeof parkOrderSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

/** سؤال القائمة: عددها فقط، محدوداً — فلا قائمة بلا سقف. */
export const listOrdersQuerySchema = z
  .object({
    limit: z
      .enum(['1', '2', '3', '5', '10', '20', '50', '100', '200'])
      .optional()
      .transform((value) => (value === undefined ? 50 : Number(value))),
  })
  .strict();

export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

// ---------------------------------------------------------------------------
// الجواب: سطر مسعّر، ثم quote، ثم الطلب المحفوظ امتداداً له
// ---------------------------------------------------------------------------

/** خيار السطر في الجواب، كما أجابه المحرك (M2-2). */
export const orderLineOptionSchema = z
  .object({
    modifierGroupId: z.string().uuid(),
    optionId: z.string().uuid(),
    name: bilingualNameSchema,
    priceDelta: z.number().int(),
    stationId: z.string().uuid().nullable(),
  })
  .strict();

/** بديل الوجبة في الجواب، كما أجابه المحرك. */
export const orderLineComboChoiceSchema = z
  .object({
    comboGroupId: z.string().uuid(),
    itemId: z.string().uuid(),
    name: bilingualNameSchema,
    priceDelta: z.number().int(),
    stationId: z.string().uuid().nullable(),
  })
  .strict();

/** سطر المعاينة: ما حسبه المحرك للسلة، بلا هوية من قاعدة البيانات بعد. */
export const quoteLineSchema = z
  .object({
    kind: z.enum(['item', 'delivery']),
    itemId: z.string().uuid().nullable(),
    name: bilingualNameSchema,
    quantity: z.number().int(),
    unitPriceMinor: z.number().int(),
    grossMinor: z.number().int(),
    discountMinor: z.number().int(),
    netMinor: z.number().int(),
    taxMinor: z.number().int(),
    taxRateId: z.string().uuid(),
    taxRateBp: z.number().int(),
    stationId: z.string().uuid().nullable(),
    prepSeconds: z.number().int(),
    options: z.array(orderLineOptionSchema),
    comboChoices: z.array(orderLineComboChoiceSchema),
  })
  .strict();

export type QuoteLineDto = z.infer<typeof quoteLineSchema>;

/** ملخص معدل ضريبة واحد في الجواب. */
export const orderTaxRateSummarySchema = z
  .object({
    taxRateId: z.string().uuid(),
    taxRateBp: z.number().int(),
    grossMinor: z.number().int(),
    discountMinor: z.number().int(),
    netMinor: z.number().int(),
    taxMinor: z.number().int(),
  })
  .strict();

/** جواب `POST /orders/quote`: الطلب المسعّر كاملاً بلا حفظ. */
export const quoteSchema = z
  .object({
    lines: z.array(quoteLineSchema),
    grossMinor: z.number().int(),
    discountMinor: z.number().int(),
    netMinor: z.number().int(),
    taxMinor: z.number().int(),
    totalMinor: z.number().int(),
    quantityTotal: z.number().int(),
    /** أكبر زمن تحضير لأصناف الطلب: ما يخطط له المطبخ. */
    prepSecondsMax: z.number().int(),
    taxByRate: z.array(orderTaxRateSummarySchema),
  })
  .strict();

export type QuoteDto = z.infer<typeof quoteSchema>;

/** دفع محفوظ، بنوع الطريقة كما كان وقت الدفع لا كما هي لاحقاً. */
export const orderPaymentSchema = z
  .object({
    id: z.string().uuid(),
    tenderTypeId: z.string().uuid(),
    kind: z.enum(['cash', 'card', 'other']),
    amountMinor: z.number().int(),
    tenderedMinor: z.number().int().nullable(),
    changeMinor: z.number().int().nullable(),
    opensDrawer: z.boolean(),
    reference: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict();

export type OrderPaymentDto = z.infer<typeof orderPaymentSchema>;

/** الطلب المحفوظ: سطر المعاينة بلافته من القاعدة وحالته ومواريده. */
export const orderLineSchema = quoteLineSchema.extend({
  id: z.string().uuid(),
  lineNo: z.number().int(),
  lineStatus: z.enum(LINE_STATUSES),
});

export type OrderLineDto = z.infer<typeof orderLineSchema>;

export const orderSchema = quoteSchema
  .extend({
    id: z.string().uuid(),
    status: z.enum(ORDER_STATUSES),
    orderType: z.enum(['dine_in', 'takeaway', 'delivery']),
    tableNumber: z.string().nullable(),
    deliveryName: z.string().nullable(),
    deliveryPhone: z.string().nullable(),
    deliveryAddress: z.string().nullable(),
    /** الخصم المطبَّق كما حُفظ: نسبةٌ بنقاط أساس أو مبلغ بالسنتيم، أو null. */
    discount: cartDiscountSchema.nullable(),
    /** رقم الفاتورة كما شكّله قالب الفرع؛ السلة المؤجلة بلا رقم. */
    invoiceNumber: z.string().nullable(),
    /** القيمة الخام داخل الرقم، وهي الرقم القصير للشاشات. */
    invoiceValue: z.number().int().nullable(),
    paymentStatus: z.enum(PAYMENT_STATUSES),
    paidMinor: z.number().int(),
    refundedMinor: z.number().int(),
    lines: z.array(orderLineSchema),
    payments: z.array(orderPaymentSchema),
    sentAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict();

export type OrderDto = z.infer<typeof orderSchema>;

export const orderListSchema = z.array(orderSchema);
export type OrderListDto = z.infer<typeof orderListSchema>;

/** جواب park هو الطلب المؤجل نفسه (بلا رقم وبلا دفع). */
export const parkResponseSchema = orderSchema;
/** جواب place هو الطلب المحفوظ نفسه — بالاسم الذي قرأه المرسل. */
export const placeResponseSchema = orderSchema;
/** جواب إعادة الطباعة: معرّف مهمة الطباعة المنشأة. */
export const reprintResponseSchema = z
  .object({ jobId: z.string().uuid() })
  .strict();
export type ReprintResponseDto = z.infer<typeof reprintResponseSchema>;

// ---------------------------------------------------------------------------
// أفعال دورة الطلب (M2-5): الدفع والإلغاء والتقسيم
// ---------------------------------------------------------------------------

/**
 * جسم `POST /orders/:id/pay`: دفعات السلة المؤجلة نفس ما أخذه `place` —
 * والخادم يعيد التسعير من اللقطة الحالية قبل أن يقبلها. والسلةُ المؤجلة
 * التي تحمل خصماً تنتظر موافقتها هنا: الدفع لحظة البيع (قرار M2-5).
 */
export const payOrderSchema = z
  .object({
    payments: z.array(orderPaymentInputSchema).max(5).default([]),
    approval: discountApprovalSchema.optional(),
  })
  .strict();

export type PayOrderInput = z.infer<typeof payOrderSchema>;

/**
 * جسم `POST /orders/:id/void`: السبب والموافقة. رمز الموافق لا يُفحص هنا
 * بمخططٍ يفصح عن شكله — الفشل الأربعة كلها (ليس رمزاً، لا يسمي أحداً،
 * خطأ، لا يحمل المفتاح) تجيب برمز واحد كما اشترطت §5.3.
 */
export const voidOrderSchema = z
  .object({
    reason: z.string().trim().min(1).max(300),
    approval: z.object({ pin: z.unknown() }).strict(),
  })
  .strict();

export type VoidOrderInput = z.infer<typeof voidOrderSchema>;

/** جسم `POST /orders/:id/split`: معرفات الأسطر التي تنتقل إلى سلة جديدة. */
export const splitOrderSchema = z
  .object({
    lineIds: z.array(z.string().uuid()).min(1).max(50),
  })
  .strict();

export type SplitOrderInput = z.infer<typeof splitOrderSchema>;

/** جواب التقسيم: السلة المصدر ما بقي لها، والجديدة ما انتقل إليها. */
export const splitOrderResponseSchema = z
  .object({
    source: orderSchema,
    created: orderSchema,
  })
  .strict();

export type SplitOrderResponseDto = z.infer<typeof splitOrderResponseSchema>;

// ---------------------------------------------------------------------------
// الاسترجاع (M2-6): كلي، أو بتحديد الأسطر، أو بمبلغٍ مسمّى
// ---------------------------------------------------------------------------

/** الموافقة التي يطلبها كل استرجاع: رمز صاحب `orders.refund`، بلا فحص شكلٍ هنا. */
const refundApprovalSchema = z.object({ pin: z.unknown() }).strict();

/** السبب الذي تحمله كل حالة استرجاع: سطر الحركة وصف الاسترجاع يقرأانه. */
const refundReasonSchema = z.string().trim().min(1).max(300);

/**
 * جسم `POST /orders/:id/refund`. الوضع `full` يسترجع ما بقي مدفوعاً،
 * و`lines` يسترجع الأسطر المسمّاة كاملة بما بقي لها، و`amount` مبلغٌ محدد.
 * والقيود العابرة للحالات (بعد الدفع، لا فوق المدفوع) حكمُها الدفتر في
 * `@ros/shared` (M2-1) لا المخطط.
 */
export const refundOrderSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('full'),
      reason: refundReasonSchema,
      approval: refundApprovalSchema,
    })
    .strict(),
  z
    .object({
      mode: z.literal('lines'),
      lineIds: z.array(z.string().uuid()).min(1).max(50),
      reason: refundReasonSchema,
      approval: refundApprovalSchema,
    })
    .strict(),
  z
    .object({
      mode: z.literal('amount'),
      amountMinor: z.number().int().min(1),
      reason: refundReasonSchema,
      approval: refundApprovalSchema,
    })
    .strict(),
]);

export type RefundOrderInput = z.infer<typeof refundOrderSchema>;
