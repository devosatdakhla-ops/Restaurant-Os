import { formatMoney } from '@ros/shared/format-money';
import { minor } from '@ros/shared/money';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../../app/i18n.js';
import { branchDayToday } from '../../../features/reports/reports-data.js';
import { ReportsPage } from './reports-page.js';

/** المبالغ كما تعرضها الصفحة بالعربية: الدالةُ نفسُها فلا تناقض. */
const money = (amount: number): string => formatMoney(minor(amount), 'ar');

/**
 * تقاريرُ المكتب (M3-7): اللوحةُ تقرأ مدى اليومِ افتراضياً فتعرض
 * المجاميعَ بالدرهمِ بالتنسيق المغربي، ومتوسطَ الطلبِ يقسمُ على الطلبات،
 * والجداولُ الخمسُ تروي ما يجيبُه الخادم، وCSVُ كل تقريرٍ زرٌّ يُنزّل.
 */

const DAY = branchDayToday();

const SALES_REPORT = {
  from: DAY,
  to: DAY,
  totals: {
    grossMinor: 10000,
    discountMinor: 1000,
    netMinor: 7500,
    taxMinor: 1500,
    totalMinor: 9000,
    orderCount: 2,
    quantityTotal: 3,
  },
  taxByRate: [
    {
      taxRateId: '018f6c9e-0000-7000-8000-0000000000e1',
      taxRateBp: 2000,
      netMinor: 7500,
      taxMinor: 1500,
    },
  ],
  byItem: [
    {
      itemId: '018f6c9e-0000-7000-8000-0000000000a1',
      name: 'قهوة',
      quantity: 2,
      grossMinor: 5000,
      discountMinor: 0,
      totalMinor: 5000,
    },
    {
      itemId: null,
      name: 'بلا صنف',
      quantity: 1,
      grossMinor: 4000,
      discountMinor: 1000,
      totalMinor: 4000,
    },
  ],
  byCategory: [
    {
      name: 'المشروبات',
      quantity: 3,
      grossMinor: 10000,
      discountMinor: 1000,
      totalMinor: 9000,
    },
  ],
  byHour: [
    { hour: `${DAY}T09`, orderCount: 1, totalMinor: 4400 },
    { hour: `${DAY}T10`, orderCount: 1, totalMinor: 4600 },
  ],
  byUser: [
    {
      userId: '018f6c9e-0000-7000-8000-000000000051',
      name: 'هدى الكاشير',
      orderCount: 2,
      totalMinor: 9000,
    },
  ],
  byDay: [{ day: DAY, orderCount: 2, totalMinor: 9000 }],
};

const VAT_REPORT = {
  from: DAY,
  to: DAY,
  taxByRate: [
    {
      taxRateId: '018f6c9e-0000-7000-8000-0000000000e1',
      taxRateBp: 2000,
      netMinor: 7500,
      taxMinor: 1500,
    },
  ],
  totals: { netMinor: 7500, taxMinor: 1500 },
};

const TENDERS_REPORT = {
  from: DAY,
  to: DAY,
  byKind: [
    {
      kind: 'cash',
      paidMinor: 9000,
      refundedMinor: 0,
      collectedMinor: 9000,
      paymentCount: 2,
    },
  ],
  unnamedRefundedMinor: 0,
  totals: { paidMinor: 9000, refundedMinor: 0, collectedMinor: 9000 },
};

const ADJUSTMENTS_REPORT = {
  from: DAY,
  to: DAY,
  discounts: {
    rows: [
      {
        orderId: '018f6c9e-0000-7000-8000-000000000052',
        invoiceNumber: 'A1-20261128-00001',
        discount: { kind: 'percent', percentBp: 1000 },
        discountMinor: 1000,
        createdAt: `${DAY}T09:00:00.000Z`,
        createdByName: 'رشيد مدير الفرع',
      },
    ],
    totalMinor: 1000,
  },
  voids: { rows: [], refundedMinor: 0 },
  refunds: { rows: [], totalMinor: 0 },
};

/** الفرعان الذي يعرضهما منتقيُ السحابة، وسطرا لوحةِ الفروع (M4-8). */
const CLOUD_BRANCHES = [
  {
    id: '018f6c9e-0000-7000-8000-0000000000b1',
    name: 'فرع الوادي',
    code: 'W1',
    paired: true,
    pairedAt: `${DAY}T06:00:00.000Z`,
    lastSeenAt: `${DAY}T10:00:00.000Z`,
    createdAt: `${DAY}T06:00:00.000Z`,
  },
];

const BRANCH_BOARD = {
  from: DAY,
  to: DAY,
  rows: [
    {
      branchId: '018f6c9e-0000-7000-8000-0000000000b1',
      branchName: 'فرع الوادي',
      paired: true,
      lastSyncAt: `${DAY}T10:00:00.000Z`,
      orderCount: 2,
      netMinor: 7500,
      taxMinor: 1500,
      totalMinor: 9000,
      refundedMinor: 0,
    },
  ],
  totals: {
    branchCount: 1,
    orderCount: 2,
    netMinor: 7500,
    taxMinor: 1500,
    totalMinor: 9000,
    refundedMinor: 0,
  },
};

function stubReports(role: 'branch' | 'cloud' = 'branch'): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const raw =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const url = new URL(raw, 'http://localhost');
      const path = url.pathname;
      if (path === '/api/v1/health') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              status: 'ok',
              database: { kind: 'pglite', status: 'up' },
              role,
            }),
            { status: 200 },
          ),
        );
      }
      if (path === '/api/v1/reports/sales') {
        expect(url.searchParams.get('from')).toBe(DAY);
        expect(url.searchParams.get('to')).toBe(DAY);
        return Promise.resolve(
          new Response(JSON.stringify(SALES_REPORT), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (path === '/api/v1/reports/vat') {
        return Promise.resolve(
          new Response(JSON.stringify(VAT_REPORT), { status: 200 }),
        );
      }
      if (path === '/api/v1/reports/tenders') {
        return Promise.resolve(
          new Response(JSON.stringify(TENDERS_REPORT), { status: 200 }),
        );
      }
      if (path === '/api/v1/reports/adjustments') {
        return Promise.resolve(
          new Response(JSON.stringify(ADJUSTMENTS_REPORT), { status: 200 }),
        );
      }
      if (path === '/api/v1/reports/branches') {
        return Promise.resolve(
          new Response(JSON.stringify(BRANCH_BOARD), { status: 200 }),
        );
      }
      if (path === '/api/v1/branches') {
        return Promise.resolve(
          new Response(JSON.stringify(CLOUD_BRANCHES), { status: 200 }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    }),
  );
}

function renderReports(initialEntry = '/admin/reports'): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={client}>
        <ReportsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('the reports page', () => {
  beforeAll(async () => {
    await initI18n();
  });

  beforeEach(() => {
    stubReports();
  });

  it('reads the day range by default and shows the totals in Moroccan dirhams', async () => {
    renderReports();

    // المجموع 90,00 والطلبات 2 فالمتوسط 45,00 — والصافي قبل الضريبة.
    // المجموعُ نفسُه يجري في الجداولِ فالقيمةُ تُقرأ بعددِ مواضعها.
    expect((await screen.findAllByText(money(9000))).length).toBeGreaterThan(0);
    expect(screen.getByText(money(4500))).toBeTruthy();
    // الصافيُ يجري أيضاً في سطر الضريبة فتُقرأ بعددِ مواضعها.
    expect(screen.getAllByText(money(7500)).length).toBeGreaterThanOrEqual(1);
    // عددُ الطلبات «2» يجري أيضاً في الجداول فتُقرأ بعددِ مواضعها.
    expect(screen.getAllByText('2').length).toBeGreaterThanOrEqual(1);
    // على الفرع لا منتقيَ فروعٍ ولا لوحةَ سحابةٍ.
    expect(screen.queryByText('لوحة الفروع')).toBeNull();
  });

  it('lays out the sales detail tables, the VAT summary and the tender kinds', async () => {
    renderReports();

    // حسب الصنف: قهوة بكميتها ومجموعها، وحسب الساعة: ساعتا اليوم.
    expect(await screen.findByText('قهوة')).toBeTruthy();
    expect(screen.getByText('بلا صنف')).toBeTruthy();
    expect(screen.getByText(`${DAY}T09`)).toBeTruthy();
    // الضريبة لكل معدل: 20,00% على صافيها.
    expect(screen.getByText('20.00%')).toBeTruthy();
    expect(screen.getByText(money(1500))).toBeTruthy();
    // طرق الدفع: النقدُ بالمأخوذِ والصافي.
    expect(screen.getByText('نقداً')).toBeTruthy();
  });

  it('offers a CSV download for every report', async () => {
    renderReports();

    expect(await screen.findByTestId('csv-sales')).toBeTruthy();
    expect(screen.getByTestId('csv-vat')).toBeTruthy();
    expect(screen.getByTestId('csv-tenders')).toBeTruthy();
    expect(screen.getByTestId('csv-adjustments')).toBeTruthy();
  });

  it('refuses an inverted range instead of asking the server', async () => {
    renderReports();
    await screen.findAllByText(money(9000));

    // غدُ الانتهاء قبل الابتداء: الرسالةُ تظهر ولا سؤالٌ جديدٌ يُرسل.
    fireEvent.change(screen.getByLabelText('إلى يوم'), {
      target: { value: '2026-01-01' },
    });
    expect(
      screen.getByText('المدى غير صحيح: الابتداء قبل الانتهاء'),
    ).toBeTruthy();

    // عاد المدى صحيحاً فزالت الرسالةُ وعادت القراءةُ.
    fireEvent.change(screen.getByLabelText('إلى يوم'), {
      target: { value: DAY },
    });
    expect(
      screen.queryByText('المدى غير صحيح: الابتداء قبل الانتهاء'),
    ).toBeNull();
    expect((await screen.findAllByText(money(9000))).length).toBeGreaterThan(0);
  });
});
