import type { CurrentUser } from '@ros/shared/schemas/auth';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../app/i18n.js';
import { createRoutes } from '../../app/router.js';

const cashier: CurrentUser = {
  id: '018f6c9e-0000-7000-8000-000000000001',
  displayName: 'أمين',
  email: null,
  branchId: null,
  deviceId: null,
  roles: ['cashier'],
};

const owner: CurrentUser = {
  id: '018f6c9e-0000-7000-8000-000000000002',
  displayName: 'سلمى',
  email: 'owner@restaurant.test',
  branchId: '018f6c9e-0000-7000-8000-000000000003',
  deviceId: null,
  roles: ['owner'],
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Answers the requests in the order the screens make them. */
function renderApp(...answers: Array<{ status: number; body: unknown }>): void {
  const fetchMock = vi.fn();
  for (const answer of answers) {
    fetchMock.mockResolvedValueOnce(jsonResponse(answer.status, answer.body));
  }
  vi.stubGlobal('fetch', fetchMock);

  const router = createMemoryRouter(createRoutes(), {
    initialEntries: ['/login'],
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

function noSession(): { status: number; body: unknown } {
  return {
    status: 401,
    body: { error: { code: 'auth.unauthenticated', message: 'No session' } },
  };
}

function signedIn(user: CurrentUser): { status: number; body: unknown } {
  return { status: 200, body: { user } };
}

function healthOk(): { status: number; body: unknown } {
  return {
    status: 200,
    body: { status: 'ok', database: { kind: 'pglite', status: 'up' } },
  };
}

function submitPin(pin: string): void {
  const input = screen.getByLabelText('رمز الدخول') as HTMLInputElement;
  fireEvent.change(input, { target: { value: pin } });
  const form = input.closest('form');
  if (form === null) {
    throw new Error('the pad renders inside a form');
  }
  fireEvent.submit(form);
}

function submitPassword(email: string, password: string): void {
  fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText('كلمة المرور'), {
    target: { value: password },
  });
  const form = screen.getByLabelText('كلمة المرور').closest('form');
  if (form === null) {
    throw new Error('the form renders a form element');
  }
  fireEvent.submit(form);
}

describe('Login', () => {
  beforeAll(async () => {
    await initI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens on the PIN pad when no one is signed in', async () => {
    renderApp(noSession());

    expect(await screen.findByLabelText('رمز الدخول')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: 'الدخول برمز PIN' })
        .hasAttribute('aria-pressed'),
    ).toBe(true);
  });

  it('signs a cashier in by PIN and lands on the cashier surface', async () => {
    renderApp(noSession(), signedIn(cashier));

    await screen.findByLabelText('رمز الدخول');
    submitPin('1234');

    expect(await screen.findByText('أمين')).toBeTruthy();
    // شاشةُ الكاشير الجديدة (M2-13) تفتح بالمنيو: البحثُ حاضر والسلةُ فارغة.
    expect(screen.getByLabelText('البحث في المنيو')).toBeTruthy();
    expect(screen.getByText('السلة فارغة — اختر من المنيو')).toBeTruthy();
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      '/api/v1/auth/pin',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('answers a wrong PIN with the one message both failures share', async () => {
    renderApp(noSession(), {
      status: 401,
      body: {
        error: { code: 'auth.invalid_credentials', message: 'Invalid PIN' },
      },
    });

    await screen.findByLabelText('رمز الدخول');
    submitPin('9999');

    expect(await screen.findByText('بيانات الدخول غير صحيحة')).toBeTruthy();
  });

  it('relays the seconds of a device lock', async () => {
    renderApp(noSession(), {
      status: 423,
      body: {
        error: {
          code: 'auth.device_locked',
          message: 'Locked',
          details: { retryAfterSeconds: 90 },
        },
      },
    });

    await screen.findByLabelText('رمز الدخول');
    submitPin('9999');

    expect(
      await screen.findByText('الحساب محظور مؤقتاً. أعد المحاولة بعد 90 ثانية'),
    ).toBeTruthy();
  });

  it('asks for the first-run setup when the server has none to sign into', async () => {
    renderApp(noSession(), {
      status: 409,
      body: {
        error: { code: 'setup.required', message: 'Setup not completed' },
      },
    });

    await screen.findByLabelText('رمز الدخول');
    submitPin('1234');

    expect(
      await screen.findByText('لم يُنجز إعداد المطعم بعد. شغّل الإعداد أولاً'),
    ).toBeTruthy();
  });

  it('signs management in with e-mail and password and lands on the dashboard', async () => {
    renderApp(noSession(), signedIn(owner), healthOk());

    await screen.findByLabelText('رمز الدخول');
    fireEvent.click(screen.getByRole('button', { name: 'دخول الإدارة' }));
    submitPassword('owner@restaurant.test', 'Passw0rd!');

    expect(await screen.findByText('سلمى')).toBeTruthy();
    expect(screen.getByText('المنيو')).toBeTruthy();
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      '/api/v1/auth/password',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('returns to the entrance when the user signs out', async () => {
    renderApp(noSession(), signedIn(cashier), {
      status: 200,
      body: { ended: true },
    });

    await screen.findByLabelText('رمز الدخول');
    submitPin('1234');
    await screen.findByText('أمين');
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الخروج' }));

    expect(await screen.findByLabelText('رمز الدخول')).toBeTruthy();
  });
});
