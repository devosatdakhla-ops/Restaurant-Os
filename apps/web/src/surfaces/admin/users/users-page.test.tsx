import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../../app/i18n.js';
import { UsersPage } from './users-page.js';

const v7 = (): string =>
  '018f6c9e-0000-7000-8000-'.concat(
    String(Math.floor(Math.random() * 90) + 10),
    '0000000000',
  );

/** A built-in role as the roles route answers it. */
function roleOf(key: string, permissions: string[]) {
  return { key, permissions, isSystem: true };
}

const roles = [
  roleOf('owner', ['catalog.read', 'users.write', 'orders.void']),
  roleOf('cashier', ['catalog.read', 'orders.create']),
  roleOf('kitchen', ['kds.read', 'kds.write']),
];

/** A user as the users route answers it: no secret anywhere in the shape. */
function userOf(overrides: {
  id: string;
  displayName: string;
  email?: string | null;
  isActive?: boolean;
  roleKeys?: string[];
}) {
  return {
    id: overrides.id,
    displayName: overrides.displayName,
    email: overrides.email ?? null,
    isActive: overrides.isActive ?? true,
    roleKeys: overrides.roleKeys ?? ['cashier'],
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
  };
}

const houda = userOf({
  id: v7(),
  displayName: 'هدى الكاشير',
  roleKeys: ['cashier'],
});
const salim = userOf({
  id: v7(),
  displayName: 'سليم المالك',
  email: 'owner@demo.local',
  roleKeys: ['owner'],
});

/** A sold-out… no: a deactivated member the manager wants back. */
const leftKitchen = userOf({
  id: v7(),
  displayName: 'عامل المطبخ',
  roleKeys: ['kitchen'],
  isActive: false,
});

interface RecordedCall {
  key: string;
  body: unknown;
}

/** One staged answer: the status and the body it answers with. */
interface StagedAnswer {
  status: number;
  body: unknown;
}

function answer(body: unknown, status = 200): StagedAnswer {
  return { status, body };
}

function stubFetch(routes: Record<string, StagedAnswer>): RecordedCall[] {
  const calls: RecordedCall[] = [];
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
        const key = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`;
        calls.push({
          key,
          body:
            init?.body === undefined
              ? undefined
              : JSON.parse(String(init.body)),
        });
        const staged = routes[key];
        if (staged === undefined) {
          throw new Error(`unexpected fetch: ${key}`);
        }
        return Promise.resolve(
          new Response(JSON.stringify(staged.body), {
            status: staged.status,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }),
  );
  return calls;
}

function renderUsers(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/users']}>
        <Routes>
          <Route path="/admin/users" element={<UsersPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const BASE_ROUTES = () => ({
  'GET /api/v1/users': answer([houda, salim, leftKitchen]),
  'GET /api/v1/roles': answer(roles),
});

describe('UsersPage', () => {
  beforeAll(async () => {
    await initI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the people with their roles, their state, and the read-only permissions', async () => {
    stubFetch(BASE_ROUTES());
    renderUsers();

    expect(await screen.findByText('هدى الكاشير')).toBeTruthy();
    expect(screen.getByText('سليم المالك')).toBeTruthy();
    // Two members sign in by PIN; the e-mail owner says his e-mail.
    expect(screen.getAllByText('دخول برمز PIN')).toHaveLength(2);
    expect(screen.getByText('owner@demo.local')).toBeTruthy();
    // The deactivated member carries its badge.
    expect(screen.getByText('موقوف')).toBeTruthy();
    // The read-only display shows each built-in role's permission keys.
    expect(
      screen.getByRole('region', { name: 'الأدوار المدمجة وصلاحياتها' }),
    ).toBeTruthy();
    expect(screen.getByText('users.write')).toBeTruthy();
    expect(screen.getByText('orders.create')).toBeTruthy();
  });

  it('creates a floor user with a PIN, and the body carries no e-mail', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      'POST /api/v1/users': answer(
        userOf({
          id: v7(),
          displayName: 'سعاد الكاشير الثانية',
          roleKeys: ['cashier'],
        }),
        201,
      ),
    });
    renderUsers();
    await screen.findByText('هدى الكاشير');

    fireEvent.click(screen.getByRole('button', { name: 'مستخدم جديد' }));
    fireEvent.change(screen.getByLabelText('الاسم'), {
      target: { value: 'سعاد الكاشير الثانية' },
    });
    // The default way is the PIN; the roles default to the cashier.
    const pinField = screen.getByLabelText('رمز الدخول');
    fireEvent.change(pinField, { target: { value: '9988' } });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    await screen.findByText('أُنشئ المستخدم سعاد الكاشير الثانية');
    await waitFor(() => {
      const call = calls.find((entry) => entry.key === 'POST /api/v1/users');
      expect(call?.body).toEqual({
        displayName: 'سعاد الكاشير الثانية',
        pin: '9988',
        roleKeys: ['cashier'],
      });
    });
    // The staged answer holds no PIN and neither does the status line.
    expect(screen.queryByText('9988')).toBeNull();
  });

  it('refuses a short PIN before any request leaves the page', async () => {
    const calls = stubFetch(BASE_ROUTES());
    renderUsers();
    await screen.findByText('هدى الكاشير');

    fireEvent.click(screen.getByRole('button', { name: 'مستخدم جديد' }));
    fireEvent.change(screen.getByLabelText('الاسم'), {
      target: { value: 'رمز قصير' },
    });
    fireEvent.change(screen.getByLabelText('رمز الدخول'), {
      target: { value: '12' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    expect(screen.getByRole('alert').textContent).toContain(
      'الرمز من 4 إلى 8 أرقام',
    );
    expect(
      calls.filter((entry) => entry.key === 'POST /api/v1/users'),
    ).toHaveLength(0);
  });

  it('resets a PIN from the row, and the answer never shows it', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      [`POST /api/v1/users/${houda.id}/pin/reset`]: answer(houda),
    });
    renderUsers();
    await screen.findByText('هدى الكاشير');

    const row = screen.getByText('هدى الكاشير').closest('li') as HTMLElement;
    fireEvent.click(
      within(row).getByRole('button', { name: 'إعادة تعيين الرمز' }),
    );
    fireEvent.change(screen.getByLabelText('الرمز الجديد'), {
      target: { value: '4433' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'تعيين' }));

    await screen.findByText('أُعيد تعيين رمز هدى الكاشير');
    await waitFor(() => {
      const call = calls.find((entry) => entry.key.includes('/pin/reset'));
      expect(call?.body).toEqual({ pin: '4433' });
    });
    expect(screen.queryByText('4433')).toBeNull();
  });

  it('deactivates a member straight from their row', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      [`PATCH /api/v1/users/${salim.id}`]: answer({
        ...salim,
        isActive: false,
      }),
    });
    renderUsers();
    await screen.findByText('سليم المالك');

    // The row's stop button names the member, so the list stays one screen.
    const row = screen.getByText('سليم المالك').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'إيقاف' }));

    await screen.findByText('أُوقف سليم المالك');
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === `PATCH /api/v1/users/${salim.id}`,
      );
      expect(call?.body).toEqual({ isActive: false });
    });
  });

  it('brings a deactivated member back with the same button', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      [`PATCH /api/v1/users/${leftKitchen.id}`]: answer({
        ...leftKitchen,
        isActive: true,
      }),
    });
    renderUsers();
    await screen.findByText('عامل المطبخ');

    const row = screen.getByText('عامل المطبخ').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'تنشيط' }));

    await screen.findByText('أُعيد تنشيط عامل المطبخ');
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === `PATCH /api/v1/users/${leftKitchen.id}`,
      );
      expect(call?.body).toEqual({ isActive: true });
    });
  });

  it('says why the server refused a creation, in the manager’s language', async () => {
    stubFetch({
      ...BASE_ROUTES(),
      'POST /api/v1/users': answer(
        { error: { code: 'users.email_taken', message: 'taken' } },
        409,
      ),
    });
    renderUsers();
    await screen.findByText('هدى الكاشير');

    fireEvent.click(screen.getByRole('button', { name: 'مستخدم جديد' }));
    fireEvent.change(screen.getByLabelText('الاسم'), {
      target: { value: 'مكرر' },
    });
    fireEvent.click(screen.getByLabelText('بالبريد وكلمة المرور'));
    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: 'owner@demo.local' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'long-enough-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    await screen.findByText('البريد مستعمل في مطعمك بالفعل. أدخل بريداً آخر');
  });
});
