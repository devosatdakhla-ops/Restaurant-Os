import { z } from 'zod';

/**
 * السلة التي تُرسل إلى `POST /orders/quote` و`POST /orders` (M2-2): معرّفات
 * فقط، ولا سعر فيها — التسعير صنع الخادم دائماً (§5.9)، والواجهة تعرض
 * معاينتها بالدوال نفسها. الأجسام صارمة كسائر أجسام التطبيق.
 *
 * الخصم هنا معاينة؛ وفرضه على طلبٍ حقيقي يمرّ بموافقة المدير وحدّه في
 * إعدادات الفرع (M2-15) قبل أن يلمس هذا المخطط.
 */

/** كمية السطر: عدد صحيح من 1 إلى 999. */
export const cartQuantitySchema = z.number().int().min(1).max(999);

const uuidSchema = z.string().uuid();

/** خيارات المعدّلات اختارها الكاشير لسطر الصنف، بمعرّفاتها فقط. */
const modifierOptionIdsSchema = z.array(uuidSchema).max(20);

/** اختيار واحد في مجموعة وجبة: المجموعة، والبديل المختار منها. */
export const cartComboChoiceSchema = z
  .object({
    comboGroupId: uuidSchema,
    itemId: uuidSchema,
  })
  .strict();

export type CartComboChoiceInput = z.infer<typeof cartComboChoiceSchema>;

/** سطر السلة: صنف وكميته وخياراته واختيارات وجبته إن كان وجبة. */
export const cartLineSchema = z
  .object({
    itemId: uuidSchema,
    quantity: cartQuantitySchema,
    modifierOptionIds: modifierOptionIdsSchema.default([]),
    comboChoices: z.array(cartComboChoiceSchema).max(10).default([]),
  })
  .strict();

export type CartLineInput = z.infer<typeof cartLineSchema>;

/** نوع الطلب الثلاثة، كما المواصفة §3.4. */
export const orderTypeSchema = z.enum(['dine_in', 'takeaway', 'delivery']);

export type OrderType = z.infer<typeof orderTypeSchema>;

/** الخصم: نسبة بنقاط الأساس أو مبلغ بالسنتيم — أحد الأثنين لا ثالث لهما. */
export const cartDiscountSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('percent'),
      percentBp: z.number().int().min(0).max(10000),
    })
    .strict(),
  z
    .object({
      kind: z.literal('amount'),
      amountMinor: z.number().int().min(0),
    })
    .strict(),
]);

export type CartDiscountInput = z.infer<typeof cartDiscountSchema>;

/** بيانات التوصيل اليدوية، وأجرة التوصيل يدخلها الكاشير بالسنتيم. */
export const cartDeliverySchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().min(1).max(40),
    address: z.string().trim().min(1).max(400),
    feeMinor: z.number().int().min(0).max(1_000_000),
  })
  .strict();

export type CartDeliveryInput = z.infer<typeof cartDeliverySchema>;

/**
 * السلة كاملة. القواعد العابرة للحقول هنا: طاولة في المكان فقط، وتفاصيل
 * توصيل في التوصيل فقط — فلا سلة بلا عنوان ولا تفاصيل بلا توصيل.
 */
export const cartSchema = z
  .object({
    lines: z.array(cartLineSchema).min(1).max(50),
    orderType: orderTypeSchema,
    tableNumber: z.string().trim().min(1).max(20).optional(),
    tableId: uuidSchema.optional(),
    delivery: cartDeliverySchema.optional(),
    discount: cartDiscountSchema.optional(),
  })
  .strict()
  .superRefine((cart, ctx) => {
    if (
      cart.orderType === 'dine_in' &&
      cart.tableNumber === undefined &&
      cart.tableId === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['tableNumber'],
        message: 'A dine-in order needs a table number',
      });
    }
    if (cart.orderType !== 'dine_in' && cart.tableNumber !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['tableNumber'],
        message: 'A table number belongs to a dine-in order',
      });
    }
    if (cart.orderType !== 'dine_in' && cart.tableId !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['tableId'],
        message: 'A table id belongs to a dine-in order',
      });
    }
    if (cart.orderType === 'delivery' && cart.delivery === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['delivery'],
        message: 'A delivery order needs its customer details',
      });
    }
    if (cart.orderType !== 'delivery' && cart.delivery !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['delivery'],
        message: 'Delivery details belong to a delivery order',
      });
    }
  });

export type CartInput = z.infer<typeof cartSchema>;
