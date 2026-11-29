import { z } from 'zod';

import { orderSchema } from './orders.js';

/**
 * شاشات المطبخ والنداء (M2-7): سؤال طابور المطبخ ومحتوى شاشة النداء.
 * طابور المطبخ هو طلبات الـOrderDto نفسها (بأسطرها ومحطاتها وحالاتها)،
 * فلا شكل ثانٍ يحاكيه؛ وشاشة النداء أرقامٌ فقط فحملها خفيف.
 */

/** سؤال `GET /kds/orders`: محطة الشاشة، أو `all` لعرض كل المحطات. */
export const kdsQueueQuerySchema = z
  .object({
    stationId: z
      .union([z.literal('all'), z.string().uuid()])
      .optional()
      .transform((value) => value ?? 'all'),
  })
  .strict();

export type KdsQueueQuery = z.infer<typeof kdsQueueQuerySchema>;

/**
 * هويةُ شاشة المطبخ كما يقرأها جهازها (M2-17): مسارٌ خلف `kds.read` لأن
 * الشاشة تُعرّف نفسها من جهازها — ومسارات `/kds-devices` الإدارية خلف
 * `branch.write` لا يملكه المطبخ. `stationId` هو ما تعلنه الشاشة في
 * مصافحة اللحظي وما تُصفّي به طابورها؛ null عرضُ كل المحطات.
 */
export const kdsScreenInfoSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    stationId: z.string().uuid().nullable(),
  })
  .strict();

export type KdsScreenInfoDto = z.infer<typeof kdsScreenInfoSchema>;

/** جواب `GET /board`: الأرقام الجاهزة للنداء، وعدد ما قيد التحضير. */
export const boardSchema = z
  .object({
    ready: z.array(
      z
        .object({
          orderId: z.string().uuid(),
          invoiceNumber: z.string().nullable(),
          /** الرقم القصير الذي يراه الزبون على الشاشة. */
          invoiceValue: z.number().int().nullable(),
        })
        .strict(),
    ),
    preparingCount: z.number().int(),
  })
  .strict();

export type BoardDto = z.infer<typeof boardSchema>;

// ---------------------------------------------------------------------------
// أفعال المطبخ (M2-8): تغيير حالة السطر، والإسقاط، والاسترجاع
// ---------------------------------------------------------------------------

/** جسم `PATCH /orders/:id/lines/:lineId`: الحالة الجديدة للسطر. */
export const linePatchSchema = z
  .object({
    lineStatus: z.enum(['cooking', 'ready']),
  })
  .strict();

export type LinePatchInput = z.infer<typeof linePatchSchema>;

/**
 * جسم `POST /kds/bump`: إسقاط سطور طلبٍ بعينه، أو كل ما تعده محطةٌ بعينها.
 * الاتحاد المتمايز يمنع الاثنين معاً ولا يقبل ثالثاً.
 */
export const bumpSchema = z.discriminatedUnion('target', [
  z.object({ target: z.literal('order'), orderId: z.string().uuid() }).strict(),
  z
    .object({ target: z.literal('station'), stationId: z.string().uuid() })
    .strict(),
]);

export type BumpInput = z.infer<typeof bumpSchema>;

/** جواب الإسقاط: الطلبات التي لمست بعد أسطرها وحالاتها. */
export const bumpResponseSchema = z
  .object({
    orders: z.array(orderSchema),
  })
  .strict();

export type BumpResponseDto = z.infer<typeof bumpResponseSchema>;
