import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../app/i18n.js';
import { Kds } from './kds.js';

/**
 * شاشةُ المطبخ (M2-17/M2-18): هويةُ الشاشة من جهازها، والطابورُ بطلبات
 * محطتها، وبطاقةُ الطلب برقمها وأسطرها وأزرار يدها. اتصالُ اللحظي يُحاكى —
 * أحداثُه اختبارُ تكاملٍ على خادمٍ حقيقي لا هنا.
 */

vi.mock('../../app/use-realtime.js', () => ({
  REALTIME_EVENT_NAMES: [],
  useRealtime: () => ({ state: 'connected' as const }),
}));

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useParams: () => ({ deviceId: DEVICE }),
  };
});

const STATION = '018f6c9e-0000-7000-8000-000000000101';
const DEVICE = '018f6c9e-0000-7000-8000-000000000201';
const ORDER_ID = '018f6c9e-0000-7000-8000-000000000301';
const LINE_ID = '018f6c9e-0000-7000-8000-000000000401';

const SCREEN = { id: DEVICE, name: 'شاشة الشوّاية', stationId: STATION };

/** الطلب كما يعيده الخادم: سطرٌ بانتظارٍ وخيارٌ مرفقٌ به. */
const ORDER = {
  id: ORDER_ID,
  status: 'preparing',
  orderType: 'dine_in',
  tableNumber: '5',
  deliveryName: null,
  deliveryPhone: null,
  deliveryAddress: null,
  discount: null,
  invoiceNumber: 'A1-20261128-00007',
  invoiceValue: 7,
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
  taxByRate: [],
  sentAt: new Date(Date.now() - 30_000).toISOString(),
  createdAt: new Date().toISOString(),
  payments: [],
  lines: [
    {
      id: LINE_ID,
      lineNo: 1,
      kind: 'item',
      itemId: '018f6c9e-0000-7000-8000-0000000000a1',
      name: { ar: 'سندويش مشوي' },
      quantity: 2,
      unitPriceMinor: 4500,
      grossMinor: 4500,
      discountMinor: 0,
      netMinor: 3750,
      taxMinor: 750,
      taxRateId: '018f6c9e-0000-7000-8000-0000000000e1',
      taxRateBp: 2000,
      stationId: STATION,
      prepSeconds: 480,
      lineStatus: 'pending',
      options: [
        {
          modifierGroupId: '018f6c9e-0000-7000-8000-0000000000d1',
          optionId: '018f6c9e-0000-7000-8000-0000000000f1',
          name: { ar: 'جبن' },
          priceDelta: 300,
          stationId: null,
        },
      ],
      comboChoices: [],
    },
  ],
};

const patched: Array<{ path: string; body: unknown }> = [];
let bumpedBody: unknown = undefined;

function jsonOf(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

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
        if (key === `GET /api/v1/kds/devices/${DEVICE}`) {
          return Promise.resolve(jsonOf(SCREEN));
        }
        if (key === 'GET /api/v1/kds/orders') {
          return Promise.resolve(jsonOf([ORDER]));
        }
        if (key.startsWith('/api/v1/stations')) {
          return Promise.resolve(
            jsonOf([
              {
                id: STATION,
                name: { ar: 'الشوّاية' },
                sortOrder: 0,
                archivedAt: null,
                createdAt: '2026-11-28T00:00:00.000Z',
                updatedAt: '2026-11-28T00:00:00.000Z',
              },
            ]),
          );
        }
        if (init?.method === 'PATCH') {
          patched.push({
            path: url.pathname,
            body: JSON.parse(String(init.body)),
          });
          return Promise.resolve(jsonOf(ORDER));
        }
        if (init?.method === 'POST' && url.pathname === '/api/v1/kds/bump') {
          bumpedBody = JSON.parse(String(init.body));
          return Promise.resolve(jsonOf({ orders: [ORDER] }));
        }
        return Promise.resolve(new Response('[]', { status: 200 }));
      }),
  );
}

function renderKds(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Kds />
    </QueryClientProvider>,
  );
}

describe('the kitchen screen', () => {
  beforeAll(async () => {
    await initI18n();
  });

  beforeEach(() => {
    patched.length = 0;
    bumpedBody = undefined;
    stubApi();
  });

  it('reads its identity and shows the screen name it answers by', async () => {
    renderKds();
    await screen.findByText('شاشة الشوّاية');
  });

  it('shows the ticket with its number, type, table, lines and options', async () => {
    renderKds();
    const ticket = await screen.findByTestId('kds-ticket-7');
    const text = ticket.textContent ?? '';
    expect(text).toContain('7');
    expect(text).toContain('في المكان');
    expect(text).toContain('طاولة 5');
    expect(text).toContain('سندويش مشوي');
    expect(text).toContain('+ جبن');
    // الزمن المنقضي يظهر بجانب الرقم.
    expect(ticket.querySelector('[data-testid="kds-elapsed"]')).not.toBeNull();
  });

  it('starts a line cooking by touch and sends the patch the server knows', async () => {
    renderKds();
    await screen.findByTestId('kds-ticket-7');
    fireEvent.click(screen.getByRole('button', { name: 'ابدأ' }));
    await waitFor(() => expect(patched).toHaveLength(1));
    expect(patched[0]?.path).toBe(
      `/api/v1/orders/${ORDER_ID}/lines/${LINE_ID}`,
    );
    expect(patched[0]?.body).toEqual({ lineStatus: 'cooking' });
  });

  it('bumps the whole order from its card', async () => {
    renderKds();
    await screen.findByTestId('kds-ticket-7');
    fireEvent.click(screen.getByRole('button', { name: 'إسقاط الطلب' }));
    await waitFor(() =>
      expect(bumpedBody).toEqual({ target: 'order', orderId: ORDER_ID }),
    );
  });
});
