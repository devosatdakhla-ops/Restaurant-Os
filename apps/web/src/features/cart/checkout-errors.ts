import { ERROR_CODES, type ErrorCode } from '@ros/shared/errors';

import { ApiError } from '../../app/api-error.js';

/**
 * رسائلُ فشل الدفع (M2-15): مفتاحُ i18n تترجمه الشاشة. أكوادُ الطلبات
 * الثابتة تُترجم كلٌّ بما يناسبها، وكلُّ ما عداه يسقط على السطر العام.
 */
export function describeCheckoutErrorKey(error: unknown): string {
  const code =
    error instanceof ApiError ? (error.code as ErrorCode) : undefined;

  switch (code) {
    case ERROR_CODES.orderItemUnavailable:
      return 'pos.error.itemUnavailable';
    case ERROR_CODES.orderPaymentIncomplete:
      return 'pos.checkout.paymentIncomplete';
    case ERROR_CODES.orderPaymentExceedsTotal:
      return 'pos.checkout.paymentExceedsTotal';
    case ERROR_CODES.orderTenderUnknown:
    case ERROR_CODES.orderTenderArchived:
      return 'pos.checkout.tenderProblem';
    case ERROR_CODES.orderDiscountInvalid:
      return 'pos.checkout.discountTooHigh';
    case ERROR_CODES.orderInvalidTransition:
      return 'pos.checkout.paymentIncomplete';
    case ERROR_CODES.approvalDenied:
      return 'pos.checkout.approvalDenied';
    case ERROR_CODES.networkUnreachable:
      return 'admin.errors.network';
    default:
      return 'pos.error.unexpected';
  }
}
