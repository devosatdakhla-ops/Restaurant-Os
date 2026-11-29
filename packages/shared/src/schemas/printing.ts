import { z } from 'zod';

/**
 * مهام الطباعة (M2-12): جواب `GET /print-jobs` وحجومُ إعادة الطباعة
 * والاختبار. المهمة دائمة فلا حذف ولا أرشفة — حالتها هي القصة.
 */

/** موظف الطباعة كما يراه الكاشير واللوحة. */
export const printJobSchema = z
  .object({
    id: z.string().uuid(),
    /** null تعني: الطابعة الافتراضية للغرض تُحلّ وقت الطباعة (M2-12). */
    printerId: z.string().uuid().nullable(),
    /** الطلب الذي تطبعه؛ صفحة الاختبار وفتح الدرج بلا طلب. */
    orderId: z.string().uuid().nullable(),
    kind: z.enum(['receipt', 'kitchen', 'drawer', 'test', 'report']),
    status: z.enum(['queued', 'printing', 'done', 'failed']),
    attempts: z.number().int(),
    /** ما حملته المهمة من بياناتٍ معرفية — الرسم من سجل الطلب لا من الحمولة. */
    payload: z
      .object({
        orderNumber: z.string().optional(),
        title: z
          .object({ ar: z.string(), fr: z.string().optional() })
          .passthrough()
          .optional(),
        extra: z.unknown().optional(),
      })
      .optional(),
    lastError: z.string().nullable(),
    createdAt: z.string(),
    printedAt: z.string().nullable(),
  })
  .strict();

export type PrintJobDto = z.infer<typeof printJobSchema>;

export const printJobListSchema = z.array(printJobSchema);
export type PrintJobListDto = z.infer<typeof printJobListSchema>;

/** جسم `POST /orders/:id/reprint`: الموافقة وحدها — برمز صاحب orders.reprint. */
export const reprintSchema = z
  .object({
    approval: z.object({ pin: z.unknown() }).strict(),
  })
  .strict();

export type ReprintInput = z.infer<typeof reprintSchema>;
