import type { CurrentUser } from '@ros/shared/schemas/auth';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeAll, describe, expect, it } from 'vitest';

import { initI18n } from './i18n.js';
import { RequireRoles } from './require-roles.js';

function userWith(roles: string[]): CurrentUser {
  return {
    id: '018f6c9e-0000-7000-8000-000000000001',
    displayName: 'مستخدم',
    email: null,
    branchId: null,
    deviceId: null,
    roles,
  };
}

function renderGuard(user: CurrentUser, allowed: readonly string[]): void {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RequireRoles user={user} allowed={allowed as never}>
          <p>الشاشة نفسها</p>
        </RequireRoles>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RequireRoles', () => {
  beforeAll(async () => {
    await initI18n();
  });

  it('renders the surface when one of the roles is allowed', () => {
    renderGuard(userWith(['owner']), ['owner', 'branch_manager']);

    expect(screen.getByText('الشاشة نفسها')).toBeTruthy();
  });

  it('refuses a user without one of the roles, and never shows the surface', () => {
    renderGuard(userWith(['cashier']), ['owner', 'branch_manager']);

    expect(screen.getByText('لا تملك صلاحية هذه الشاشة')).toBeTruthy();
    expect(screen.queryByText('الشاشة نفسها')).toBeNull();
  });

  it('offers the way back to the user’s own screen', () => {
    renderGuard(userWith(['kitchen']), ['owner']);

    expect(screen.getByText('العودة إلى شاشتك')).toBeTruthy();
  });
});
