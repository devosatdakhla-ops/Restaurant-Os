import { formatMoney } from '@ros/shared/format-money';
import { minor } from '@ros/shared/money';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../../app/i18n.js';
import { CatalogPage } from './catalog-page.js';

const v7 = (): string =>
  '018f6c9e-0000-7000-8000-0000000000'.concat(
    String(Math.floor(Math.random() * 90) + 10),
  );

/** A response-shaped tax rate the schemas accept. */
const rate = {
  id: v7(),
  name: { ar: 'ضريبة عامة', fr: 'TVA 20%' },
  rateBp: 2000,
  isDefault: true,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};

const drinks = {
  id: v7(),
  name: { ar: 'المشروبات', fr: 'Boissons' },
  sortOrder: 0,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};

const sandwiches = {
  id: v7(),
  name: { ar: 'السندويشات' },
  sortOrder: 10,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};

function itemOf(overrides: {
  id: string;
  name: { ar: string; fr?: string };
  categoryId: string;
  price: number;
  sortOrder: number;
  isAvailable?: boolean;
  archivedAt?: string | null;
}) {
  return {
    id: overrides.id,
    name: overrides.name,
    categoryId: overrides.categoryId,
    type: 'simple',
    price: overrides.price,
    taxRateId: rate.id,
    stationId: null,
    prepSeconds: 0,
    sortOrder: overrides.sortOrder,
    isAvailable: overrides.isAvailable ?? true,
    description: null,
    imageUrl: null,
    modifierGroups: [],
    archivedAt: overrides.archivedAt ?? null,
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
  };
}

const tea = itemOf({
  id: v7(),
  name: { ar: 'شاي', fr: 'Thé' },
  categoryId: drinks.id,
  price: 1200,
  sortOrder: 0,
});
const coffee = itemOf({
  id: v7(),
  name: { ar: 'قهوة', fr: 'Café' },
  categoryId: drinks.id,
  price: 1500,
  sortOrder: 10,
});

/** A sold-out item the manager wants back on the menu. */
const soldOutCake = itemOf({
  id: v7(),
  name: { ar: 'كعكة' },
  categoryId: sandwiches.id,
  price: 1800,
  sortOrder: 0,
  isAvailable: false,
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

function renderCatalog(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/catalog']}>
        <Routes>
          <Route path="/admin/catalog" element={<CatalogPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const BASE_ROUTES = () => ({
  'GET /api/v1/categories?includeArchived=true': answer([drinks, sandwiches]),
  'GET /api/v1/items?includeArchived=true': answer([tea, coffee, soldOutCake]),
  'GET /api/v1/tax-rates': answer([rate]),
});

describe('CatalogPage', () => {
  beforeAll(async () => {
    await initI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the menu grouped by category, with the prices the floor charges', async () => {
    stubFetch(BASE_ROUTES());
    renderCatalog();

    expect(
      await screen.findByRole('heading', { name: 'المشروبات (Boissons)' }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'السندويشات' })).toBeTruthy();
    expect(screen.getByText('شاي (Thé)')).toBeTruthy();
    expect(
      screen.getByText(
        (_, node) => node?.textContent === formatMoney(minor(1200), 'ar'),
      ),
    ).toBeTruthy();
    // The sold-out item carries its badge.
    expect(screen.getByText('نفد')).toBeTruthy();
  });

  it('narrows the list while the search is on', async () => {
    stubFetch(BASE_ROUTES());
    renderCatalog();
    await screen.findByRole('heading', { name: 'المشروبات (Boissons)' });

    fireEvent.change(screen.getByLabelText('بحث'), {
      target: { value: 'شاي' },
    });

    expect(screen.getByText('شاي (Thé)')).toBeTruthy();
    expect(screen.queryByText('قهوة (Café)')).toBeNull();
  });

  it('toggles the sold-out state through the floor route', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      [`PATCH /api/v1/items/${tea.id}/availability`]: answer({
        ...tea,
        isAvailable: false,
      }),
    });
    renderCatalog();
    await screen.findByRole('heading', { name: 'المشروبات (Boissons)' });

    fireEvent.click(
      screen.getByRole('button', { name: 'تعليم شاي (Thé) نافداً' }),
    );

    await screen.findByText('صار الصنف نافداً');
    await waitFor(() => {
      const call = calls.find((entry) => entry.key.includes('/availability'));
      expect(call?.body).toEqual({ isAvailable: false });
    });
  });

  it('brings a sold-out item back with the same toggle', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      [`PATCH /api/v1/items/${soldOutCake.id}/availability`]: answer({
        ...soldOutCake,
        isAvailable: true,
      }),
    });
    renderCatalog();
    await screen.findByRole('heading', { name: 'السندويشات' });

    fireEvent.click(screen.getByRole('button', { name: 'إعادة كعكة متوفراً' }));

    await screen.findByText('عاد الصنف متوفراً');
    await waitFor(() => {
      const call = calls.find((entry) => entry.key.includes('/availability'));
      expect(call?.body).toEqual({ isAvailable: true });
    });
  });

  it('renumbers the rows a category move touches, with buttons not a drag', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      [`PATCH /api/v1/categories/${sandwiches.id}`]: answer({
        ...sandwiches,
        sortOrder: 0,
      }),
      [`PATCH /api/v1/categories/${drinks.id}`]: answer({
        ...drinks,
        sortOrder: 10,
      }),
    });
    renderCatalog();
    await screen.findByRole('heading', { name: 'المشروبات (Boissons)' });

    fireEvent.click(
      screen.getByRole('button', { name: 'تحريك السندويشات لأعلى' }),
    );

    await screen.findByText('أُعيد ترتيب الفئات');
    await waitFor(() => {
      const moves = calls.filter((entry) =>
        entry.key.startsWith('PATCH /api/v1/categories/'),
      );
      // Both rows changed slots: the mover took the first, the other the second.
      expect(moves).toEqual([
        {
          key: `PATCH /api/v1/categories/${sandwiches.id}`,
          body: { sortOrder: 0 },
        },
        {
          key: `PATCH /api/v1/categories/${drinks.id}`,
          body: { sortOrder: 10 },
        },
      ]);
    });
  });

  it('creates a category from the dialog and says so', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      'POST /api/v1/categories': answer(
        { ...drinks, id: v7(), name: { ar: 'الخبز' } },
        201,
      ),
    });
    renderCatalog();
    await screen.findByRole('heading', { name: 'المشروبات (Boissons)' });

    fireEvent.click(screen.getByRole('button', { name: 'فئة جديدة' }));
    fireEvent.change(screen.getByLabelText('الاسم بالعربية'), {
      target: { value: 'الخبز' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    expect(await screen.findByText('أُنشئت الفئة')).toBeTruthy();
    expect(calls.some((entry) => entry.key === 'POST /api/v1/categories')).toBe(
      true,
    );
    // The dialog is gone: the input of its form is not on the page any more.
    await waitFor(() => {
      expect(screen.queryByLabelText('الاسم بالعربية')).toBeNull();
    });
  });

  it('refuses an item whose price is not an amount, and sends nothing', async () => {
    const calls = stubFetch(BASE_ROUTES());
    renderCatalog();
    await screen.findByRole('heading', { name: 'المشروبات (Boissons)' });

    fireEvent.click(screen.getByRole('button', { name: 'صنف جديد' }));
    fireEvent.change(screen.getByLabelText('الاسم بالعربية'), {
      target: { value: 'حلوى' },
    });
    // The required selects must hold values, or the browser blocks the submit
    // before the form's own validation ever runs.
    fireEvent.change(screen.getByLabelText('الفئة'), {
      target: { value: drinks.id },
    });
    fireEvent.change(screen.getByLabelText('السعر بالدرهم'), {
      target: { value: 'لا سعر' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    expect(await screen.findByText('أدخل سعراً صحيحاً، مثل 25.50')).toBeTruthy();
    expect(calls.some((entry) => entry.key === 'POST /api/v1/items')).toBe(
      false,
    );
  });

  it('says why a write failed, in the language of the screen', async () => {
    stubFetch({
      ...BASE_ROUTES(),
      'POST /api/v1/categories': answer(
        { error: { code: 'catalog.name_taken', message: 'taken' } },
        409,
      ),
    });
    renderCatalog();
    await screen.findByRole('heading', { name: 'المشروبات (Boissons)' });

    fireEvent.click(screen.getByRole('button', { name: 'فئة جديدة' }));
    fireEvent.change(screen.getByLabelText('الاسم بالعربية'), {
      target: { value: 'المشروبات' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء' }));

    expect(
      await screen.findByText('يوجد اسم عربي مطابق في فرعك. اختر اسماً آخر'),
    ).toBeTruthy();
  });

  it('shows the archived rows to restore, only when asked', async () => {
    const archivedItem = itemOf({
      id: v7(),
      name: { ar: 'عصير الليمون' },
      categoryId: drinks.id,
      price: 900,
      sortOrder: 20,
      archivedAt: '2026-11-27T01:00:00.000Z',
    });
    stubFetch({
      ...BASE_ROUTES(),
      'GET /api/v1/items?includeArchived=true': answer([
        tea,
        coffee,
        soldOutCake,
        archivedItem,
      ]),
    });
    renderCatalog();
    await screen.findByRole('heading', { name: 'المشروبات (Boissons)' });

    expect(screen.queryByText('عصير الليمون')).toBeNull();

    fireEvent.click(screen.getByLabelText('إظهار المؤرشف'));
    expect(await screen.findByText('عصير الليمون')).toBeTruthy();
    expect(screen.getByLabelText('استعادة عصير الليمون')).toBeTruthy();
  });
});
