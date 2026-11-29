import { describe, expect, it } from 'vitest';

import { AppError, ERROR_CODES } from '../errors.js';
import {
  kitchenLinesAllReady,
  LINE_ACTIONS,
  LINE_STATUSES,
  type LineAction,
  type LineStatus,
  ORDER_ACTIONS,
  ORDER_STATUSES,
  type OrderAction,
  type OrderStatus,
  transitionLine,
  transitionOrder,
} from './order-state.js';

/**
 * اختبار كل زوج (حالة، إجراء) كما تشترط المهمة: الجدول يسمّي الأزواج
 * الجائزة، وكل ما عداه مرفوض بالمفتاح الثابت نفسه — فلا زوج يبقى بلا حكم.
 */

const ALLOWED_ORDER: Partial<
  Record<OrderStatus, Partial<Record<OrderAction, OrderStatus>>>
> = {
  parked: { place: 'pending', void: 'voided' },
  pending: { prepare: 'preparing', void: 'voided' },
  preparing: { ready: 'ready', void: 'voided' },
  ready: { complete: 'completed', void: 'voided' },
  completed: {},
  voided: {},
};

/** زوج الجائز، وشروطه إن كان له شرط. */
function allowedOrder(
  status: OrderStatus,
  action: OrderAction,
): OrderStatus | undefined {
  return ALLOWED_ORDER[status]?.[action];
}

describe('transitionOrder — كل زوج من حالة وإجراء', () => {
  for (const status of ORDER_STATUSES) {
    for (const action of ORDER_ACTIONS) {
      const expected = allowedOrder(status, action);
      if (expected !== undefined) {
        it(`يجيز ${action} من ${status} إلى ${expected}`, () => {
          // الجائز يمر بلا شرط، و`ready` وحده ما يسأل عن سطور المطبخ.
          const context =
            action === 'ready' ? { allKitchenLinesReady: true } : undefined;
          expect(transitionOrder(status, action, context)).toBe(expected);
        });
      } else {
        it(`يرفض ${action} من ${status} بمفتاح الانتقال الثابت`, () => {
          try {
            transitionOrder(status, action, { allKitchenLinesReady: true });
            expect.unreachable(`${action} من ${status} كان يجب أن يُرفض`);
          } catch (error) {
            expect(error).toBeInstanceOf(AppError);
            expect((error as AppError).code).toBe(
              ERROR_CODES.orderInvalidTransition,
            );
          }
        });
      }
    }
  }

  it('لا يصير الطلب ready بجهوز جزئي: سطر مطبخ واحد لم يجز يرفض الدورة كلها', () => {
    try {
      transitionOrder('preparing', 'ready', { allKitchenLinesReady: false });
      expect.unreachable('كان يجب أن يُرفض');
    } catch (error) {
      expect((error as AppError).code).toBe(ERROR_CODES.orderLinesNotReady);
    }
    // وبلا سياق أصلاً: من نسى السؤال رُفض، لم يُجاز.
    try {
      transitionOrder('preparing', 'ready');
      expect.unreachable('كان يجب أن يُرفض');
    } catch (error) {
      expect((error as AppError).code).toBe(ERROR_CODES.orderLinesNotReady);
    }
    // وبجهوزهم جميعاً يمر.
    expect(
      transitionOrder('preparing', 'ready', { allKitchenLinesReady: true }),
    ).toBe('ready');
  });

  it('الإلغاء قبل التسليم فقط: من كل ما قبله يجيز، وبعده لا', () => {
    for (const status of ['parked', 'pending', 'preparing', 'ready'] as const) {
      expect(transitionOrder(status, 'void')).toBe('voided');
    }
    for (const status of ['completed', 'voided'] as const) {
      expect(() => transitionOrder(status, 'void')).toThrowError(AppError);
    }
  });
});

describe('kitchenLinesAllReady', () => {
  it('كلهم مجاهزون: صحيح، ومنهم ملغى لا يُنتظر', () => {
    expect(
      kitchenLinesAllReady([
        { status: 'ready' },
        { status: 'cancelled' },
        { status: 'ready' },
      ]),
    ).toBe(true);
  });

  it('سطر واحد لم يجز: خطأ، أياً كانت بقية الأسطر', () => {
    expect(
      kitchenLinesAllReady([
        { status: 'ready' },
        { status: 'cooking' },
        { status: 'pending' },
      ]),
    ).toBe(false);
  });

  it('طلب بلا سطور مطبخ جهوز بذاته', () => {
    expect(kitchenLinesAllReady([])).toBe(true);
    expect(kitchenLinesAllReady([{ status: 'cancelled' }])).toBe(true);
  });
});

/** أزواج السطر الجائزة، بنموذج الاختبار نفسه. */
const ALLOWED_LINE: Partial<
  Record<LineStatus, Partial<Record<LineAction, LineStatus>>>
> = {
  pending: { cook: 'cooking', ready: 'ready', cancel: 'cancelled' },
  cooking: { ready: 'ready', cancel: 'cancelled' },
  ready: {},
  cancelled: {},
};

describe('transitionLine — كل زوج من حالة وإجراء', () => {
  for (const status of LINE_STATUSES) {
    for (const action of LINE_ACTIONS) {
      const expected = ALLOWED_LINE[status]?.[action];
      if (expected !== undefined) {
        it(`يجيز ${action} من ${status} إلى ${expected}`, () => {
          expect(transitionLine(status, action)).toBe(expected);
        });
      } else {
        it(`يرفض ${action} من ${status} بمفتاح الانتقال الثابت`, () => {
          try {
            transitionLine(status, action);
            expect.unreachable(`${action} من ${status} كان يجب أن يُرفض`);
          } catch (error) {
            expect((error as AppError).code).toBe(
              ERROR_CODES.orderInvalidTransition,
            );
          }
        });
      }
    }
  }
});
