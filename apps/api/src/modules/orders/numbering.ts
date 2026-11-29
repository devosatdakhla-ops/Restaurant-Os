import type { Db } from '@ros/db';
import { sql } from 'drizzle-orm';

import type { OrderScope } from './orders.repository.js';

/**
 * الترقيم (§5.10): قيمة الفاتورة من `sequences` داخل معاملة الطلب نفسها،
 * والرقم من قالب الفرع. التخصيص `INSERT … ON CONFLICT DO UPDATE … RETURNING`
 * فيأخذ المتسابقان رقمين بلا انتظار ولا ثنٍّ، وأول تخصيص في يوم الفرع هو 1.
 */

/** يوم الخدمة بصيغة `YYYYMMDD` على ساعة الفرع المحلية، كما يملأ القالبُ مَوْضعَه. */
export function dayOf(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

/**
 * يملأ قالب الفاتورة: `{BRANCH}` بكود الفرع، و`{YYYYMMDD}` باليوم، و
 * `{SEQ:00000}` بالقيمة مبطّنة على عدد الأصفار — وقيمةٌ أطول من الموضع
 * تُكتب كما هي فلا رقم يُقصّ صمتاً.
 */
export function formatInvoiceNumber(
  template: string,
  branchCode: string,
  day: string,
  value: number,
): string {
  return template
    .replaceAll('{BRANCH}', branchCode)
    .replaceAll('{YYYYMMDD}', day)
    .replaceAll(/\{SEQ:(0+)\}/g, (_match, zeros: string) =>
      String(value).padStart(zeros.length, '0'),
    );
}

/**
 * يأخذ قيمة الفاتورة القادمة للفرع في هذا اليوم، داخل معاملة المستدعي.
 * الصف يُنشأ بقيمة 1 مباشرة، ويزيد على التعارض — فالقيمة المعادة هي رقم
 * هذا الطلب لا رقم سابق.
 */
export async function allocateInvoiceValue(
  executor: Db,
  scope: OrderScope,
  day: string,
): Promise<number> {
  const result = await executor.execute(
    sql`insert into sequences (tenant_id, branch_id, scope, day, value)
      values (${scope.tenantId}, ${scope.branchId}, 'invoice', ${day}, 1)
      on conflict (branch_id, scope, day)
      do update set value = sequences.value + 1, updated_at = now()
      returning value`,
  );
  const rows = result.rows as Array<{ value: number }>;
  const value = rows[0]?.value;
  if (value === undefined) {
    throw new Error('The invoice sequence allocation answered no value');
  }
  return value;
}
