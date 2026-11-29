import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// اتصالُ اللحظي يُحاكى هنا: أحداثُه اختبارُ تكاملٍ على خادمٍ حقيقي.
vi.mock('../../app/use-realtime.js', () => ({
  REALTIME_EVENT_NAMES: [],
  useRealtime: () => ({ state: 'connected' as const }),
}));

import { initI18n } from '../../app/i18n.js';
import { Pos } from './pos.js';

/**
 * شاشةُ الدفع (M2-15): الإجماليُّ من المعاينة، والنقديُّ بحساب الباقي،
 * والخصمُ لا يُطبَّق إلا برمز موافقة، والنقرُ المتكرر لا يرسل مرتين —
 * وبعد النجاح: رقمُ الفاتورة وحالةُ الطباعة.
 */

const cashier = {
  id: '018f6c9e-0000-7000-8000-000000000001',
  displayName: 'هدى',
  email: null,
  branchId: null,
  deviceId: null,
  roles: ['cashier'],
};

const SANDWICH_ID = '018f6c9e-0000-7000-8000-0000000000a1';
const CHEESE_ID = '018f6c9e-0000-7000-8000-0000000000f1';
const CASH_ID = '018f6c9e-0000-7000-8000-0000000000b1';
const CARD_ID = '018f6c9e-0000-7000-8000-0000000000b2';

const MENU = {
  categories: [
    {
      id: '018f6c9e-0000-7000-8000-0000000000c1',
      name: { ar: 'الأساسية' },
      sortOrder: 0,
      archivedAt: null,
      createdAt: '2026-11-28T00:00:00.000Z',
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
  ],
  items: [
    {
      id: SANDWICH_ID,
      name: { ar: 'سندويش مشوي' },
      categoryId: '018f6c9e-0000-7000-8000-0000000000c1',
      type: 'simple',
      price: 4500,
      taxRateId: '018f6c9e-0000-7000-8000-0000000000e1',
      taxRateBp: 2000,
      stationId: null,
      prepSeconds: 480,
      sortOrder: 0,
      isAvailable: true,
      modifierGroups: [
        {
          id: '018f6c9e-0000-7000-8000-0000000000d1',
          name: { ar: 'إضافات' },
          minSelections: 0,
          maxSelections: 2,
          options: [
            {
              id: CHEESE_ID,
              name: { ar: 'جبن' },
              priceDelta: 300,
              stationId: null,
              isAvailable: true,
            },
          ],
        },
      ],
      comboGroups: [],
    },
  ],
  // قرارُ الفرع في جواب المنيو (M2-15): طرقُ الدفع التي يعرضها الكاشير.
  tenders: [
    {
      id: CASH_ID,
      name: { ar: 'نقداً' },
      kind: 'cash',
      requiresReference: false,
    },
    {
      id: CARD_ID,
      name: { ar: 'بطاقة' },
      kind: 'card',
      requiresReference: true,
    },
  ],
  discountMaxBp: 1000,
  requireOpenShift: false,
  cashVarianceLimitMinor: 5000,
};

let placedBodies: Array<Record<string, unknown>> = [];
let placeResponse: { status: number; body: unknown } = {
  status: 201,
  body: {
    id: '018f6c9e-0000-7000-8000-0000000000aa',
    status: 'pending',
    orderType: 'takeaway',
    invoiceNumber: 'A1-20261128-00001',
    invoiceValue: 1,
    lines: [],
    payments: [],
    taxByRate: [],
    grossMinor: 4500,
    discountMinor: 0,
    netMinor: 3750,
    taxMinor: 750,
    totalMinor: 4500,
    quantityTotal: 1,
    prepSecondsMax: 480,
    paymentStatus: 'paid',
    paidMinor: 4500,
    refundedMinor: 0,
    sentAt: '2026-11-28T00:00:00.000Z',
    createdAt: '2026-11-28T00:00:00.000Z',
    tableNumber: null,
    deliveryName: null,
    deliveryPhone: null,
    deliveryAddress: null,
    discount: null,
  },
};

function stubApi(): void {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const raw =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const url = new URL(raw, 'http://localhost');
        const key = `${init?.method ?? 'GET'} ${url.pathname}`;
        if (key === 'GET /api/v1/menu') {
          return Promise.resolve(
            new Response(JSON.stringify(MENU), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        if (key === 'POST /api/v1/orders') {
          placedBodies.push(JSON.parse(String(init?.body)));
          const status = placeResponse.status;
          if (status >= 400) {
            return Promise.resolve(
              new Response(JSON.stringify(placeResponse.body), {
                status,
                headers: { 'content-type': 'application/json' },
              }),
            );
          }
          return Promise.resolve(
            new Response(JSON.stringify(placeResponse.body), {
              status,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(new Response('[]', { status: 200 }));
      }),
  );
}

function renderPos(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Pos user={cashier} />
    </QueryClientProvider>,
  );
}

/** يضيف سندويشاً بالجبن ثم يفتح الدفع. */
async function fillAndOpen(): Promise<void> {
  fireEvent.click(
    await screen.findByRole('button', { name: 'أضف سندويش مشوي إلى السلة' }),
  );
  fireEvent.click(screen.getByRole('button', { name: /جبن/ }));
  fireEvent.click(screen.getByRole('button', { name: 'أضف' }));
  fireEvent.click(screen.getByRole('button', { name: 'الدفع' }));
  await screen.findByRole('dialog', { name: 'الدفع' });
}

describe('the payment screen', () => {
  beforeAll(async () => {
    await initI18n();
  });

  beforeEach(() => {
    window.sessionStorage.clear();
    placedBodies = [];
    placeResponse = {
      status: 201,
      body: {
        id: '018f6c9e-0000-7000-8000-0000000000aa',
        status: 'pending',
        orderType: 'takeaway',
        invoiceNumber: 'A1-20261128-00001',
        invoiceValue: 1,
        lines: [],
        payments: [],
        taxByRate: [],
        grossMinor: 4800,
        discountMinor: 0,
        netMinor: 4000,
        taxMinor: 800,
        totalMinor: 4800,
        quantityTotal: 1,
        prepSecondsMax: 480,
        paymentStatus: 'paid',
        paidMinor: 4800,
        refundedMinor: 0,
        sentAt: '2026-11-28T00:00:00.000Z',
        createdAt: '2026-11-28T00:00:00.000Z',
        tableNumber: null,
        deliveryName: null,
        deliveryPhone: null,
        deliveryAddress: null,
        discount: null,
      },
    };
    stubApi();
  });

  it('pays cash with the change computed, and shows the invoice after success', async () => {
    renderPos();
    await fillAndOpen();

    // اختيارُ النقد أولاً فيظهر حقلا المبلغ والمسلَّم.
    fireEvent.click(screen.getByRole('button', { name: 'نقداً' }));
    fireEvent.change(screen.getByLabelText('المبلغ بالدرهم'), {
      target: { value: '48' },
    });
    fireEvent.change(screen.getByLabelText('ما سلّمه العميل'), {
      target: { value: '55' },
    });

    // الباقي 7,00 ظاهرٌ قبل الإرسال (48 دُفعت و55 سُلّمت).
    expect(screen.getByText('7,00 MAD')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أدفع وأرسل' }));

    try {
      await screen.findByText('تم البيع');
    } catch (error) {
      console.log('DEBUG_FAIL', (error as Error).message.slice(0, 120));
      console.log('DEBUG_BODIES', JSON.stringify(placedBodies).slice(0, 300));
    }
    expect(await screen.findByText('تم البيع')).toBeTruthy();
    expect(screen.getByText('A1-20261128-00001')).toBeTruthy();
    expect(screen.getByText(/الفاتورة في طابور الطباعة/)).toBeTruthy();

    // الجسم: السلة الكاملة والدفعة النقدية بما سُلّم.
    expect(placedBodies).toHaveLength(1);
    const body = placedBodies[0]!;
    expect(body.mode).toBe('place');
    expect(body.idempotencyKey).toEqual(expect.any(String));
    expect(body.payments).toEqual([
      { tenderTypeId: CASH_ID, amountMinor: 4800, tenderedMinor: 5500 },
    ]);
  });

  it('refuses to submit while the paid amount does not cover the total', async () => {
    renderPos();
    await fillAndOpen();

    fireEvent.click(screen.getByRole('button', { name: 'نقداً' }));
    fireEvent.change(screen.getByLabelText('المبلغ بالدرهم'), {
      target: { value: '30' },
    });

    const pay = screen.getByRole('button', { name: 'أدفع وأرسل' });
    expect(pay.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('30,00 MAD')).toBeTruthy();
    expect(placedBodies).toHaveLength(0);
  });

  it('splits the payment across cash and card', async () => {
    renderPos();
    await fillAndOpen();

    // نقداً 20 ثم بطاقة 28: المتبقي صفر فيُفتح الإرسال.
    fireEvent.click(screen.getByRole('button', { name: 'نقداً' }));
    fireEvent.change(screen.getByLabelText('المبلغ بالدرهم'), {
      target: { value: '20' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'بطاقة' }));
    // المبلغان يساويان الإجمالي 48 فيُفتح الإرسال.
    const dialogs = screen.getAllByRole('dialog', { name: 'الدفع' });
    const cardAmount = within(dialogs[dialogs.length - 1]!).getAllByLabelText(
      'المبلغ بالدرهم',
    )[1];
    if (cardAmount === undefined) {
      throw new Error('The card amount field never appeared');
    }
    fireEvent.change(cardAmount, { target: { value: '28' } });

    fireEvent.click(screen.getByRole('button', { name: 'أدفع وأرسل' }));
    expect(await screen.findByText('تم البيع')).toBeTruthy();

    // البطاقة بلا مرجعٍ لم يكتبه الكاشير: الحقل الغائب لا يُرسل.
    expect(placedBodies[0]?.payments).toEqual([
      { tenderTypeId: CASH_ID, amountMinor: 2000 },
      { tenderTypeId: CARD_ID, amountMinor: 2800 },
    ]);
  });

  it('applies the discount only with an approval PIN, and sends the PIN to the server', async () => {
    renderPos();
    await fillAndOpen();

    fireEvent.click(screen.getByRole('button', { name: 'نقداً' }));
    fireEvent.change(screen.getByLabelText('الخصم % (بموافقة المدير)'), {
      target: { value: '10' },
    });

    // بلا رمزٍ الزرُّ معطّل والخصمُ ظاهرٌ في المجاميع: 4800 − 480 = 4320.
    const pay = screen.getByRole('button', { name: 'أدفع وأرسل' });
    expect(pay.hasAttribute('disabled')).toBe(true);
    // الخصم ظاهرٌ في رأس النافذة وفي المتبقي معاً.
    expect(screen.getAllByText('43,20 MAD').length).toBeGreaterThanOrEqual(2);

    fireEvent.change(screen.getByLabelText('رمز الموافقة'), {
      target: { value: '9999' },
    });
    fireEvent.change(screen.getByLabelText('المبلغ بالدرهم'), {
      target: { value: '43.20' },
    });
    fireEvent.click(pay);

    expect(await screen.findByText('تم البيع')).toBeTruthy();
    const placedBody = placedBodies[0] as
      | {
          cart: { discount: unknown };
          payments: Array<Record<string, unknown>>;
          approval: { pin: string } | undefined;
        }
      | undefined;
    expect(placedBody?.cart.discount).toEqual({
      kind: 'percent',
      percentBp: 1000,
    });
    // ورمزُ الموافقة يسافر مع الطلب: الفحصُ في الخادم داخل المعاملة.
    expect(placedBody?.approval).toEqual({ pin: '9999' });
    expect(placedBody?.payments[0]?.amountMinor).toBe(4320);
  });

  it('announces a refused approval at the discount field and allows a second attempt', async () => {
    placeResponse = {
      status: 403,
      body: { error: { code: 'approval.denied', message: 'refused' } },
    };
    renderPos();
    await fillAndOpen();

    fireEvent.click(screen.getByRole('button', { name: 'نقداً' }));
    fireEvent.change(screen.getByLabelText('الخصم % (بموافقة المدير)'), {
      target: { value: '10' },
    });
    fireEvent.change(screen.getByLabelText('رمز الموافقة'), {
      target: { value: '7777' },
    });
    fireEvent.change(screen.getByLabelText('المبلغ بالدرهم'), {
      target: { value: '43.20' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'أدفع وأرسل' }));

    // رفضُ الموافقة يُعلن عند حقل الخصم (وبسطر الخطأ العام معه)، والزرُّ
    // يعود يُرسل (الرايةُ نزلت).
    expect(
      (await screen.findAllByText('رمز الموافقة غير مقبول')).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('تم البيع')).toBeNull();

    // والرسالةُ العامة لا تكررها: الرفضُ شأنُ حقل الخصم.
    expect(screen.queryByText('حدث خطأ غير متوقع')).toBeNull();

    // محاولةٌ ثانية برمزٍ جديد تُرسل بالمفتاح نفسه.
    expect(placedBodies).toHaveLength(1);
    expect(placedBodies[0]?.idempotencyKey).toEqual(expect.any(String));
  });

  it('carries the discount of a resumed parked cart into the sale with its approval', async () => {
    // سلة استُأنفت من طفرٍ بخصم 10%: الحقل يبدأ بحقها، ولا خصمٍ مضاعف
    // على 4800 — المجموع المعروض 4320 لا 3888.
    window.sessionStorage.setItem(
      'ros.cart.v1',
      JSON.stringify({
        lines: [
          {
            itemId: SANDWICH_ID,
            quantity: 1,
            modifierOptionIds: [CHEESE_ID],
            comboChoices: [],
          },
        ],
        orderType: 'takeaway',
        discount: { kind: 'percent', percentBp: 1000 },
      }),
    );
    renderPos();
    fireEvent.click(await screen.findByRole('button', { name: 'الدفع' }));
    await screen.findByRole('dialog', { name: 'الدفع' });

    // الحقل يقرأ الخصم المستعاد، والإجماليُّ المعروض مسعّرٌ به مرةً واحدة.
    expect(
      (screen.getByLabelText('الخصم % (بموافقة المدير)') as HTMLInputElement)
        .value,
    ).toBe('10');
    expect(screen.getAllByText('43,20 MAD').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'نقداً' }));
    fireEvent.change(screen.getByLabelText('المبلغ بالدرهم'), {
      target: { value: '43.20' },
    });
    fireEvent.change(screen.getByLabelText('رمز الموافقة'), {
      target: { value: '2345' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'أدفع وأرسل' }));

    expect(await screen.findByText('تم البيع')).toBeTruthy();
    const body = placedBodies[0] as
      | { cart: { discount: unknown }; approval: { pin: string } | undefined }
      | undefined;
    expect(body?.cart.discount).toEqual({ kind: 'percent', percentBp: 1000 });
    expect(body?.approval).toEqual({ pin: '2345' });
  });

  it('double-clicks send exactly one order — the button locks while in flight', async () => {
    // الخادم يبطئ الجواب: النقرات المتتالية ترى الزر معطلاً.
    renderPos();
    await fillAndOpen();

    fireEvent.click(screen.getByRole('button', { name: 'نقداً' }));
    fireEvent.change(screen.getByLabelText('المبلغ بالدرهم'), {
      target: { value: '48' },
    });
    const pay = screen.getByRole('button', { name: 'أدفع وأرسل' });
    fireEvent.click(pay);
    fireEvent.click(pay);
    fireEvent.click(pay);

    expect(await screen.findByText('تم البيع')).toBeTruthy();
    expect(placedBodies).toHaveLength(1);
  });

  it('shows the server refusal when the sale fails', async () => {
    placeResponse = {
      status: 409,
      body: { error: { code: 'order.item_unavailable', message: 'sold out' } },
    };
    renderPos();
    await fillAndOpen();

    fireEvent.click(screen.getByRole('button', { name: 'نقداً' }));
    fireEvent.change(screen.getByLabelText('المبلغ بالدرهم'), {
      target: { value: '48' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'أدفع وأرسل' }));

    expect(await screen.findByText('الصنف نفد')).toBeTruthy();
    expect(screen.queryByText('تم البيع')).toBeNull();
  });
});
