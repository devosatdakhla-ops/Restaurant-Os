import type { CurrentUser } from '@ros/shared/schemas/auth';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { type ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from './i18n.js';
import { RequireSession } from './require-session.js';

const user: CurrentUser = {
  id: '018f6c9e-0000-7000-8000-000000000001',
  displayName: 'أمين',
  email: null,
  branchId: null,
  deviceId: null,
  roles: ['cashier'],
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function renderGuard(children: (u: CurrentUser) => ReactElement): void {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/secret']}>
        <Routes>
          <Route
            path="/secret"
            element={<RequireSession>{children}</RequireSession>}
          />
          <Route path="/login" element={<p>شاشة الدخول</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RequireSession', () => {
  beforeAll(async () => {
    await initI18n();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the screen quiet while the session is still unknown', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise(() => undefined)),
    );
    renderGuard((u) => <p>hello {u.displayName}</p>);

    expect(screen.getByText('Restaurant OS')).toBeTruthy();
  });

  it('hands the verified user to the surface', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(200, { user })),
    );
    renderGuard((u) => <p>hello {u.displayName}</p>);

    expect(await screen.findByText('hello أمين')).toBeTruthy();
  });

  it('sends a browser without a session to the entrance', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(401, {
          error: { code: 'auth.unauthenticated', message: 'No session' },
        }),
      ),
    );
    renderGuard((u) => <p>hello {u.displayName}</p>);

    await waitFor(() => expect(screen.getByText('شاشة الدخول')).toBeTruthy());
    expect(screen.queryByText(/hello/)).toBeNull();
  });
});
