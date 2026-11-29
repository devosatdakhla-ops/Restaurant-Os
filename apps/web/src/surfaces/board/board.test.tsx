import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../app/i18n.js';
import { Board } from './board.js';

/**
 * شاشةُ النداء (M2-19): أرقامُ الجاهزين بأعدادها الكبيرة، وعددُ ما قيد
 * التحضير، والاتصالُ حيّ. اتصالُ اللحظي يُحاكى — الأحداثُ تُبطِل القائمة
 * والجوابُ هو الحقيقة، وهذا اختبارُ تكاملٍ لا هنا.
 */

vi.mock('../../app/use-realtime.js', () => ({
  REALTIME_EVENT_NAMES: [],
  useRealtime: () => ({ state: 'connected' as const }),
}));

const BOARD = {
  ready: [
    {
      orderId: '018f6c9e-0000-7000-8000-000000000301',
      invoiceNumber: 'A1-20261128-00007',
      invoiceValue: 7,
    },
    {
      orderId: '018f6c9e-0000-7000-8000-000000000302',
      invoiceNumber: 'A1-20261128-00008',
      invoiceValue: 8,
    },
  ],
  preparingCount: 3,
};

function stubApi(): void {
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
      if (url.pathname === '/api/v1/board') {
        return Promise.resolve(
          new Response(JSON.stringify(BOARD), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response('[]', { status: 200 }));
    }),
  );
}

function renderBoard(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Board />
    </QueryClientProvider>,
  );
}

describe('the call board', () => {
  beforeAll(async () => {
    await initI18n();
  });

  beforeEach(() => {
    stubApi();
  });

  it('shows every ready number and the preparing count', async () => {
    renderBoard();
    await screen.findByTestId('board-number-7');
    expect(screen.getByTestId('board-number-8')).toBeTruthy();
    expect(screen.getByTestId('board-preparing').textContent).toContain('3');
    // الاتصالُ حيّ فنقطةُ الحالة خضراء بوصفٍ مفهوم.
    expect(
      screen.getByTestId('board-connection').getAttribute('aria-label'),
    ).toBe('الاتصال حي');
  });
});
