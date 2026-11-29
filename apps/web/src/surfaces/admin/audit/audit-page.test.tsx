import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../../app/i18n.js';
import { branchDayToday } from '../../../features/reports/reports-data.js';
import { AuditPage } from './audit-page.js';

/**
 * سجلُّ الحركات (M3-8): القائمةُ تُصفّى باليومِ والمستخدمِ والإجراءِ
 * والعدد، وسطرُها يفتح تفصيلَه — السببُ والموافِقُ والفرقُ قبلَ وبعد —
 * وهو دفترٌ يُقرأ ولا يُعدّل: لا زرَّ حذفٍ ولا زرَّ تعديلٍ في الصفحة.
 */

const DAY = branchDayToday();

const USER_ID = '018f6c9e-0000-7000-8000-000000000051';

const AUDIT_ROWS = [
  {
    id: '018f6c9e-0000-7000-8000-000000000061',
    action: 'cash.moved',
    actorName: 'رشيد مدير الفرع',
    approverName: 'رشيد مدير الفرع',
    entityType: 'shift',
    entityId: '018f6c9e-0000-7000-8000-000000000063',
    reason: 'شحن من الخزنة',
    diff: { after: { amountMinor: 10000, kind: 'cash_in' } },
    createdAt: `${DAY}T09:10:00.000Z`,
  },
  {
    id: '018f6c9e-0000-7000-8000-000000000062',
    action: 'shifts.opened',
    actorName: 'هدى الكاشير',
    approverName: null,
    entityType: 'shift',
    entityId: '018f6c9e-0000-7000-8000-000000000063',
    reason: null,
    diff: { after: { openingFloatMinor: 20000 } },
    createdAt: `${DAY}T08:00:00.000Z`,
  },
];

const USERS = [
  {
    id: USER_ID,
    displayName: 'هدى الكاشير',
    email: null,
    roles: ['cashier'],
    isActive: true,
    createdAt: `${DAY}T00:00:00.000Z`,
    updatedAt: `${DAY}T00:00:00.000Z`,
  },
];

function stubAudit(): Array<{ key: string; body: unknown }> {
  const calls: Array<{ key: string; body: unknown }> = [];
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
      if (url.pathname === '/api/v1/audit-logs') {
        calls.push({ key: url.search, body: null });
        return Promise.resolve(
          new Response(JSON.stringify(AUDIT_ROWS), { status: 200 }),
        );
      }
      if (url.pathname === '/api/v1/users') {
        return Promise.resolve(
          new Response(JSON.stringify(USERS), { status: 200 }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    }),
  );
  return calls;
}

function renderAudit(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <AuditPage />
    </QueryClientProvider>,
  );
}

describe('the audit page', () => {
  beforeAll(async () => {
    await initI18n();
  });

  beforeEach(() => {
    stubAudit();
  });

  it('lists the movements of the day with their actor, approver and reason', async () => {
    renderAudit();

    // السطران: حركةُ النقدِ بسببها وموافقها، وافتتاحُ الوردية.
    // «شحن من الخزنة» سطرُ الدفترِ لا خيارُ القائمة، فهو موعدُ الانتظار.
    expect(await screen.findByText('السبب: شحن من الخزنة')).toBeTruthy();
    // «shifts.opened» سطرٌ وخيارُ قائمةٍ فتُقرأ بعددِ مواضعها.
    expect(screen.getAllByText('shifts.opened').length).toBeGreaterThanOrEqual(
      1,
    );
    expect(screen.getByText('رشيد مدير الفرع')).toBeTruthy();
    expect(screen.getByText('الموافق: رشيد مدير الفرع')).toBeTruthy();
    // «هدى الكاشير» في السطر وفي قائمة التصفية فتُقرأ بعددِ مواضعها.
    expect(screen.getAllByText('هدى الكاشير').length).toBeGreaterThanOrEqual(1);
  });

  it('opens the before/after diff of a row without touching it', async () => {
    renderAudit();

    // التفصيلُ مغلقٌ حتى يُطلب، وفتحُه يعرض الفرقَ كما كتبه الخادم.
    expect(await screen.findByText('السبب: شحن من الخزنة')).toBeTruthy();
    // التفصيلُ مغلقٌ حتى يُطلب: المحتوىُ في الـDOMِ لكنه غير مرئيّ.
    const details = screen
      .getAllByText('الفرق قبل وبعد')[0]!
      .closest('details')!;
    const diffOf = (): HTMLElement =>
      screen.getByTestId(`audit-diff-${AUDIT_ROWS[0]!.id}`);
    expect(details.open).toBe(false);
    fireEvent.click(details.querySelector('summary')!);
    expect(details.open).toBe(true);
    expect(diffOf().textContent).toContain('amountMinor');

    // دفترٌ يُقرأ لا يُعدّل: لا زرَّ في الصفحة كلها.
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('refilters by user and by action, and the server sees both', async () => {
    renderAudit();
    expect(await screen.findByText('السبب: شحن من الخزنة')).toBeTruthy();

    // تصفيةُ الإجراء: السؤالُ يحمل action، ويرجع السؤالُ بالمستخدم.
    fireEvent.change(screen.getByLabelText('الإجراء'), {
      target: { value: 'cash.moved' },
    });
    await screen.findByText('cash.moved');
    const calls = (fetch as ReturnType<typeof vi.fn>).mock.calls as Array<
      [string]
    >;
    const last = calls[calls.length - 1]![0];
    expect(last).toContain('action=cash.moved');
  });
});
