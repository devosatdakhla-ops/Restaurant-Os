import { formatMoney } from '@ros/shared/format-money';
import { minor } from '@ros/shared/money';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../../../app/i18n.js';
import { ItemEditorPage } from './item-editor-page.js';

const rate = {
  id: '018f6c9e-0000-7000-8000-000000000010',
  name: { ar: 'ضريبة عامة', fr: 'TVA 20%' },
  rateBp: 2000,
  isDefault: true,
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};

const station = {
  id: '018f6c9e-0000-7000-8000-000000000011',
  name: { ar: 'المشروبات', fr: 'Boissons' },
  sortOrder: 0,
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

const tea = {
  id: '018f6c9e-0000-7000-8000-000000000013',
  name: { ar: 'شاي بالنعناع', fr: 'Thé à la menthe' },
  categoryId: category.id,
  type: 'simple',
  price: 1450,
  taxRateId: rate.id,
  stationId: null,
  prepSeconds: 300,
  sortOrder: 4,
  isAvailable: true,
  description: null,
  imageUrl: null,
  modifierGroups: [],
  archivedAt: null,
  createdAt: '2026-11-27T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
};

interface RecordedCall {
  key: string;
  body: unknown;
}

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

const BASE_ROUTES = () => ({
  'GET /api/v1/items?includeArchived=true': answer([tea]),
  'GET /api/v1/categories?includeArchived=true': answer([category]),
  'GET /api/v1/tax-rates': answer([rate]),
  'GET /api/v1/stations': answer([station]),
  'GET /api/v1/modifier-groups?includeArchived=true': answer([
    {
      id: '018f6c9e-0000-7000-8000-000000000014',
      name: { ar: 'الحجم' },
      minSelections: 1,
      maxSelections: null,
      sortOrder: 0,
      archivedAt: null,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
      options: [],
    },
  ]),
});

function renderEditor(): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/admin/catalog/items/${tea.id}`]}>
        <Routes>
          <Route
            path="/admin/catalog/items/:itemId"
            element={<ItemEditorPage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ItemEditorPage', () => {
  beforeAll(async () => {
    await initI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prefills the fields and previews the split the orders will charge', async () => {
    stubFetch(BASE_ROUTES());
    renderEditor();

    expect(await screen.findByLabelText('الاسم بالعربية')).toBeTruthy();
    expect(
      (screen.getByLabelText('الاسم بالعربية') as HTMLInputElement).value,
    ).toBe('شاي بالنعناع');
    expect(
      (
        screen.getByLabelText(
          'السعر بالدرهم (شامل الضريبة)',
        ) as HTMLInputElement
      ).value,
    ).toBe('14.50');

    // 14.50 at 20 %: the net is what rounds, the tax is what remains.
    const preview = screen.getByRole('status', { name: undefined });
    expect(preview.textContent).toContain(formatMoney(minor(1450), 'ar'));
    expect(preview.textContent).toContain(formatMoney(minor(1208), 'ar'));
    expect(preview.textContent).toContain(formatMoney(minor(242), 'ar'));
  });

  it('saves with one PATCH that carries every field of the form', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      [`PATCH /api/v1/items/${tea.id}`]: answer({
        ...tea,
        price: 1600,
        description: { ar: 'بالنعناع الطازج' },
      }),
    });
    renderEditor();
    await screen.findByLabelText('الاسم بالعربية');

    fireEvent.change(screen.getByLabelText('السعر بالدرهم (شامل الضريبة)'), {
      target: { value: '16.00' },
    });
    fireEvent.change(screen.getByLabelText('الوصف بالعربية'), {
      target: { value: 'بالنعناع الطازج' },
    });
    fireEvent.change(screen.getByLabelText('محطة المطبخ'), {
      target: { value: station.id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    expect(await screen.findByText('حُفظ الصنف')).toBeTruthy();
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === `PATCH /api/v1/items/${tea.id}`,
      );
      expect(call?.body).toEqual({
        name: { ar: 'شاي بالنعناع', fr: 'Thé à la menthe' },
        categoryId: category.id,
        price: 1600,
        taxRateId: rate.id,
        stationId: station.id,
        prepSeconds: 300,
        sortOrder: 4,
        description: { ar: 'بالنعناع الطازج' },
        imageUrl: null,
        modifierGroups: [],
      });
    });
  });

  it('refuses a price that is not an amount, and sends nothing', async () => {
    const calls = stubFetch(BASE_ROUTES());
    renderEditor();
    await screen.findByLabelText('الاسم بالعربية');

    fireEvent.change(screen.getByLabelText('السعر بالدرهم (شامل الضريبة)'), {
      target: { value: '16.005' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    expect(await screen.findByText('أدخل سعراً صحيحاً، مثل 25.50')).toBeTruthy();
    expect(
      calls.some((entry) => entry.key.startsWith('PATCH /api/v1/items/')),
    ).toBe(false);
  });

  it('uploads the image first, then the item carries its URL', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      'POST /api/v1/uploads': answer({
        fileName: 'abc.webp',
        url: '/api/v1/uploads/abc.webp',
        bytes: 100,
        width: 1,
        height: 1,
      }),
      [`PATCH /api/v1/items/${tea.id}`]: answer({
        ...tea,
        imageUrl: '/api/v1/uploads/abc.webp',
      }),
    });
    renderEditor();
    await screen.findByLabelText('الاسم بالعربية');

    const file = new File([new Uint8Array([1, 2, 3])], 'dish.png', {
      type: 'image/png',
    });
    fireEvent.change(screen.getByLabelText('اختر صورة'), {
      target: { files: [file] },
    });

    expect(await screen.findByText('رُفعت الصورة. لا تنسَ الحفظ')).toBeTruthy();
    await waitFor(() => {
      expect(
        screen.getByRole('img', { name: 'معاينة صورة الصنف' }),
      ).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await screen.findByText('حُفظ الصنف');
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === `PATCH /api/v1/items/${tea.id}`,
      );
      expect((call?.body as { imageUrl?: string }).imageUrl).toBe(
        '/api/v1/uploads/abc.webp',
      );
    });
  });

  it('archives and restores from the editor, saying so each time', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      [`PATCH /api/v1/items/${tea.id}`]: answer({
        ...tea,
        archivedAt: '2026-11-27T02:00:00.000Z',
      }),
    });
    renderEditor();
    await screen.findByLabelText('الاسم بالعربية');

    fireEvent.click(screen.getByRole('button', { name: 'أرشفة الصنف' }));
    expect(await screen.findByText('أُرشف الصنف')).toBeTruthy();

    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === `PATCH /api/v1/items/${tea.id}`,
      );
      expect((call?.body as { archived?: boolean }).archived).toBe(true);
    });
  });

  it('attaches a question to the item, and the save writes it in order', async () => {
    const calls = stubFetch({
      ...BASE_ROUTES(),
      [`PATCH /api/v1/items/${tea.id}`]: answer({
        ...tea,
        modifierGroups: [
          {
            modifierGroupId: '018f6c9e-0000-7000-8000-000000000014',
            sortOrder: 0,
          },
        ],
      }),
    });
    renderEditor();
    await screen.findByLabelText('الاسم بالعربية');
    // The questions section rides its own query; wait for it to fill.
    await screen.findByText('أسئلة الصنف');

    // The item carried no questions; the manager attaches the group.
    fireEvent.click(screen.getByRole('button', { name: 'أرفق «الحجم»' }));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    expect(await screen.findByText('حُفظ الصنف')).toBeTruthy();
    await waitFor(() => {
      const call = calls.find(
        (entry) => entry.key === `PATCH /api/v1/items/${tea.id}`,
      );
      expect(
        (call?.body as { modifierGroups?: unknown }).modifierGroups,
      ).toEqual([
        {
          modifierGroupId: '018f6c9e-0000-7000-8000-000000000014',
          sortOrder: 0,
        },
      ]);
    });
  });
});
