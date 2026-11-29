import type { RoleKey } from '@ros/shared/permissions';
import type { CurrentUser } from '@ros/shared/schemas/auth';
import { Button } from '@ros/ui';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { hasAnyRole, landingPathFor } from '../features/auth/roles.js';

export interface RequireRolesProps {
  /** The verified user of the session. */
  user: CurrentUser;
  /** The role keys the surface opens for; others see the refusal, not the screen. */
  allowed: readonly RoleKey[];
  children: ReactNode;
}

/**
 * Keeps a surface behind roles. The server still checks permissions on every
 * request — this only keeps the interface honest: a user who cannot use a
 * screen never sees it, only the refusal and the way back to their own screen.
 */
export function RequireRoles({ user, allowed, children }: RequireRolesProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  if (!hasAnyRole(user, allowed)) {
    return (
      <main className="grid min-h-dvh place-items-center p-6">
        <div className="flex flex-col items-center gap-4 text-center">
          <p role="alert" className="text-lg font-semibold text-fg">
            {t('access.denied')}
          </p>
          <Button
            onClick={() =>
              void navigate(landingPathFor(user), { replace: true })
            }
          >
            {t('access.back')}
          </Button>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}
