import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { AppError, ERROR_CODES, type ErrorCode } from '@ros/shared/errors';

/** The only part of an Express response the filter needs. Keeps Express types out of this file. */
interface HttpResponse {
  status(code: number): HttpResponse;
  json(body: unknown): void;
}

/** Stable code for errors raised by the framework itself rather than by our code. */
const CODE_BY_HTTP_STATUS: Readonly<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: ERROR_CODES.requestInvalid,
  [HttpStatus.UNAUTHORIZED]: ERROR_CODES.authUnauthenticated,
  [HttpStatus.FORBIDDEN]: ERROR_CODES.httpForbidden,
  [HttpStatus.NOT_FOUND]: ERROR_CODES.routeNotFound,
  [HttpStatus.METHOD_NOT_ALLOWED]: ERROR_CODES.methodNotAllowed,
  [HttpStatus.REQUEST_TIMEOUT]: ERROR_CODES.requestTimeout,
  [HttpStatus.PAYLOAD_TOO_LARGE]: ERROR_CODES.requestTooLarge,
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: ERROR_CODES.requestUnsupportedMediaType,
  [HttpStatus.TOO_MANY_REQUESTS]: ERROR_CODES.rateLimited,
};

/**
 * HTTP status of every AppError code. The Record type makes this exhaustive at
 * compile time, so a new code cannot ship without a status.
 */
const STATUS_BY_CODE: Readonly<Record<ErrorCode, number>> = {
  [ERROR_CODES.requestInvalid]: HttpStatus.BAD_REQUEST,
  [ERROR_CODES.authUnauthenticated]: HttpStatus.UNAUTHORIZED,
  [ERROR_CODES.httpForbidden]: HttpStatus.FORBIDDEN,
  [ERROR_CODES.routeNotFound]: HttpStatus.NOT_FOUND,
  [ERROR_CODES.methodNotAllowed]: HttpStatus.METHOD_NOT_ALLOWED,
  [ERROR_CODES.requestTimeout]: HttpStatus.REQUEST_TIMEOUT,
  [ERROR_CODES.requestTooLarge]: HttpStatus.PAYLOAD_TOO_LARGE,
  [ERROR_CODES.requestUnsupportedMediaType]: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
  [ERROR_CODES.rateLimited]: HttpStatus.TOO_MANY_REQUESTS,
  [ERROR_CODES.httpError]: HttpStatus.INTERNAL_SERVER_ERROR,
  [ERROR_CODES.validationFailed]: HttpStatus.BAD_REQUEST,
  [ERROR_CODES.internalUnexpected]: HttpStatus.INTERNAL_SERVER_ERROR,
  // Sign-in failures answer 401 like any other unauthenticated request; the code
  // in the body is what tells the client "wrong credentials" from "wait".
  [ERROR_CODES.authInvalidCredentials]: HttpStatus.UNAUTHORIZED,
  [ERROR_CODES.authAccountLocked]: HttpStatus.UNAUTHORIZED,
  [ERROR_CODES.authDeviceLocked]: HttpStatus.UNAUTHORIZED,
  [ERROR_CODES.setupRequired]: HttpStatus.CONFLICT,
  // Setup is a once-ever action: a second request is a client bug.
  [ERROR_CODES.setupCompleted]: HttpStatus.CONFLICT,
  // The action itself never ran: its approval failed before anything else.
  [ERROR_CODES.approvalDenied]: HttpStatus.FORBIDDEN,
  // A catalog row is missing in the caller's scope: gone, or someone else's.
  [ERROR_CODES.catalogNotFound]: HttpStatus.NOT_FOUND,
  // An active twin already holds the Arabic name: the client picks another.
  [ERROR_CODES.catalogNameTaken]: HttpStatus.CONFLICT,
  // Restoring a second default: the client must choose which one keeps it.
  [ERROR_CODES.catalogDefaultExists]: HttpStatus.CONFLICT,
  // Pointing a row at an archived one: the client picks an active row instead.
  [ERROR_CODES.catalogArchived]: HttpStatus.CONFLICT,
  // The same row linked twice: the editor sends the whole list, so a
  // duplicate is a client bug the request must fix before it saves.
  [ERROR_CODES.catalogAlreadyAttached]: HttpStatus.CONFLICT,
  // A meal cannot be a component of a meal, its own included: the client
  // picks a simple item instead.
  [ERROR_CODES.catalogComboCycle]: HttpStatus.CONFLICT,
  // Combo structure onto a simple item: create the item as a combo first.
  [ERROR_CODES.catalogComboExpected]: HttpStatus.CONFLICT,
  // A settings row is missing in the caller's scope: gone, or someone else's.
  [ERROR_CODES.settingsNotFound]: HttpStatus.NOT_FOUND,
  // A second tender type with a key the reports already group by.
  [ERROR_CODES.settingsTenderKeyTaken]: HttpStatus.CONFLICT,
  // Restoring a second default printer: the client must choose who keeps it.
  [ERROR_CODES.settingsDefaultExists]: HttpStatus.CONFLICT,
  // An upload past the 2 MB the server accepts.
  [ERROR_CODES.uploadTooLarge]: HttpStatus.PAYLOAD_TOO_LARGE,
  // Bytes no image decoder accepts, whatever their claimed type.
  [ERROR_CODES.uploadInvalidImage]: HttpStatus.BAD_REQUEST,
  // A stored image the branch never kept, or a name that cannot be one.
  [ERROR_CODES.uploadNotFound]: HttpStatus.NOT_FOUND,
  // A user row is missing in the caller's scope: gone, or someone else's.
  [ERROR_CODES.usersNotFound]: HttpStatus.NOT_FOUND,
  // A second user with the tenant's e-mail.
  [ERROR_CODES.usersEmailTaken]: HttpStatus.CONFLICT,
  // A second user with the tenant's PIN digest.
  [ERROR_CODES.usersPinUnavailable]: HttpStatus.CONFLICT,
  // مجال الطلب (M2-1). دورة الحالة حاكمة: انتقالٌ بلا جواز أو استرجاعٌ بلا
  // مدفوع أو فوقه أو دفعٌ فوق الإجمالي: تعارض مع وضع الطلب الآن، لا خطأ
  // صياغة في الجسم.
  [ERROR_CODES.orderInvalidTransition]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderLinesNotReady]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderRefundExceedsPaid]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderRefundWithoutPayment]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderPaymentExceedsTotal]: HttpStatus.CONFLICT,
  // التسعير (M2-2). السلة لا تلائم لقطة الكتالوج: معرفٌ لا يوجد إجابةُ
  // 404 نفسها، ونافدٌ أو مجموعة ناقصة أو سقفٌ تجاوز تعارضُ مع المنيو الحالي.
  [ERROR_CODES.orderItemUnknown]: HttpStatus.NOT_FOUND,
  [ERROR_CODES.orderItemUnavailable]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderQuantityInvalid]: HttpStatus.BAD_REQUEST,
  [ERROR_CODES.orderModifierRequired]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderModifierMaxExceeded]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderOptionUnknown]: HttpStatus.NOT_FOUND,
  [ERROR_CODES.orderComboChoiceInvalid]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderComboChoiceMissing]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderDiscountInvalid]: HttpStatus.BAD_REQUEST,
  // الطلبات (M2-4). طلب مجهول في نطاق المستدعي إجابةُ 404 نفسها، وطريقة دفع
  // لا يملكها الفرع أو مؤرشفة إجابةٌ عن هوية المرجع، والدفعات التي لا تساوي
  // الإجمالي تعارضٌ مع «البيع يُدفع كاملاً».
  [ERROR_CODES.orderNotFound]: HttpStatus.NOT_FOUND,
  [ERROR_CODES.orderTenderUnknown]: HttpStatus.NOT_FOUND,
  [ERROR_CODES.orderTenderArchived]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderPaymentIncomplete]: HttpStatus.CONFLICT,
  [ERROR_CODES.orderDeliveryRateMissing]: HttpStatus.CONFLICT,
  // المطبخ (M2-8). استرجاعٌ بلا إسقاط سابق: لا شيء يعاد، فالجواب 404.
  [ERROR_CODES.kdsNothingToRecall]: HttpStatus.NOT_FOUND,
  // شاشة مطبخ تسأل عن جهازها (M2-17): غائبٌ في نطاق المستدعي إجابةُ 404 نفسها.
  [ERROR_CODES.kdsDeviceUnknown]: HttpStatus.NOT_FOUND,

  // The shifts of M3-2. A shift asked by id answers 404 inside the caller's
  // scope; the state rules answer 409 (the action met a shift in another
  // state, or the till must open first); a shapeless cash movement is the
  // client's mistake and answers 400.
  [ERROR_CODES.shiftNotFound]: HttpStatus.NOT_FOUND,
  [ERROR_CODES.shiftAlreadyOpen]: HttpStatus.CONFLICT,
  [ERROR_CODES.shiftNotOpen]: HttpStatus.CONFLICT,
  [ERROR_CODES.shiftRequired]: HttpStatus.CONFLICT,
  [ERROR_CODES.cashMovementInvalid]: HttpStatus.BAD_REQUEST,
  // The pairing of M4-2. The one-time code is the credential: unknown answers
  // 401 like any other bad credential; a spent code and a taken branch code
  // are conflicts; an expired one answers 410 — it was real once and will
  // not come back. A branch that is already linked refuses a second pairing
  // with 409, and a cloud it cannot reach answers 502: the failure is on the
  // far side of the wire, not in this request.
  [ERROR_CODES.pairingCodeInvalid]: HttpStatus.UNAUTHORIZED,
  [ERROR_CODES.pairingCodeUsed]: HttpStatus.CONFLICT,
  [ERROR_CODES.pairingCodeExpired]: HttpStatus.GONE,
  [ERROR_CODES.pairingBranchCodeTaken]: HttpStatus.CONFLICT,
  [ERROR_CODES.pairingAlreadyLinked]: HttpStatus.CONFLICT,
  [ERROR_CODES.pairingCloudUnreachable]: HttpStatus.BAD_GATEWAY,
  // The sync of M4-3. Pulling with no cloud to pull from is a state
  // conflict answered 409; writing settings while linked answers 403 with a
  // code of its own, so a screen can say "the cloud owns these now" instead
  // of "you may not"; a cloud caller that names no branch is the client's
  // mistake and answers 400.
  [ERROR_CODES.syncNotLinked]: HttpStatus.CONFLICT,
  [ERROR_CODES.settingsReadOnly]: HttpStatus.FORBIDDEN,
  [ERROR_CODES.branchRequired]: HttpStatus.BAD_REQUEST,
  // Client-raised codes. The server never answers with them, but the map must stay exhaustive.
  [ERROR_CODES.networkUnreachable]: HttpStatus.SERVICE_UNAVAILABLE,
  [ERROR_CODES.responseInvalid]: HttpStatus.BAD_GATEWAY,
};

function messageOf(exception: HttpException): string {
  const body: unknown = exception.getResponse();
  if (typeof body === 'string') {
    return body;
  }
  const message = (body as { message?: unknown }).message;
  if (typeof message === 'string') {
    return message;
  }
  return exception.message;
}

/**
 * One error shape for the whole API: `{ error: { code, message, details? } }`.
 * Anything that is not a known AppError or a framework HttpException is
 * answered with a generic 500, so internal messages never reach a client.
 */
@Catch()
export class AppExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(AppExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host
      .switchToHttp()
      .getResponse<HttpResponse | undefined>();
    // Exceptions outside HTTP (for example a socket gateway) have no response to write to.
    if (typeof response?.status !== 'function') {
      throw exception;
    }

    if (exception instanceof AppError) {
      const status =
        STATUS_BY_CODE[exception.code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
      if (status >= 500) {
        return this.unexpected(response, exception);
      }
      response.status(status).json({
        error: {
          code: exception.code,
          message: exception.message,
          details: exception.details,
        },
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      response.status(status).json({
        error: {
          code: CODE_BY_HTTP_STATUS[status] ?? ERROR_CODES.httpError,
          message: messageOf(exception),
        },
      });
      return;
    }

    this.unexpected(response, exception);
  }

  private unexpected(response: HttpResponse, exception: unknown): void {
    this.logger.error({ err: exception }, 'Unhandled exception');
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: {
        code: ERROR_CODES.internalUnexpected,
        message: 'Internal error',
      },
    });
  }
}
