import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../../../app/i18n.js';
import { CombosPage } from './combos-page.js';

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
  name: { ar: 'الوجبات' },
  sortOrder: 0,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};
const meal = {
  id: '018f6c9e-0000-7000-8000-000000000019',
  name: { ar: 'وجبة العشاء', fr: 'Dîner' },
  categoryId: category.id,
  type: 'combo',
  price: 4500,
  taxRateId: rate.id,
  stationId: null,
  prepSeconds: 0,
  sortOrder: 0,
  isAvailable: true,
  description: null,
  imageUrl: null,
  modifierGroups: [],
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};
const side = {
  id: '018f6c9e-0000-7000-8000-00000000001a',
  name: { ar: 'بطاطا', fr: 'Frites' },
  categoryId: category.id,
  type: 'simple',
  price: 1200,
  taxRateId: rate.id,
  stationId: null,
  prepSeconds: 0,
  sortOrder: 10,
  isAvailable: true,
  description: null,
  imageUrl: null,
  modifierGroups: [],
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};
const combo = {
  id: '018f6c9e-0000-7000-8000-00000000001b',
  comboItemId: meal.id,
  name: { ar: 'المقببلات', fr: 'Entrées' },
  minSelections: 1,
  maxSelections: null,
  sortOrder: 0,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
  items: [],
};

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
          body:
            typeof body === 'string'
              ? JSON.parse(body)
              : body instanceof FormData
                ? Object.fromEntries(body as unknown as [string, string][])
                : (body as unknown),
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

interface RecordedCall {
  key: string;
  body: unknown;
}

const ok = (
  body: unknown,
  status = 200,
): { status: number; body: unknown } => ({ status, body });

const BASE = () => ({
  'GET /api/v1/combos?includeArchived=true': ok([combo]),
  'GET /api/v1/items?includeArchived=true': ok([meal, side]),
  'GET /api/v1/categories?includeArchived=true': ok([category]),
  'GET /api/v1/tax-rates': ok([rate]),
});

function renderPage(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/catalog/combos']}>
        <CombosPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('CombosPage', () => {
  beforeAll(async () => {
    await initI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates a meal in two writes: the combo shell, then its group', async () => {
    const calls = stubFetch({
      ...BASE(),
      'POST /api/v1/items': ok(
        { ...meal, id: '018f6c9e-0000-7000-8000-00000000001c' },
        201,
      ),
      'POST /api/v1/combos': ok(
        { ...combo, id: '018f6c9e-0000-7000-8000-00000000001d' },
        201,
      ),
    });
    renderPage();
    await screen.findByRole('heading', { name: /المقببلات/ });

    fireEvent.click(screen.getByRole('button', { name: 'وجبة جديدة' }));
    fireEvent.change(screen.getAllByLabelText('الاسم بالعربية')[0]!, {
      target: { value: 'وجبة الغداء' },
    });
    fireEvent.change(screen.getByLabelText('الفئة'), {
      target: { value: category.id },
    });
    fireEvent.change(screen.getByLabelText('الضريبة'), {
      target: { value: rate.id },
    });
    fireEvent.change(screen.getByLabelText('السعر بالدرهم (شامل الضريبة)'), {
      target: { value: '45.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء الوجبة' }));

    expect(await screen.findByText(/أُنشئت الوجبة «وجبة الغداء»/)).toBeTruthy();
    await waitFor(() => {
      const item = calls.find((entry) => entry.key === 'POST /api/v1/items');
      expect(item?.body).toMatchObject({
        name: { ar: 'وجبة الغداء' },
        type: 'combo',
        price: 4500,
      });
      const group = calls.find((entry) => entry.key === 'POST /api/v1/combos');
      expect(group?.body).toMatchObject({
        comboItemId: '018f6c9e-0000-7000-8000-00000000001c',
        minSelections: 1,
      });
    });
  });

  it('adds a simple item as a component with its upgrade price', async () => {
    const calls = stubFetch({
      ...BASE(),
      [`PATCH /api/v1/combos/${combo.id}`]: ok({
        ...combo,
        items: [
          {
            itemId: side.id,
            priceDelta: 300,
            isDefault: true,
            sortOrder: 0,
            item: {
              id: side.id,
              name: side.name,
              price: side.price,
              isAvailable: true,
              archivedAt: null,
            },
          },
        ],
      }),
    });
    renderPage();
    await screen.findByRole('heading', { name: /المقببلات/ });

    fireEvent.change(screen.getByLabelText('إضافة مكوّن'), {
      target: { value: side.id },
    });
    fireEvent.change(screen.getByLabelText('سعر الترقية'), {
      target: { value: '3.00' },
    });
    fireEvent.click(screen.getByLabelText('الافتراضي'));
    fireEvent.click(screen.getByRole('button', { name: 'أضف' }));

    expect(await screen.findByText('حُفظت مكونات الوجبة')).toBeTruthy();
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === `PATCH /api/v1/combos/${combo.id}`,
      );
      expect(call?.body).toEqual({
        items: [
          { itemId: side.id, priceDelta: 300, isDefault: true, sortOrder: 0 },
        ],
      });
    });
  });

  it('says in plain words that a meal cannot enter its own choices', async () => {
    stubFetch({
      ...BASE(),
      [`PATCH /api/v1/combos/${combo.id}`]: ok(
        { error: { code: 'catalog.combo_cycle', message: 'cycle' } },
        409,
      ),
    });
    renderPage();
    await screen.findByRole('heading', { name: /المقببلات/ });

    // The manager picks the meal itself as a part: the server refuses, and
    // the message names the rule instead of a number.
    fireEvent.change(screen.getByLabelText('إضافة مكوّن'), {
      target: { value: meal.id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'أضف' }));

    expect(
      await screen.findByText(
        'لا يمكن لوجبة أن تكون مكوّناً في وجبة — ولا في نفسها',
      ),
    ).toBeTruthy();
  });
});
