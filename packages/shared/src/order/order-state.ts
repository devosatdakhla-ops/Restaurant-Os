import { AppError, ERROR_CODES } from '../errors.js';

/**
 * دورة حياة الطلب وسطر المطبخ (M2-1)، نقية كما جاءت المواصفة §3.2:
 *
 * - **التنفيذ:** `parked` (سلة مؤجلة) ← `pending` ← `preparing` ← `ready` ←
 *   `completed`، و`voided` من كل ما قبل التسليم.
 * - **سطر المطبخ:** `pending` ← `cooking` ← `ready`، و`cancelled` قبل الجهوز.
 *
 * الانتقال غير الجائز يرمي `order.invalid_transition` بمفتاح ثابت، فيُرفض في
 * الخادم والواجهة على السواء — الحالة هي الحاكمة لا الطبقة التي نادت. وطلب
 * لا يصير `ready` إلا بجهوز كل سطور المطبخ غير الملغاة، وإلا رُفض بـ
 * `order.lines_not_ready`.
 */

/** حالات تنفيذ الطلب، بترتيب الدورة. */
export const ORDER_STATUSES = [
  'parked',
  'pending',
  'preparing',
  'ready',
  'completed',
  'voided',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** الإجراءات التي يمكن أن يطلبها طرف من أطراف الدورة. */
export const ORDER_ACTIONS = [
  'place',
  'prepare',
  'ready',
  'complete',
  'void',
] as const;

export type OrderAction = (typeof ORDER_ACTIONS)[number];

/** ما يحتاجه إجراء `ready` للحكم: هل جهز كل سطر مطبخ غير ملغى؟ */
export interface OrderReadyContext {
  allKitchenLinesReady: boolean;
}

/** جدول الانتقالات الجائزة. ما ليس في الجدول مرفوض. */
const ORDER_TRANSITIONS: Readonly<
  Record<OrderStatus, Partial<Record<OrderAction, OrderStatus>>>
> = {
  parked: { place: 'pending', void: 'voided' },
  pending: { prepare: 'preparing', void: 'voided' },
  preparing: { ready: 'ready', void: 'voided' },
  ready: { complete: 'completed', void: 'voided' },
  // تسلَّم أو أُلغي: دورته انتهت، والاسترجاع طريقُ دفعه لا حالة تنفيذه.
  completed: {},
  voided: {},
};

/**
 * يطبق الإجراء على الحالة، أو يرفض بمفتاح ثابت. الإجراء `ready` يشترط
 * `allKitchenLinesReady` من السياق، فالحالة وحدها لا تكفيه للحكم.
 */
export function transitionOrder(
  status: OrderStatus,
  action: OrderAction,
  context?: OrderReadyContext,
): OrderStatus {
  const next = ORDER_TRANSITIONS[status][action];
  if (next === undefined) {
    throw new AppError(
      ERROR_CODES.orderInvalidTransition,
      `No ${action} from ${status}`,
      {
        details: { status, action },
      },
    );
  }
  if (action === 'ready' && context?.allKitchenLinesReady !== true) {
    throw new AppError(
      ERROR_CODES.orderLinesNotReady,
      'A kitchen line that is not cancelled is not ready yet',
      { details: { status, action } },
    );
  }
  return next;
}

// ---------------------------------------------------------------------------
// سطر المطبخ
// ---------------------------------------------------------------------------

/** حالات سطر المطبخ. */
export const LINE_STATUSES = [
  'pending',
  'cooking',
  'ready',
  'cancelled',
] as const;

export type LineStatus = (typeof LINE_STATUSES)[number];

/** إجراءات السطر. */
export const LINE_ACTIONS = ['cook', 'ready', 'cancel'] as const;

export type LineAction = (typeof LINE_ACTIONS)[number];

const LINE_TRANSITIONS: Readonly<
  Record<LineStatus, Partial<Record<LineAction, LineStatus>>>
> = {
  pending: { cook: 'cooking', ready: 'ready', cancel: 'cancelled' },
  cooking: { ready: 'ready', cancel: 'cancelled' },
  // مجاهزٌ لا يُلغى: طريقه الاسترجاعُ بعد التسليم، لا إلغاء السطر.
  ready: {},
  cancelled: {},
};

/** يطبق إجراء السطر، أو يرفض بمفتاح الانتقال الثابت. */
export function transitionLine(
  status: LineStatus,
  action: LineAction,
): LineStatus {
  const next = LINE_TRANSITIONS[status][action];
  if (next === undefined) {
    throw new AppError(
      ERROR_CODES.orderInvalidTransition,
      `No ${action} from ${status}`,
      {
        details: { status, action },
      },
    );
  }
  return next;
}

/**
 * هل جهز كل سطر مطبخ غير ملغى؟ هو شرط انتقال الطلب إلى `ready`، والسطر
 * الملغى لا يُنتظر، والطلب بلا سطور مطبخ جهوزٌ بذاته.
 */
export function kitchenLinesAllReady(
  lines: ReadonlyArray<{ status: LineStatus }>,
): boolean {
  return lines.every(
    (line) => line.status === 'ready' || line.status === 'cancelled',
  );
}
