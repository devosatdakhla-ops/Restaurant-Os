import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../../../app/i18n.js';
import { ModifiersPage } from './modifiers-page.js';

const rate = {
  id: '018f6c9e-0000-7000-8000-000000000010',
  name: { ar: 'ضريبة عامة' },
  rateBp: 2000,
  isDefault: true,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};
const category = {
  id: '018f6c9e-0000-7000-8000-000000000012',
  name: { ar: 'الباردة' },
  sortOrder: 0,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};
const group = {
  id: '018f6c9e-0000-7000-8000-000000000014',
  name: { ar: 'الحجم', fr: 'Taille' },
  minSelections: 1,
  maxSelections: null,
  sortOrder: 0,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
  options: [
    {
      id: '018f6c9e-0000-7000-8000-000000000015',
      modifierGroupId: '018f6c9e-0000-7000-8000-000000000014',
      name: { ar: 'وسط' },
      priceDelta: 0,
      stationId: null,
      isAvailable: true,
      isDefault: true,
      sortOrder: 0,
      archivedAt: null,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
    {
      id: '018f6c9e-0000-7000-8000-000000000016',
      modifierGroupId: '018f6c9e-0000-7000-8000-000000000014',
      name: { ar: 'كبير' },
      priceDelta: 300,
      stationId: null,
      isAvailable: true,
      isDefault: false,
      sortOrder: 10,
      archivedAt: null,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
  ],
};
const itemUsingGroup = {
  id: '018f6c9e-0000-7000-8000-000000000013',
  name: { ar: 'شاي' },
  categoryId: category.id,
  type: 'simple',
  price: 1450,
  taxRateId: rate.id,
  stationId: null,
  prepSeconds: 0,
  sortOrder: 0,
  isAvailable: true,
  description: null,
  imageUrl: null,
  modifierGroups: [{ modifierGroupId: group.id, sortOrder: 0 }],
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};

interface RecordedCall {
  key: string;
  body: unknown;
}

function stubFetch(
  routes: Record<string, { status: number; body: unknown }>,
): RecordedCall[] {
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
        const body = init?.body;
        calls.push({
          key,
          body: typeof body === 'string' ? JSON.parse(body) : (body as unknown),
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

const ok = (
  body: unknown,
  status = 200,
): { status: number; body: unknown } => ({ status, body });

const BASE = () => ({
  'GET /api/v1/modifier-groups?includeArchived=true': ok([group]),
  'GET /api/v1/stations': ok([]),
  'GET /api/v1/items?includeArchived=true': ok([itemUsingGroup]),
  'GET /api/v1/categories?includeArchived=true': ok([category]),
  'GET /api/v1/tax-rates': ok([rate]),
});

function renderPage(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/catalog/modifiers']}>
        <ModifiersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ModifiersPage', () => {
  beforeAll(async () => {
    await initI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the groups with their answers and their prices', async () => {
    stubFetch(BASE());
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'الحجم (Taille)' }),
    ).toBeTruthy();
    expect(screen.getByText('كبير')).toBeTruthy();
    // The price delta of the big cup, as the floor charges it.
    // The '+' of a positive delta rides the RTL marks of the money format,
    // so the assertion matches the amount the way the floor reads it.
    expect(screen.getByText(/3,00/)).toBeTruthy();
    // The question says which items ask it.
    expect(screen.getByText(/يسأله 1 صنف/)).toBeTruthy();
  });

  it('creates a mandatory group with its two ends', async () => {
    const calls = stubFetch({
      ...BASE(),
      'POST /api/v1/modifier-groups': ok({
        ...group,
        id: '018f6c9e-0000-7000-8000-000000000017',
        name: { ar: 'السكر' },
      }),
    });
    renderPage();
    await screen.findByRole('heading', { name: 'الحجم (Taille)' });

    fireEvent.click(screen.getByRole('button', { name: 'مجموعة جديدة' }));
    fireEvent.change(screen.getByLabelText('الاسم بالعربية'), {
      target: { value: 'السكر' },
    });
    fireEvent.change(screen.getByLabelText('أدنى اختيار'), {
      target: { value: '1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ المجموعة' }));

    expect(await screen.findByText('أُنشئت المجموعة')).toBeTruthy();
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === 'POST /api/v1/modifier-groups',
      );
      expect(call?.body).toEqual({
        name: { ar: 'السكر' },
        minSelections: 1,
        maxSelections: null,
      });
    });
  });

  it('adds an option with a price delta under its group', async () => {
    const calls = stubFetch({
      ...BASE(),
      'POST /api/v1/modifier-options': ok({
        id: '018f6c9e-0000-7000-8000-000000000018',
        modifierGroupId: group.id,
        name: { ar: 'صغير' },
        priceDelta: -100,
        stationId: null,
        isAvailable: true,
        isDefault: false,
        sortOrder: 0,
        archivedAt: null,
        createdAt: '2026-11-27T00:00:00.000Z',
        updatedAt: '2026-11-27T00:00:00.000Z',
      }),
    });
    renderPage();
    await screen.findByRole('heading', { name: 'الحجم (Taille)' });

    fireEvent.click(screen.getByRole('button', { name: 'خيار جديد' }));
    fireEvent.change(screen.getByLabelText('الاسم بالعربية'), {
      target: { value: 'صغير' },
    });
    fireEvent.change(screen.getByLabelText('السعر الإضافي بالدرهم'), {
      target: { value: '-1.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة الخيار' }));

    expect(await screen.findByText('أُنشئ الخيار')).toBeTruthy();
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === 'POST /api/v1/modifier-options',
      );
      expect(call?.body).toEqual({
        modifierGroupId: group.id,
        name: { ar: 'صغير' },
        priceDelta: -100,
        stationId: null,
      });
    });
  });

  it('hands the default to the chosen answer with one PATCH', async () => {
    const calls = stubFetch({
      ...BASE(),
      [`PATCH /api/v1/modifier-options/018f6c9e-0000-7000-8000-000000000016`]:
        ok({
          ...group.options[1]!,
          isDefault: true,
        }),
    });
    renderPage();
    await screen.findByRole('heading', { name: 'الحجم (Taille)' });

    fireEvent.click(screen.getByRole('button', { name: 'اجعل الافتراضي' }));

    expect(await screen.findByText('صار الخيار هو الافتراضي')).toBeTruthy();
    await waitFor(() => {
      const call = calls.find((entry) =>
        entry.key.startsWith('PATCH /api/v1/modifier-options/'),
      );
      expect(call?.body).toEqual({ isDefault: true });
    });
  });
});
