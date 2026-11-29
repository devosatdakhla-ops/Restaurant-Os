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
 * لوحةُ عمليات الكاشير (M2-16): قائمةُ الطلبات بالعدّ، وفتحُ سطرٍ يكشف
 * أفعالَه، والإلغاءُ يتطلب سبباً ورمزَ موافقة، وإعادةُ الطباعة likewise —
 * والرفضُ يظهر من كود الخادم.
 */

const cashier = {
  id: '018f6c9e-0000-7000-8000-000000000001',
  displayName: 'هدى',
  email: null,
  branchId: null,
  deviceId: null,
  roles: ['cashier'],
};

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
      id: '018f6c9e-0000-7000-8000-0000000000a1',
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
      modifierGroups: [],
      comboGroups: [],
    },
  ],
  // قرارُ الفرع في جواب المنيو (M2-15): طرقُ الدفع وحدُّ الخصم.
  tenders: [],
  discountMaxBp: 1000,
  requireOpenShift: false,
  cashVarianceLimitMinor: 5000,
};

const PENDING_ORDER = {
  id: '018f6c9e-0000-7000-8000-0000000000b1',
  status: 'pending',
  orderType: 'takeaway',
  invoiceNumber: 'A1-20261128-00001',
  invoiceValue: 1,
  lines: [
    {
      id: '018f6c9e-0000-7000-8000-0000000000c1',
      lineNo: 1,
      kind: 'item',
      itemId: '018f6c9e-0000-7000-8000-0000000000a1',
      name: { ar: 'سندويش مشوي' },
      quantity: 1,
      unitPriceMinor: 4500,
      grossMinor: 4500,
      discountMinor: 0,
      netMinor: 3750,
      taxMinor: 750,
      taxRateId: '018f6c9e-0000-7000-8000-0000000000e1',
      taxRateBp: 2000,
      stationId: null,
      prepSeconds: 480,
      lineStatus: 'pending',
      options: [],
      comboChoices: [],
    },
  ],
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
};

const PARKED_ORDER = {
  id: '018f6c9e-0000-7000-8000-0000000000b2',
  status: 'parked',
  orderType: 'takeaway',
  invoiceNumber: null,
  invoiceValue: null,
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
  paymentStatus: 'unpaid',
  paidMinor: 0,
  refundedMinor: 0,
  sentAt: null,
  createdAt: '2026-11-28T00:00:00.000Z',
  tableNumber: null,
  deliveryName: null,
  deliveryPhone: null,
  deliveryAddress: null,
  discount: null,
};

let ordersResponse: unknown[] = [PENDING_ORDER, PARKED_ORDER];
const posted: Array<{ path: string; body: unknown }> = [];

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
            new Response(JSON.stringify(MENU), { status: 200 }),
          );
        }
        if (key === 'GET /api/v1/shifts/current') {
          return Promise.resolve(
            new Response(JSON.stringify({ shift: null }), { status: 200 }),
          );
        }
        if (key === 'GET /api/v1/orders') {
          return Promise.resolve(
            new Response(JSON.stringify(ordersResponse), { status: 200 }),
          );
        }
        if (key === 'GET /api/v1/tender-types') {
          return Promise.resolve(new Response('[]', { status: 200 }));
        }
        if (key.startsWith('POST')) {
          posted.push({
            path: url.pathname,
            body: JSON.parse(String(init?.body)),
          });
          // الإلغاء والاسترجاع يعيدان الطلب بعد الفعل؛ إعادةُ الطباعة معرّفَ مهمة.
          if (
            url.pathname.endsWith('/void') ||
            url.pathname.endsWith('/refund')
          ) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  ...PENDING_ORDER,
                  status: url.pathname.endsWith('/void')
                    ? 'voided'
                    : PENDING_ORDER.status,
                }),
                { status: 200 },
              ),
            );
          }
          if (url.pathname.endsWith('/reprint')) {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  jobId: '018f6c9e-0000-7000-8000-0000000000j1',
                }),
                {
                  status: 200,
                },
              ),
            );
          }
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

/** يفتح سطر الطلب النشط في لوحة العمليات. */
async function openPendingRow(): Promise<void> {
  const panel = await screen.findByRole('region', { name: 'الطلبات' });
  // القائمة غير متزامنة: يُنتظر سطرُ الطلب قبل النقر عليه.
  fireEvent.click(await within(panel).findByText('A1-20261128-00001'));
  await screen.findByTestId('order-actions');
}

describe('the orders panel', () => {
  beforeAll(async () => {
    await initI18n();
  });

  beforeEach(() => {
    window.sessionStorage.clear();
    ordersResponse = [PENDING_ORDER, PARKED_ORDER];
    posted.length = 0;
    stubApi();
  });

  it('lists the orders with counts and parked label', async () => {
    renderPos();

    const panel = await screen.findByRole('region', { name: 'الطلبات' });
    // القائمة استعلامٌ غير متزامن: يُنتظر سطرُ الطلب نفسه داخل اللوحة.
    expect(await within(panel).findByText('A1-20261128-00001')).toBeTruthy();
    expect(within(panel).getByText('سلة مؤجلة')).toBeTruthy();
    expect(within(panel).getByText('نشط: 1 · مؤجل: 1')).toBeTruthy();
  });

  it('opens the actions for a sent order: reason, pin, void and reprint', async () => {
    renderPos();
    await openPendingRow();

    const actions = screen.getByTestId('order-actions');
    expect(within(actions).getByLabelText('السبب')).toBeTruthy();
    expect(within(actions).getByLabelText('رمز الموافقة')).toBeTruthy();
    expect(
      within(actions).getByRole('button', { name: 'إلغاء الطلب' }),
    ).toBeTruthy();
    expect(
      within(actions).getByRole('button', { name: 'استرجاع كامل' }),
    ).toBeTruthy();
    expect(
      within(actions).getByRole('button', { name: 'إعادة طباعة' }),
    ).toBeTruthy();
  });

  it('refuses an action without a reason and pin, then sends with them', async () => {
    renderPos();
    await openPendingRow();

    const actions = screen.getByTestId('order-actions');
    // بلا سببٍ ورمز: رسالةٌ محلية ولا إرسال.
    fireEvent.click(
      within(actions).getByRole('button', { name: 'إلغاء الطلب' }),
    );
    expect(
      within(actions).getByText('اكتب السبب ورمز الموافقة (4 أرقام فأكثر)'),
    ).toBeTruthy();

    fireEvent.change(within(actions).getByLabelText('السبب'), {
      target: { value: 'خطأ في الطلب' },
    });
    fireEvent.change(within(actions).getByLabelText('رمز الموافقة'), {
      target: { value: '9999' },
    });
    fireEvent.click(
      within(actions).getByRole('button', { name: 'إلغاء الطلب' }),
    );

    await screen.findByTestId('order-actions');
    expect(posted).toHaveLength(1);
    expect(posted[0]?.path).toBe(
      '/api/v1/orders/018f6c9e-0000-7000-8000-0000000000b1/void',
    );
    expect(posted[0]?.body).toMatchObject({
      reason: 'خطأ في الطلب',
      approval: { pin: '9999' },
    });
  });

  it('prints a receipt again with the approval', async () => {
    renderPos();
    await openPendingRow();

    const actions = screen.getByTestId('order-actions');
    fireEvent.change(within(actions).getByLabelText('السبب'), {
      target: { value: 'الورقة بليت' },
    });
    fireEvent.change(within(actions).getByLabelText('رمز الموافقة'), {
      target: { value: '2345' },
    });
    fireEvent.click(
      within(actions).getByRole('button', { name: 'إعادة طباعة' }),
    );

    await screen.findByTestId('order-actions');
    expect(posted.some((entry) => entry.path.endsWith('/reprint'))).toBe(true);
  });

  it('offers resume for the parked cart and no void for it', async () => {
    renderPos();

    const panel = await screen.findByRole('region', { name: 'الطلبات' });
    fireEvent.click(await within(panel).findByText('سلة مؤجلة'));
    const actions = await screen.findByTestId('order-actions');
    expect(
      within(actions).getByRole('button', { name: 'استئناف' }),
    ).toBeTruthy();
    expect(
      within(actions).queryByRole('button', { name: 'إلغاء الطلب' }),
    ).toBeNull();
  });
});
