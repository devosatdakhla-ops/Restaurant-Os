import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../../app/i18n.js';
import { SettingsPage } from './settings-page.js';

const v7 = (): string =>
  '018f6c9e-0000-7000-8000-'.concat(
    String(Math.floor(Math.random() * 90) + 10),
    '0000000000',
  );

const branchRow = {
  id: v7(),
  name: 'مطعم الذواقة',
  code: 'DAH',
  legalName: null,
  ice: null,
  ifNumber: null,
  rcNumber: null,
  cnssNumber: null,
  address: null,
  phone: null,
  invoiceHeader: null,
  invoiceFooter: null,
  discountMaxBp: 1000,
  cashVarianceLimitMinor: 5000,
  invoiceNumberTemplate: '{BRANCH}-{YYYYMMDD}-{SEQ:00000}',
  settingsUpdatedAt: null,
};

function rateOf(overrides: {
  id: string;
  ar: string;
  rateBp: number;
  isDefault?: boolean;
}) {
  return {
    id: overrides.id,
    name: { ar: overrides.ar },
    rateBp: overrides.rateBp,
    isDefault: overrides.isDefault ?? false,
    archivedAt: null,
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
  };
}

const generalRate = rateOf({
  id: v7(),
  ar: 'ضريبة عامة',
  rateBp: 2000,
  isDefault: true,
});

const stationRow = {
  id: v7(),
  name: { ar: 'الساخنة' },
  sortOrder: 0,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};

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

function renderSettings(initialEntry = '/admin/settings'): RecordedCall[] {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/admin/settings" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return [];
}

const BASE_ROUTES = () => ({
  // The picker's list: a route only the cloud serves, and the branch server
  // answers it with a refusal the page reads as "no picker here".
  'GET /api/v1/branches': answer({ error: { code: 'auth.forbidden' } }, 403),
  'GET /api/v1/branches/current': answer(branchRow),
  'GET /api/v1/tender-types?includeArchived=true': answer([]),
  'GET /api/v1/printers?includeArchived=true': answer([]),
  'GET /api/v1/kds-devices?includeArchived=true': answer([]),
  'GET /api/v1/tax-rates': answer([generalRate]),
  'GET /api/v1/stations': answer([stationRow]),
});

describe('SettingsPage', () => {
  beforeAll(async () => {
    await initI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the six sections with the branch the seed carries', async () => {
    stubFetch(BASE_ROUTES());
    renderSettings();

    expect(await screen.findByText('بيانات الفرع والفاتورة')).toBeTruthy();
    for (const title of [
      'معدلات الضريبة',
      'محطات المطبخ',
      'طرق الدفع',
      'الطابعات',
      'شاشات المطبخ',
    ]) {
      expect(screen.getByText(title)).toBeTruthy();
    }
    // The tax rate shows in the percent the manager typed, and the station row.
    expect(screen.getByText('ضريبة عامة')).toBeTruthy();
    expect(screen.getByText('20%')).toBeTruthy();
    expect(screen.getByText('الساخنة')).toBeTruthy();
  });

  it('saves the branch form as the PATCH the server owns', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      'PATCH /api/v1/branches/current': answer(branchRow),
    });
    renderSettings();
    await screen.findByText('بيانات الفرع والفاتورة');

    fireEvent.change(screen.getByLabelText('الاسم القانوني'), {
      target: { value: 'مطعم الذواقة للمأكولات' },
    });
    fireEvent.change(screen.getByLabelText('ICE'), {
      target: { value: '0522446688000' },
    });
    fireEvent.change(screen.getByLabelText('أقصى خصم (%)'), {
      target: { value: '15' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await screen.findByText('حُفظت بيانات الفرع');
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === 'PATCH /api/v1/branches/current',
      );
      expect(call?.body).toMatchObject({
        legalName: 'مطعم الذواقة للمأكولات',
        ice: '0522446688000',
        // The percent the manager typed, as the basis points the API carries.
        discountMaxBp: 1500,
        cashVarianceLimitMinor: 5000,
        invoiceNumberTemplate: '{BRANCH}-{YYYYMMDD}-{SEQ:00000}',
      });
    });
  });

  it('creates a tax rate from the percent the manager types', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      'POST /api/v1/tax-rates': answer(
        rateOf({ id: v7(), ar: 'ضريبة الخدمة', rateBp: 1000 }),
      ),
    });
    renderSettings();
    await screen.findByText('ضريبة عامة');

    fireEvent.click(screen.getByRole('button', { name: 'معدل جديد' }));
    fireEvent.change(screen.getByLabelText('الاسم بالعربية'), {
      target: { value: 'ضريبة الخدمة' },
    });
    fireEvent.change(screen.getByLabelText('النسبة المئوية (%)'), {
      target: { value: '10' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    await screen.findByText('أُنشئ المعدل ضريبة الخدمة');
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === 'POST /api/v1/tax-rates',
      );
      expect(call?.body).toEqual({
        name: { ar: 'ضريبة الخدمة' },
        rateBp: 1000,
        isDefault: false,
      });
    });
  });

  it('refuses a malformed percent before any request leaves the page', async () => {
    const calls = stubFetch(BASE_ROUTES());
    renderSettings();
    await screen.findByText('ضريبة عامة');

    fireEvent.click(screen.getByRole('button', { name: 'معدل جديد' }));
    fireEvent.change(screen.getByLabelText('الاسم بالعربية'), {
      target: { value: 'مبهمة' },
    });
    fireEvent.change(screen.getByLabelText('النسبة المئوية (%)'), {
      target: { value: '20.555' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    expect(screen.getByRole('alert').textContent).toContain(
      'أدخل نسبة من 0 إلى 100',
    );
    expect(
      calls.filter((entry) => entry.key === 'POST /api/v1/tax-rates'),
    ).toHaveLength(0);
  });

  it('creates a tender type with its stable key and its flags', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      'POST /api/v1/tender-types': answer({
        id: v7(),
        key: 'meal_voucher',
        name: { ar: 'قسيمة وجبة' },
        kind: 'other',
        opensDrawer: false,
        requiresReference: false,
        sortOrder: 0,
        archivedAt: null,
        createdAt: '2026-11-27T00:00:00.000Z',
        updatedAt: '2026-11-27T00:00:00.000Z',
      }),
    });
    renderSettings();
    await screen.findByText('بيانات الفرع والفاتورة');

    fireEvent.click(screen.getByRole('button', { name: 'طريقة جديدة' }));
    fireEvent.change(
      screen.getByLabelText('المفتاح (حروف لاتينية صغيرة وأرقام)'),
      {
        target: { value: 'meal_voucher' },
      },
    );
    fireEvent.change(screen.getByLabelText('الاسم بالعربية'), {
      target: { value: 'قسيمة وجبة' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    await screen.findByText('أُنشئت طريقة الدفع قسيمة وجبة');
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === 'POST /api/v1/tender-types',
      );
      expect(call?.body).toMatchObject({
        key: 'meal_voucher',
        name: { ar: 'قسيمة وجبة' },
      });
    });
  });

  it('refuses a tender key that is not the stable shape, client-side', async () => {
    const calls = stubFetch(BASE_ROUTES());
    renderSettings();
    await screen.findByText('بيانات الفرع والفاتورة');

    fireEvent.click(screen.getByRole('button', { name: 'طريقة جديدة' }));
    fireEvent.change(
      screen.getByLabelText('المفتاح (حروف لاتينية صغيرة وأرقام)'),
      {
        target: { value: 'Meal Voucher!' },
      },
    );
    fireEvent.change(screen.getByLabelText('الاسم بالعربية'), {
      target: { value: 'قسيمة' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    expect(screen.getByRole('alert').textContent).toContain(
      'المفتاح بحروف لاتينية صغيرة',
    );
    expect(
      calls.filter((entry) => entry.key === 'POST /api/v1/tender-types'),
    ).toHaveLength(0);
  });

  it('creates a dummy printer and a kitchen screen, and shows the screen link', async () => {
    const screenRow = {
      id: v7(),
      name: 'شاشة السلطات',
      stationId: stationRow.id,
      link: `/kds/${v7()}`,
      archivedAt: null,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    };
    const calls = stubFetch({
      ...BASE_ROUTES(),
      'POST /api/v1/printers': answer({
        id: v7(),
        name: 'طابعة التجربة',
        channel: 'dummy',
        address: null,
        purpose: 'receipt',
        stationId: null,
        copies: 1,
        isDefault: false,
        archivedAt: null,
        createdAt: '2026-11-27T00:00:00.000Z',
        updatedAt: '2026-11-27T00:00:00.000Z',
      }),
      'POST /api/v1/kds-devices': answer(screenRow),
      // The invalidation refetches the list: the created screen answers there.
      'GET /api/v1/kds-devices?includeArchived=true': answer([screenRow]),
    });
    renderSettings();
    await screen.findByText('بيانات الفرع والفاتورة');

    // The printer: the dummy channel needs no address.
    fireEvent.click(screen.getByRole('button', { name: 'طابعة جديدة' }));
    fireEvent.change(screen.getByLabelText('الاسم', { exact: true }), {
      target: { value: 'طابعة التجربة' },
    });
    fireEvent.change(screen.getByLabelText('القناة'), {
      target: { value: 'dummy' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));
    await screen.findByText('أُنشئت الطابعة طابعة التجربة');
    await waitFor(() => {
      const call = calls.find((entry) => entry.key === 'POST /api/v1/printers');
      expect(call?.body).toMatchObject({
        name: 'طابعة التجربة',
        channel: 'dummy',
        address: null,
      });
    });

    // The kitchen screen, bound to the seeded station.
    fireEvent.click(screen.getByRole('button', { name: 'شاشة جديدة' }));
    fireEvent.change(screen.getByLabelText('الاسم', { exact: true }), {
      target: { value: 'شاشة السلطات' },
    });
    fireEvent.change(screen.getByLabelText('المحطة المعروضة'), {
      target: { value: stationRow.id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));
    await screen.findByText('أُنشئت الشاشة شاشة السلطات');
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === 'POST /api/v1/kds-devices',
      );
      expect(call?.body).toEqual({
        name: 'شاشة السلطات',
        stationId: stationRow.id,
      });
    });
    expect(screen.getByText(/\/kds\//)).toBeTruthy();
  });

  it('on the cloud reads the branch the picker named and leaves the menu sections out', async () => {
    const branchId = v7();
    stubFetch({
      'GET /api/v1/branches': answer([
        {
          id: branchId,
          name: 'فرع المحيط — السحابة',
          code: 'B1',
          paired: true,
          pairedAt: '2026-11-28T09:00:00.000Z',
          lastSeenAt: '2026-11-28T12:00:00.000Z',
          createdAt: '2026-11-28T09:00:00.000Z',
        },
      ]),
      // The branch-scoped routes the cloud serves (M4-7): the same reads the
      // branch makes of itself, under the branch the picker named.
      [`GET /api/v1/branches/${branchId}/settings`]: answer(branchRow),
      [`GET /api/v1/branches/${branchId}/tender-types?includeArchived=true`]:
        answer([]),
      [`GET /api/v1/branches/${branchId}/printers?includeArchived=true`]:
        answer([]),
      [`GET /api/v1/branches/${branchId}/kds-devices?includeArchived=true`]:
        answer([]),
      // The menu's rows: read, but the sections they feed stay out — the
      // menu flows by adoption (M4-6), not by this page.
      'GET /api/v1/tax-rates': answer([]),
      'GET /api/v1/stations': answer([]),
    });
    renderSettings(`/admin/settings?branch=${branchId}`);

    // The branch-scoped reads are the ones that landed.
    expect(await screen.findByText('بيانات الفرع والفاتورة')).toBeTruthy();
    expect(screen.queryByText('أسعار الضريبة')).toBeNull();
    expect(screen.queryByText('محطات المطبخ')).toBeNull();
    // The picker is here: each branch leads to its own settings.
    expect(screen.getByText('فرع المحيط — السحابة').getAttribute('href')).toBe(
      `/admin/settings?branch=${branchId}`,
    );
  });
});
