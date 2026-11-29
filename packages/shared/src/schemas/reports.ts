import { z } from 'zod';

import { cartDiscountSchema } from './cart.js';

/**
 * تقارير المكتب (M3-4): المبيعات بتفصيلها، وملخص الضريبة، والتعديلات،
 * ومجاميع طرق الدفع — كلها خلف `reports.read` وعند الطلب فقط (§5.1)،
 * وأيامُها أيامُ الفرع بإزاحة المغرب الثابتة (+01:00، قرار §9.30)،
 * وتصديرُ CSV يبني من الجدولِ الرئيسِ لكل تقرير.
 *
 * الأجسام صارمة كسائر أجسام التطبيق. والاسترجاعُ الذي يسمي نوعَ دفعتِه
 * يظهر على تلك الطريقة، وما تعدّت طرقه يظهر سطراً بلا نوعٍ — فلا تخمين.
 */

const uuidSchema = z.string().uuid();

/** مدىُ التقرير: يومان بصيغة YYYY-MM-DD، الابتداءُ والانتهاء داخلُهما. */
export const reportRangeSchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** `csv` يجيب نصَّ CSV بأعمدة الجدول الرئيس، والخلافُ JSON. */
    format: z.enum(['json', 'csv', 'xlsx', 'pdf']).optional(),
  })
  .strict()
  .refine((range) => range.from <= range.to, {
    message: 'The report range ends before it begins',
  });

export type ReportRange = z.infer<typeof reportRangeSchema>;

// ---------------------------------------------------------------------------
// المبيعات: خمس زوايا للتفصيل، ومجموعٌ واحد
// ---------------------------------------------------------------------------

/** سطرُ بندٍ في تقرير المبيعات: ما بيع له، وكم، وبكم. */
export const salesByItemRowSchema = z
  .object({
    itemId: uuidSchema.nullable(),
    name: z.string(),
    quantity: z.number().int(),
    grossMinor: z.number().int(),
    discountMinor: z.number().int(),
    totalMinor: z.number().int(),
  })
  .strict();

/** سطرُ فئةٍ: ما بيع لأصنافها. */
export const salesByCategoryRowSchema = salesByItemRowSchema
  .omit({ itemId: true })
  .strict();

/** سطرُ ساعةٍ: ما بيع في ساعة اليوم (بتوقيت الفرع). */
export const salesByHourRowSchema = z
  .object({
    /** `YYYY-MM-DDTHH`: ساعةُ الفرع داخل يومه. */
    hour: z.string(),
    orderCount: z.number().int(),
    totalMinor: z.number().int(),
  })
  .strict();

/** سطرُ موظفٍ: ما بيع بأيديه. */
export const salesByUserRowSchema = z
  .object({
    userId: uuidSchema.nullable(),
    name: z.string(),
    orderCount: z.number().int(),
    totalMinor: z.number().int(),
  })
  .strict();

/** سطرُ يومٍ: ما بيع في يومٍ من مدى التقرير. */
export const salesByDayRowSchema = z
  .object({
    day: z.string(),
    orderCount: z.number().int(),
    totalMinor: z.number().int(),
  })
  .strict();

/** ملخصُ معدل ضريبةٍ في التقرير، كما قرأه الطلبات. */
export const reportRateRowSchema = z
  .object({
    taxRateId: uuidSchema,
    taxRateBp: z.number().int(),
    netMinor: z.number().int(),
    taxMinor: z.number().int(),
  })
  .strict();

/** جواب `GET /reports/sales`: الزوايا الخمس، ومجموعٌ واحد يطابقها جميعاً. */
export const salesReportSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    totals: z.object({
      grossMinor: z.number().int(),
      discountMinor: z.number().int(),
      netMinor: z.number().int(),
      taxMinor: z.number().int(),
      totalMinor: z.number().int(),
      orderCount: z.number().int(),
      quantityTotal: z.number().int(),
    }),
    taxByRate: z.array(reportRateRowSchema),
    byItem: z.array(salesByItemRowSchema),
    byCategory: z.array(salesByCategoryRowSchema),
    byHour: z.array(salesByHourRowSchema),
    byUser: z.array(salesByUserRowSchema),
    byDay: z.array(salesByDayRowSchema),
  })
  .strict();

export type SalesReportDto = z.infer<typeof salesReportSchema>;

// ---------------------------------------------------------------------------
// الضريبة، والتعديلات، وطرق الدفع
// ---------------------------------------------------------------------------

/** جواب `GET /reports/vat`: الضريبة لكل معدل، بالمبيعاتِ الصافية. */
export const vatReportSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    taxByRate: z.array(reportRateRowSchema),
    totals: z.object({
      netMinor: z.number().int(),
      taxMinor: z.number().int(),
    }),
  })
  .strict();

export type VatReportDto = z.infer<typeof vatReportSchema>;

/** خصمٌ مفصّل: على أي فاتورة، وبكم، وبأي قرار. */
export const adjustmentDiscountRowSchema = z
  .object({
    orderId: uuidSchema,
    invoiceNumber: z.string().nullable(),
    discount: cartDiscountSchema.nullable(),
    discountMinor: z.number().int(),
    createdAt: z.string(),
    createdByName: z.string().nullable(),
  })
  .strict();

/** إلغاءٌ مفصّل: سببه، ومتى، وما ردّ معه. */
export const adjustmentVoidRowSchema = z
  .object({
    orderId: uuidSchema,
    invoiceNumber: z.string().nullable(),
    voidReason: z.string(),
    voidedAt: z.string().nullable(),
    refundedMinor: z.number().int(),
    createdByName: z.string().nullable(),
  })
  .strict();

/** استرجاعٌ مفصّل: مبلغُه وسببه وموافقُه، وطريقةُ عودته إن سُمّيت. */
export const adjustmentRefundRowSchema = z
  .object({
    refundId: uuidSchema,
    orderId: uuidSchema,
    invoiceNumber: z.string().nullable(),
    amountMinor: z.number().int(),
    /** طريقةُ العودة حين سمّى الاسترجاعُ دفعتَه، وnull حين تعدّت الطرق. */
    kind: z.enum(['cash', 'card', 'other']).nullable(),
    reason: z.string(),
    approverName: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict();

/** جواب `GET /reports/adjustments`: الثلاثةُ مفصّلين، ومجموعُ كلٍّ. */
export const adjustmentsReportSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    discounts: z.object({
      rows: z.array(adjustmentDiscountRowSchema),
      totalMinor: z.number().int(),
    }),
    voids: z.object({
      rows: z.array(adjustmentVoidRowSchema),
      refundedMinor: z.number().int(),
    }),
    refunds: z.object({
      rows: z.array(adjustmentRefundRowSchema),
      totalMinor: z.number().int(),
    }),
  })
  .strict();

export type AdjustmentsReportDto = z.infer<typeof adjustmentsReportSchema>;

/** سطرُ طريقةِ دفعٍ في التقرير: المأخوذ، والمسترجع على الطريقة، والصافي. */
export const tenderRowSchema = z
  .object({
    kind: z.enum(['cash', 'card', 'other']),
    paidMinor: z.number().int(),
    refundedMinor: z.number().int(),
    collectedMinor: z.number().int(),
    paymentCount: z.number().int(),
  })
  .strict();

/** جواب `GET /reports/tenders`: الطرقُ الثلاثُ المعروفة، والمسترجعُ بلا اسمٍ. */
export const tendersReportSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    byKind: z.array(tenderRowSchema),
    /** استرجاعٌ تعدّت طرقه فلم يسمِ واحدة: يظهر هنا كاملاً لا موزعاً. */
    unnamedRefundedMinor: z.number().int(),
    totals: z.object({
      paidMinor: z.number().int(),
      refundedMinor: z.number().int(),
      collectedMinor: z.number().int(),
    }),
  })
  .strict();

export type TendersReportDto = z.infer<typeof tendersReportSchema>;

// ---------------------------------------------------------------------------
// سجل الحركات (M3-8 يقرأ من هنا)
// ---------------------------------------------------------------------------

/** مدىُ سجل الحركات: أيامٌ ومستخدمٌ وإجراءٌ يصفّي، وعددٌ يسأل. */
export const auditLogsQuerySchema = z
  .object({
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    userId: uuidSchema.optional(),
    action: z.string().min(1).max(80).optional(),
    limit: z
      .enum(['20', '50', '100', '200'])
      .optional()
      .transform((v) => (v === undefined ? 50 : Number(v))),
  })
  .strict();

export type AuditLogsQuery = z.infer<typeof auditLogsQuerySchema>;

/** سطرُ سجل الحركات كما تقرأه شاشة المكتب: قراءةٌ لا تعديل. */
export const auditLogRowSchema = z
  .object({
    id: uuidSchema,
    action: z.string(),
    actorName: z.string().nullable(),
    approverName: z.string().nullable(),
    entityType: z.string().nullable(),
    entityId: z.string().nullable(),
    reason: z.string().nullable(),
    diff: z.unknown(),
    createdAt: z.string(),
  })
  .strict();

export const auditLogListSchema = z.array(auditLogRowSchema);

// ---------------------------------------------------------------------------
// السحابة: لوحة الفروع (M4-8)
// ---------------------------------------------------------------------------

/** سؤالُ السحابة للتقارير: المدى نفسه، وفرعٌ يضيّقُه متى سمّاه المكتب. */
export const cloudReportQuerySchema = reportRangeSchema.extend({
  /** غائبٌ يعني كل الفروع: اللوحة تجمع، والفرعُ المسمّى يفصّل. */
  branchId: uuidSchema.optional(),
});

export type CloudReportQuery = z.infer<typeof cloudReportQuerySchema>;

/** سطرُ فرعٍ في لوحة السحابة: أرقامُ نافذته، وحالُ وصله بالسحابة. */
export const cloudBranchBoardRowSchema = z
  .object({
    branchId: uuidSchema,
    branchName: z.string(),
    /** وصلةٌ حيةٌ أم مقطوعة، كما تحفظها السحابة من آخر نداءٍ للفرع. */
    paired: z.boolean(),
    /** آخر لحظةٍ قَبِلت فيها السحابة حالةً من هذا الفرع. */
    lastSyncAt: z.string().nullable(),
    orderCount: z.number().int(),
    netMinor: z.number().int(),
    taxMinor: z.number().int(),
    totalMinor: z.number().int(),
    refundedMinor: z.number().int(),
  })
  .strict();

export type CloudBranchBoardRow = z.infer<typeof cloudBranchBoardRowSchema>;

/** جواب `GET /reports/branches`: سطرُ كل فرع، ومجموعٌ يجمعهم جميعاً. */
export const cloudBranchBoardSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    rows: z.array(cloudBranchBoardRowSchema),
    totals: z.object({
      branchCount: z.number().int(),
      orderCount: z.number().int(),
      netMinor: z.number().int(),
      taxMinor: z.number().int(),
      totalMinor: z.number().int(),
      refundedMinor: z.number().int(),
    }),
  })
  .strict();

export type CloudBranchBoardDto = z.infer<typeof cloudBranchBoardSchema>;

export type AuditLogRowDto = z.infer<typeof auditLogRowSchema>;
