import { ERROR_CODES, type ErrorCode } from '@ros/shared/errors';

import { ApiError } from '../../app/api-error.js';

/**
 * ما تعرضه الشاشة حين تفشل المعاينة أو السلة: مفتاحُ i18n تترجمه الشاشة.
 * أكوادُ التسعير الثابتة تُترجم رسائلها، وكلُّ ما عداه — شبكةٌ مقطوعة
 * أو مفاجأة — يسقط على السطر العام.
 */
export function describeCartErrorKey(error: unknown): string {
  const code =
    error instanceof ApiError ? (error.code as ErrorCode) : undefined;

  switch (code) {
    case ERROR_CODES.orderItemUnavailable:
      return 'pos.error.itemUnavailable';
    case ERROR_CODES.networkUnreachable:
      return 'admin.errors.network';
    default:
      return 'pos.error.unexpected';
  }
}
