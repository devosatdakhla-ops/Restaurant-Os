import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../../app/i18n.js';
import { ShiftDialog } from './shift-dialog.js';

/**
 * نافذةُ الوردية على الكاشير (M3-6): بلا ورديةٍ تفتح بمبلغها، ومفتوحةً
 * تقرأ X وتطبع، والإغلاقُ بجردٍ يُظهر الفرقَ قبل التأكيد ويطلب رمز
 * الموافقةَ فوقَ الحد، وحركةُ النقدِ موافقتُها سببٌ ومبلغ.
 */

const MENU = {
  requireOpenShift: true,
  cashVarianceLimitMinor: 5000,
} as unknown as Parameters<typeof ShiftDialog>[0]['menu'];

const SHIFT_ID = '018f6c9e-0000-7000-8000-000000000051';

const X_REPORT = {
  shiftId: SHIFT_ID,
  kind: 'x',
  openedAt: '2026-11-28T08:00:00.000Z',
  closedAt: null,
  closeMode: null,
  grossMinor: 9000,
  discountMinor: 0,
  netMinor: 7500,
  taxMinor: 1500,
  totalMinor: 9000,
  refundedMinor: 0,
  collectedByKind: { cash: 9000 },
  taxByRate: [
    {
      taxRateId: '018f6c9e-0000-7000-8000-0000000000e1',
      taxRateBp: 2000,
      netMinor: 7500,
      taxMinor: 1500,
    },
  ],
  orderCount: 2,
  openingFloatMinor: 20000,
  cashInMinor: 0,
  cashOutMinor: 0,
  expectedCashMinor: 29000,
  countedByKind: null,
  varianceMinor: null,
};

const SHIFT = {
  id: SHIFT_ID,
  deviceId: '018f6c9e-0000-7000-8000-0000000000d1',
  deviceName: 'كاشير الصالة',
  openedAt: '2026-11-28T08:00:00.000Z',
  openedByName: 'هدى الكاشير',
  openingFloatMinor: 20000,
  status: 'open',
  closedAt: null,
  closedByName: null,
  closeMode: null,
  closeReason: null,
};

let posts: Array<{ path: string; body: Record<string, unknown> }> = [];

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
        if (key === 'GET /api/v1/shifts/current') {
          return Promise.resolve(
            new Response(JSON.stringify({ shift: window.__shift ?? null }), {
              status: 200,
            }),
          );
        }
        if (key === `GET /api/v1/shifts/${SHIFT_ID}/x-report`) {
          return Promise.resolve(
            new Response(JSON.stringify(X_REPORT), { status: 200 }),
          );
        }
        if (key.startsWith('POST')) {
          posts.push({
            path: url.pathname,
            body: JSON.parse(String(init?.body)),
          });
          if (url.pathname === '/api/v1/shifts') {
            window.__shift = {
              ...SHIFT,
              id: SHIFT_ID,
              openedAt: '2026-11-28T09:00:00.000Z',
            };
            return Promise.resolve(
              new Response(JSON.stringify(window.__shift), { status: 201 }),
            );
          }
          if (url.pathname.endsWith('/close')) {
            // الخادم يحسب الفرقَ بنفسه من الجرد والمتوقع — الصدى يفعل مثله.
            const body = JSON.parse(String(init?.body)) as {
              countedByKind: Record<string, number>;
            };
            const variance =
              (body.countedByKind.cash ?? 0) - X_REPORT.expectedCashMinor;
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  shift: {
                    ...SHIFT,
                    status: 'closed',
                    closedAt: '2026-11-28T16:00:00.000Z',
                  },
                  report: {
                    ...X_REPORT,
                    kind: 'z',
                    countedByKind: body.countedByKind,
                    varianceMinor: variance,
                  },
                }),
                { status: 201 },
              ),
            );
          }
          if (url.pathname === '/api/v1/cash-movements') {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  id: '018f6c9e-0000-7000-8000-0000000000b1',
                  shiftId: SHIFT_ID,
                  kind: 'cash_in',
                  amountMinor: 10000,
                  reason: 'شحن',
                  approverName: 'رشيد مدير الفرع',
                  createdAt: '2026-11-28T09:10:00.000Z',
                }),
                { status: 201 },
              ),
            );
          }
          if (url.pathname === '/api/v1/drawer/open') {
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  id: '018f6c9e-0000-7000-8000-0000000000b2',
                  shiftId: SHIFT_ID,
                  kind: 'drawer_open',
                  amountMinor: 0,
                  reason: null,
                  approverName: 'رشيد مدير الفرع',
                  createdAt: '2026-11-28T09:20:00.000Z',
                }),
                { status: 201 },
              ),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({ jobId: '018f6c9e-0000-7000-8000-0000000000c1' }),
              {
                status: 201,
              },
            ),
          );
        }
        return Promise.resolve(new Response('{}', { status: 200 }));
      }),
  );
}

declare global {
  interface Window {
    __shift?: Record<string, unknown> | null;
  }
}

function renderDialog(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ShiftDialog menu={MENU} onClose={() => undefined} />
    </QueryClientProvider>,
  );
}

describe('the shift dialog', () => {
  beforeAll(async () => {
    await initI18n();
  });

  beforeEach(() => {
    posts = [];
    window.__shift = null;
    stubApi();
  });

  it('opens a shift with its float, then reads the X report of the open shift', async () => {
    renderDialog();
    expect(await screen.findByTestId('shift-open-form')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('المبلغ الافتتاحي بالدرهم'), {
      target: { value: '200' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'افتح الوردية' }));

    // الافتتاح يسافر بمبلغه بالسنتيم، والنافذة تعرض ملخص X بعد الفتح.
    expect(await screen.findByTestId('shift-main-panel')).toBeTruthy();
    const open = posts.find((post) => post.path === '/api/v1/shifts');
    expect(open?.body).toEqual({ openingFloatMinor: 20000 });

    expect(await screen.findByTestId('shift-x-report')).toBeTruthy();
    expect(screen.getByText('90,00 MAD')).toBeTruthy();
    expect(screen.getByText('290,00 MAD')).toBeTruthy();
  });

  it('closes with the counted drawer: the variance shows before confirming and the PIN rides above the limit', async () => {
    window.__shift = SHIFT;
    renderDialog();
    fireEvent.click(await screen.findByTestId('shift-close-button'));

    // الجردُ المطابقُ للـX: الفرقُ صفرٌ ظاهرٌ قبل التأكيد، وبلا رمزٍ يُغلق.
    fireEvent.change(await screen.findByLabelText('ما عُدّ نقداً'), {
      target: { value: '290' },
    });
    fireEvent.change(screen.getByLabelText('ما عُدّ بطاقة'), {
      target: { value: '0' },
    });
    fireEvent.change(screen.getByLabelText('ما عُدّ غير ذلك'), {
      target: { value: '0' },
    });
    expect(screen.getByTestId('shift-variance').textContent).toContain(
      '0,00 MAD',
    );
    expect(screen.queryByLabelText('رمز الموافقة')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'أغلق واحفظ تقرير Z' }));
    await screen.findByText('أُغلقت الوردية. الفرق: 0,00 MAD');
    const closed = posts.find((post) => post.path.endsWith('/close'));
    expect(closed?.body.countedByKind).toEqual({
      cash: 29000,
      card: 0,
      other: 0,
    });
    expect(closed?.body.approval).toBeUndefined();
  });

  it('asks the approval PIN when the counted cash misses the expected by more than the limit', async () => {
    window.__shift = SHIFT;
    renderDialog();
    fireEvent.click(await screen.findByTestId('shift-close-button'));

    // حصرٌ فوق الحد (5000): المتوقع 29000 والمعدود 21000 — الفرق 8000.
    fireEvent.change(await screen.findByLabelText('ما عُدّ نقداً'), {
      target: { value: '210' },
    });
    fireEvent.change(screen.getByLabelText('ما عُدّ بطاقة'), {
      target: { value: '0' },
    });
    fireEvent.change(screen.getByLabelText('ما عُدّ غير ذلك'), {
      target: { value: '0' },
    });

    const variance = await screen.findByTestId('shift-variance');
    expect(variance.textContent).toContain('-80,00 MAD');
    // زرُّ الإغلاق معطّلٌ بلا رمزٍ، ويُفتح حين يجيء الرمز.
    const confirm = screen.getByRole('button', { name: 'أغلق واحفظ تقرير Z' });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('رمز الموافقة'), {
      target: { value: '2345' },
    });
    expect(confirm.hasAttribute('disabled')).toBe(false);

    fireEvent.click(confirm);
    await screen.findByText('أُغلقت الوردية. الفرق: -80,00 MAD');
    const closed = posts.find((post) => post.path.endsWith('/close'));
    expect(closed?.body.approval).toEqual({ pin: '2345' });
  });

  it('moves cash with its kind, amount, reason and approval, and opens the drawer with its approval', async () => {
    window.__shift = SHIFT;
    renderDialog();

    // حركةُ إدخالٍ نقدٍ بسببٍ وموافقة.
    fireEvent.click(await screen.findByRole('button', { name: 'حركة نقد' }));
    fireEvent.click(screen.getByRole('button', { name: 'إدخال نقد' }));
    fireEvent.change(screen.getByLabelText('المبلغ بالدرهم'), {
      target: { value: '100' },
    });
    fireEvent.change(screen.getByLabelText('السبب'), {
      target: { value: 'شحن من الخزنة' },
    });
    fireEvent.change(screen.getByLabelText('رمز الموافقة'), {
      target: { value: '2345' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'سجّل الحركة' }));

    await screen.findByText('سُجّلت حركة بمبلغ 100,00 MAD');
    const moved = posts.find((post) => post.path === '/api/v1/cash-movements');
    expect(moved?.body).toEqual({
      kind: 'cash_in',
      shiftId: SHIFT_ID,
      amountMinor: 10000,
      reason: 'شحن من الخزنة',
      approval: { pin: '2345' },
    });

    // وفتحُ الدرج بموافقته، بلا سببٍ إن غاب.
    fireEvent.click(screen.getByRole('button', { name: 'رجوع' }));
    fireEvent.click(screen.getByRole('button', { name: 'افتح الدرج' }));
    fireEvent.change(screen.getByLabelText('رمز الموافقة'), {
      target: { value: '2345' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'افتح الدرج' }));

    await screen.findByText('فُتح الدرج وسُجّل');
    const opened = posts.find((post) => post.path === '/api/v1/drawer/open');
    expect(opened?.body).toEqual({
      shiftId: SHIFT_ID,
      approval: { pin: '2345' },
    });
  });
});
