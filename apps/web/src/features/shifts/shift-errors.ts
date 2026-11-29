import { ERROR_CODES, type ErrorCode } from '@ros/shared/errors';

import { ApiError } from '../../app/api-error.js';

/**
 * رسائلُ فشل الوردية والنقد (M3-6): مفتاحُ i18n تترجمه الشاشة. أكوادُ
 * الخادم الثابتة تُترجم كلٌّ بما يناسبها، وكلُّ ما عداه يسقط على السطر العام.
 */
export function describeShiftErrorKey(error: unknown): string {
  const code =
    error instanceof ApiError ? (error.code as ErrorCode) : undefined;

  switch (code) {
    case ERROR_CODES.approvalDenied:
      return 'shift.approvalDenied';
    case ERROR_CODES.shiftAlreadyOpen:
      return 'shift.alreadyOpen';
    case ERROR_CODES.shiftNotOpen:
      return 'shift.notOpen';
    case ERROR_CODES.shiftRequired:
      return 'shift.required';
    case ERROR_CODES.shiftNotFound:
      return 'shift.notFound';
    case ERROR_CODES.cashMovementInvalid:
      return 'shift.movementInvalid';
    case ERROR_CODES.httpForbidden:
      return 'shift.forbidden';
    case ERROR_CODES.networkUnreachable:
      return 'admin.errors.network';
    default:
      return 'shift.unexpected';
  }
}
