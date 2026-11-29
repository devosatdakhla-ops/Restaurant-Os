import type { CurrentUser } from '@ros/shared/schemas/auth';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation } from 'react-router';

import { useSession } from '../features/auth/session.js';

export interface RequireSessionProps {
  /** Receives the verified user; never called without one. */
  children: (user: CurrentUser) => ReactNode;
}

/**
 * Keeps a surface behind a session. While the session is still unknown it
 * shows a quiet splash; with none it sends the browser to the entrance and
 * remembers where the user was, so signing in returns there. An expired
 * session reaches the same place through the cache: a guarded request that
 * answers 401 drops the cached user, and the next render walks out.
 */
export function RequireSession({ children }: RequireSessionProps) {
  const { t } = useTranslation();
  const session = useSession();
  const location = useLocation();

  if (session.isPending) {
    return (
      <main className="grid min-h-dvh place-items-center p-6">
        <p className="text-lg text-fg-muted">{t('app.name')}</p>
      </main>
    );
  }

  const user = session.data ?? null;
  if (user === null) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return <>{children(user)}</>;
}
