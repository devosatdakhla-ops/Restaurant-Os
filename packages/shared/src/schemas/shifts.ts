import { z } from 'zod';

/**
 * الورديات والنقد (M3-2): الوردية ظرفُ الدرج المالي — تُفتح بمبلغٍ افتتاحي،
 * وتُغلق بجردٍ لكل طريقةٍ يحسب الفرق، وتقريرُ X لمحةٌ حية وتقريرُ Z المحفوظ
 * الذي لا يُعاد. الأجسام صارمة كسائر أجسام التطبيق، والموافقات لا تفحص رمزها
 * هنا — الفحصُ في الخادم داخل معاملة الإجراء (§5.3).
 */

const uuidSchema = z.string().uuid();

/** جردُ الإغلاق: كل طريقةٍ بما عُدّ منها بالسنتيم، بأسماء أنواع الدفع. */
export const countedByKindSchema = z
  .record(z.string().min(1).max(40), z.number().int().min(0))
  .refine((counts) => Object.keys(counts).length <= 10, {
    message: 'The count names at most ten tender kinds',
  });

export type CountedByKind = z.infer<typeof countedByKindSchema>;

/**
 * جسم `POST /shifts`: الافتتاح بالسنتيم، والدرجُ يبدأ به. والوردية تُفتح
 * على جهاز الجلسة — جهازٌ لا يحمل ورديةً مفتوحةً ثانية.
 */
export const openShiftSchema = z
  .object({
    openingFloatMinor: z.number().int().min(0),
  })
  .strict();

export type OpenShiftInput = z.infer<typeof openShiftSchema>;

/**
 * جسم `POST /shifts/:id/close`: الجردُ لكل طريقة. والموافقة يطلبها الخادم
 * حين يتجاوز فرقُ النقدِ حدَّ الفرع (`cashVarianceLimitMinor`) — رمزُ من
 * يجيب عن الدرج، وهو مَن يحمل `shifts.force_close` (قرار §9.29).
 */
export const closeShiftSchema = z
  .object({
    countedByKind: countedByKindSchema,
    approval: z.object({ pin: z.unknown() }).strict().optional(),
  })
  .strict();

export type CloseShiftInput = z.infer<typeof closeShiftSchema>;

/** جسم `POST /shifts/:id/force-close`: السبب والموافقة، كما الإلغاء. */
export const forceCloseSchema = z
  .object({
    reason: z.string().trim().min(1).max(300),
    approval: z.object({ pin: z.unknown() }).strict(),
  })
  .strict();

export type ForceCloseInput = z.infer<typeof forceCloseSchema>;

// ---------------------------------------------------------------------------
// الجواب: الوردية، وتقرير X وZ
// ---------------------------------------------------------------------------

/** ملخصُ معدل ضريبة في التقرير، كما حملته الطلبات. */
export const reportTaxRateSchema = z
  .object({
    taxRateId: uuidSchema,
    taxRateBp: z.number().int(),
    netMinor: z.number().int(),
    taxMinor: z.number().int(),
  })
  .strict();

/**
 * تقريرُ الوردية (X وZ شكلٌ واحد): المبيعات بدفتر الطلبات، والتعديلات
 * (الخصم والاسترجاع والإلغاء)، والمقبوض لكل طريقة، وحسابُ النقد. X حيٌّ
 * بلا جرد، وZ محفوظٌ بالجرد والفرق — ولا يُعاد.
 */
export const shiftReportSchema = z
  .object({
    shiftId: uuidSchema,
    /** `x` لمحةٌ حية أثناء الوردية، و`z` المحفوظ الذي لا يُعاد. */
    kind: z.enum(['x', 'z']),
    openedAt: z.string(),
    closedAt: z.string().nullable(),
    closeMode: z.enum(['normal', 'forced']).nullable(),
    // المبيعات بدفتر الطلبات: كلُّ ما بيع في الوردية، والإلغاءُ ضمنه.
    grossMinor: z.number().int(),
    discountMinor: z.number().int(),
    netMinor: z.number().int(),
    taxMinor: z.number().int(),
    totalMinor: z.number().int(),
    refundedMinor: z.number().int(),
    /** المقبوض لكل طريقة: الدفعات ناقص المسترجع على الطريقة نفسها. */
    collectedByKind: z.record(z.string().min(1).max(20), z.number().int()),
    /** ملخص الضريبة لكل معدل، من `tax_by_rate` للطلبات المسعّرة. */
    taxByRate: z.array(reportTaxRateSchema),
    /** عددُ الطلبات التي بيعت في الوردية، والإلغاءُ منها. */
    orderCount: z.number().int(),
    /** حسابُ النقد: الافتتاحي زائد المضاف ناقص المصروف والمسترجع نقدياً. */
    openingFloatMinor: z.number().int(),
    cashInMinor: z.number().int(),
    cashOutMinor: z.number().int(),
    expectedCashMinor: z.number().int(),
    /** جردُ الإغلاق والفرق: X بلا جردٍ يجيب بnull، والإغلاقُ القسري كذلك. */
    countedByKind: countedByKindSchema.nullable(),
    varianceMinor: z.number().int().nullable(),
  })
  .strict();

export type ShiftReportDto = z.infer<typeof shiftReportSchema>;

/** الوردية كما تقرأها الشاشات: هويتها وحالتها وحدودها المالية، بلا تقارير. */
export const shiftSchema = z
  .object({
    id: uuidSchema,
    deviceId: uuidSchema,
    deviceName: z.string(),
    openedAt: z.string(),
    openedByName: z.string().nullable(),
    openingFloatMinor: z.number().int(),
    status: z.enum(['open', 'closed']),
    closedAt: z.string().nullable(),
    closedByName: z.string().nullable(),
    closeMode: z.enum(['normal', 'forced']).nullable(),
    closeReason: z.string().nullable(),
  })
  .strict();

export type ShiftDto = z.infer<typeof shiftSchema>;

/** جواب الإغلاق: الورديةُ المغلقة وتقريرُ Z المحفوظ معها. */
export const closeShiftResponseSchema = z
  .object({
    shift: shiftSchema,
    report: shiftReportSchema,
  })
  .strict();

export type CloseShiftResponseDto = z.infer<typeof closeShiftResponseSchema>;

/** جواب طلبِ طباعة تقرير الوردية: معرّفُ المهمة المنشأة في الطابور. */
export const printShiftResponseSchema = z
  .object({ jobId: z.string().uuid() })
  .strict();
export type PrintShiftResponseDto = z.infer<typeof printShiftResponseSchema>;

/** حركةُ نقدٍ محفوظة، كما تقرأها شاشة الوردية. */
export const cashMovementSchema = z
  .object({
    id: uuidSchema,
    shiftId: uuidSchema,
    kind: z.enum(['cash_in', 'cash_out', 'drawer_open']),
    amountMinor: z.number().int(),
    reason: z.string().nullable(),
    approverName: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict();

export type CashMovementDto = z.infer<typeof cashMovementSchema>;

// ---------------------------------------------------------------------------
// حركات النقد وفتح الدرج (M3-3): كلها موافقتُها داخل معاملة الإجراء
// ---------------------------------------------------------------------------

/**
 * جسم `POST /cash-movements`: إدخالٌ وإخراجٌ بسببٍ وموافقة — والمبلغُ
 * بالسنتيم ضمن سقف العمود (§5.1). والموافقة يفحصها الخادم برمز صاحب
 * `cash.move` داخل المعاملة، والفشلُ كلُّه رمزٌ واحد كما §5.3.
 */
export const cashMovementInputSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('cash_in'),
      shiftId: uuidSchema,
      amountMinor: z.number().int().min(1).max(2_100_000_000),
      reason: z.string().trim().min(1).max(300),
      approval: z.object({ pin: z.unknown() }).strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('cash_out'),
      shiftId: uuidSchema,
      amountMinor: z.number().int().min(1).max(2_100_000_000),
      reason: z.string().trim().min(1).max(300),
      approval: z.object({ pin: z.unknown() }).strict(),
    })
    .strict(),
]);

export type CashMovementInput = z.infer<typeof cashMovementInputSchema>;

/**
 * جسم `POST /drawer/open`: فتحُ الدرج دون بيع بموافقة صاحب `drawer.open`،
 * والسببُ يُسجل حين أُخذ — فالفتحُ بلا بيعٍ سؤالٌ لمن فتحه.
 */
export const drawerOpenInputSchema = z
  .object({
    shiftId: uuidSchema,
    reason: z.string().trim().min(1).max(300).optional(),
    approval: z.object({ pin: z.unknown() }).strict(),
  })
  .strict();

export type DrawerOpenInput = z.infer<typeof drawerOpenInputSchema>;
