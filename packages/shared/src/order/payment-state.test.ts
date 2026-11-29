import { describe, expect, it } from 'vitest';

import { AppError, ERROR_CODES } from '../errors.js';
import {
  applyRefund,
  PAYMENT_STATUSES,
  type PaymentLedger,
  recordPayment,
  unpaidLedger,
} from './payment-state.js';

/**
 * دفتر الدفع محسوب من الأرقام: فاختبار كل زوج (حالة، إجراء) هنا اختبار لكل
 * وضع دفتر ممكن مع دفعٍ واسترجاعٍ — الجائز يمر بحالته الصحيحة، والمرفوض
 * بمفتاحه الثابت.
 */

/** دفتر بمبالغ جاهزة: إجمالي 10000 (100 درهم). */
function ledgerOf(overrides: Partial<PaymentLedger>): PaymentLedger {
  return {
    status: 'unpaid',
    paidMinor: 0,
    refundedMinor: 0,
    totalMinor: 10_000,
    ...overrides,
  };
}

describe('recordPayment', () => {
  it('دفعات متتالية: unpaid ثم partially_paid ثم paid عند بلوغ الإجمالي', () => {
    let ledger = unpaidLedger(10_000);
    expect(ledger.status).toBe('unpaid');

    ledger = recordPayment(ledger, 4_000);
    expect(ledger).toMatchObject({
      status: 'partially_paid',
      paidMinor: 4_000,
    });

    ledger = recordPayment(ledger, 6_000);
    expect(ledger).toMatchObject({ status: 'paid', paidMinor: 10_000 });
  });

  it('دفعة واحدة كاملة: unpaid إلى paid مباشرة', () => {
    const ledger = recordPayment(unpaidLedger(10_000), 10_000);
    expect(ledger.status).toBe('paid');
  });

  it('فوق الإجمالي رفض بثابت خاص، وبلا زحف على الرقم', () => {
    const ledger = recordPayment(unpaidLedger(10_000), 8_000);
    try {
      recordPayment(ledger, 3_000);
      expect.unreachable('كان يجب أن يُرفض');
    } catch (error) {
      expect((error as AppError).code).toBe(
        ERROR_CODES.orderPaymentExceedsTotal,
      );
    }
    // والدفتر لم يتغير: الرفض لا يكتب.
    expect(ledger.paidMinor).toBe(8_000);
  });

  it('مبلغ غير صحيح: صفري أو سالب أو كسري يرفض برمز التحقق', () => {
    for (const amount of [0, -5, 1.5]) {
      try {
        recordPayment(unpaidLedger(10_000), amount);
        expect.unreachable(`كان يجب أن يُرفض ${amount}`);
      } catch (error) {
        expect((error as AppError).code).toBe(ERROR_CODES.validationFailed);
      }
    }
  });

  it('مدفوع أو مُسترجَع لا يُدفع فيه ثانية: انتقال غير جائز بمفتاحه', () => {
    for (const status of ['paid', 'partially_refunded', 'refunded'] as const) {
      const ledger = ledgerOf({
        status,
        paidMinor: 10_000,
        refundedMinor: status === 'refunded' ? 10_000 : 0,
      });
      try {
        recordPayment(ledger, 1_000);
        expect.unreachable(`كان يجب أن يُرفض الدفع على ${status}`);
      } catch (error) {
        expect((error as AppError).code).toBe(
          ERROR_CODES.orderInvalidTransition,
        );
      }
    }
  });
});

describe('applyRefund', () => {
  it('استرجاع جزئي ثم كامل: paid ثم partially_refunded ثم refunded', () => {
    let ledger = ledgerOf({ status: 'paid', paidMinor: 10_000 });

    ledger = applyRefund(ledger, 2_500);
    expect(ledger).toMatchObject({
      status: 'partially_refunded',
      refundedMinor: 2_500,
    });

    ledger = applyRefund(ledger, 7_500);
    expect(ledger).toMatchObject({ status: 'refunded', refundedMinor: 10_000 });
  });

  it('الاسترجاع بعد الدفع فقط: unpaid بلا مدفوع يرفض بثابته', () => {
    try {
      applyRefund(unpaidLedger(10_000), 1_000);
      expect.unreachable('كان يجب أن يُرفض');
    } catch (error) {
      expect((error as AppError).code).toBe(
        ERROR_CODES.orderRefundWithoutPayment,
      );
    }
  });

  it('الاسترجاع لا يتجاوز المدفوع: ما فاض رُفض والدفتر باقٍ', () => {
    const ledger = applyRefund(
      ledgerOf({ status: 'paid', paidMinor: 10_000 }),
      8_000,
    );
    try {
      applyRefund(ledger, 3_000);
      expect.unreachable('كان يجب أن يُرفض');
    } catch (error) {
      expect((error as AppError).code).toBe(ERROR_CODES.orderRefundExceedsPaid);
    }
    expect(ledger.refundedMinor).toBe(8_000);
  });

  it('مدفوع جزئي يُسترجع منه: الحالة حساب الأرقام لا شعارات', () => {
    const ledger = ledgerOf({ status: 'partially_paid', paidMinor: 4_000 });
    const refunded = applyRefund(ledger, 4_000);
    expect(refunded.status).toBe('refunded');

    const partial = applyRefund(ledger, 1_000);
    expect(partial.status).toBe('partially_refunded');
  });

  it('مبلغ غير صحيح: صفري أو سالب أو كسري يرفض برمز التحقق', () => {
    const ledger = ledgerOf({ status: 'paid', paidMinor: 10_000 });
    for (const amount of [0, -1, 2.25]) {
      try {
        applyRefund(ledger, amount);
        expect.unreachable(`كان يجب أن يُرفض ${amount}`);
      } catch (error) {
        expect((error as AppError).code).toBe(ERROR_CODES.validationFailed);
      }
    }
  });

  it('مصفوفة كل حالة مع كل إجراء: الجائز حالته، والمرفوض مفتاحه', () => {
    const fixtures: Record<(typeof PAYMENT_STATUSES)[number], PaymentLedger> = {
      unpaid: unpaidLedger(10_000),
      partially_paid: ledgerOf({ status: 'partially_paid', paidMinor: 4_000 }),
      paid: ledgerOf({ status: 'paid', paidMinor: 10_000 }),
      partially_refunded: ledgerOf({
        status: 'partially_refunded',
        paidMinor: 10_000,
        refundedMinor: 2_000,
      }),
      refunded: ledgerOf({
        status: 'refunded',
        paidMinor: 10_000,
        refundedMinor: 10_000,
      }),
    };

    for (const status of PAYMENT_STATUSES) {
      const ledger = fixtures[status];

      // الدفع: جائز على ما لم يُدفع بعد.
      if (status === 'unpaid' || status === 'partially_paid') {
        const paid = recordPayment(ledger, 1_000);
        expect(['partially_paid', 'paid']).toContain(paid.status);
      } else {
        expect(() => recordPayment(ledger, 1_000)).toThrowError(AppError);
      }

      // الاسترجاع: جائز بمدفوعٍ ولم يستنفده كلَّه.
      const canRefund = ledger.paidMinor > ledger.refundedMinor;
      if (canRefund) {
        const refunded = applyRefund(ledger, 1_000);
        expect(['partially_refunded', 'refunded']).toContain(refunded.status);
      } else {
        try {
          applyRefund(ledger, 1_000);
          expect.unreachable(`الاسترجاع على ${status} كان يجب أن يُرفض`);
        } catch (error) {
          // unpaid: بلا مدفوع أصلاً؛ refunded: استُنفد المدفوع.
          expect([
            ERROR_CODES.orderRefundWithoutPayment,
            ERROR_CODES.orderRefundExceedsPaid,
          ]).toContain((error as AppError).code);
        }
      }
    }
  });
});
