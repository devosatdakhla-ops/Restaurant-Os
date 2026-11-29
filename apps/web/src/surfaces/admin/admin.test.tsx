import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../app/i18n.js';
import { AdminLayout } from './layout/admin-layout.js';
import { UsersPage } from './users/users-page.js';

const owner = {
  id: '018f6c9e-0000-7000-8000-000000000001',
  displayName: 'سليم',
  email: 'owner@demo.local',
  branchId: null,
  deviceId: null,
  roles: ['owner'],
};

function renderAt(path: string): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout user={owner} />}>
            <Route path="catalog" element={<p>قسم المنيو</p>} />
            {/* The real people page; its queries stay pending in this test. */}
            <Route path="users" element={<UsersPage />} />
            <Route path="settings" element={<p>قسم الإعدادات</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AdminLayout', () => {
  beforeAll(async () => {
    await initI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('has a sidebar with the back-office sections, a header with the language and the exit', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise(() => undefined)),
    );
    renderAt('/admin/catalog');

    expect(
      screen.getByRole('navigation', { name: 'لوحة التحكم' }),
    ).toBeTruthy();
    for (const section of ['المنيو', 'المستخدمون', 'الإعدادات']) {
      expect(screen.getAllByText(section).length).toBeGreaterThan(0);
    }
    // التقاريرُ وسجلُّ الحركات انضما في M3-7 وM3-8 فصارا قسمين في الشريط.
    expect(screen.getAllByText('التقارير').length).toBeGreaterThan(0);
    expect(screen.getAllByText('سجل الحركات').length).toBeGreaterThan(0);
    expect(screen.getByText('سليم')).toBeTruthy();
    expect(screen.getByText('Français')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'تسجيل الخروج' })).toBeTruthy();
    expect(screen.getByText('قسم المنيو')).toBeTruthy();
  });

  it('keeps an eye on the server state in the sidebar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            status: 'ok',
            database: { kind: 'pglite', status: 'up' },
            role: 'branch',
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      ),
    );
    renderAt('/admin/catalog');

    expect(await screen.findByText('الخادم متصل')).toBeTruthy();
  });

  it('shows the section the route picked', () => {
    // The never-resolving fetch leaves the real users page in its loading
    // state — which is itself the proof the route picked the people section.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise(() => undefined)),
    );
    renderAt('/admin/users');

    expect(screen.getByText('جارٍ تحميل المستخدمين…')).toBeTruthy();
  });
});
