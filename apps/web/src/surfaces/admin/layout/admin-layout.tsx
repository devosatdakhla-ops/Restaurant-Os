import { type CurrentUser } from '@ros/shared/schemas/auth';
import { healthSchema } from '@ros/shared/schemas/health';
import { Button } from '@ros/ui';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet } from 'react-router';

import { fetchJson } from '../../../app/api-client.js';
import { useSignOut } from '../../../features/auth/session.js';
import { LanguageSwitcher } from '../../shared/language-switcher.js';

export interface AdminLayoutProps {
  /** The user the session guard verified. */
  user: CurrentUser;
}

/** The sections every composition holds, in menu order. */
const COMMON_SECTIONS = [
  { to: '/admin/catalog', key: 'admin.nav.catalog' },
  { to: '/admin/reports', key: 'admin.nav.reports' },
  { to: '/admin/audit', key: 'admin.nav.audit' },
  { to: '/admin/users', key: 'admin.nav.users' },
  { to: '/admin/settings', key: 'admin.nav.settings' },
] as const;

/**
 * The dashboard layout: a sidebar with the back-office sections, a header
 * with the language, the user and the exit, and the section the route picked
 * in the middle. All three sections are live since M1-10; the reports return
 * in M3-7.
 */
export function AdminLayout({ user }: AdminLayoutProps) {
  const { t } = useTranslation();
  const signOut = useSignOut();
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => fetchJson('/api/v1/health', healthSchema),
    refetchInterval: 10_000,
  });

  const serverUp = health.isSuccess && health.data.status === 'ok';
  const sections = COMMON_SECTIONS;

  return (
    <div className="flex min-h-dvh bg-surface-sunken">
      <nav
        aria-label={t('admin.title')}
        className="flex w-56 shrink-0 flex-col gap-1 border-e border-border-subtle bg-surface-raised p-4"
      >
        <p className="px-3 text-lg font-bold text-fg">{t('admin.title')}</p>
        <ul className="mt-4 flex flex-col gap-1">
          {sections.map((section) => (
            <li key={section.to}>
              <NavLink
                to={section.to}
                className={({ isActive }) =>
                  `block rounded-md px-3 py-2 ${
                    isActive
                      ? 'bg-brand font-semibold text-on-brand'
                      : 'text-fg-muted hover:bg-surface-sunken'
                  }`
                }
              >
                {t(section.key)}
              </NavLink>
            </li>
          ))}
        </ul>
        <p
          role="status"
          className="mt-auto flex items-center gap-2 px-3 text-sm text-fg-muted"
        >
          <span
            aria-hidden="true"
            className={`inline-block size-2.5 rounded-full ${
              serverUp
                ? 'bg-timer-green'
                : health.isPending
                  ? 'bg-fg-muted'
                  : 'bg-timer-red'
            }`}
          />
          {health.isPending
            ? t('health.checking')
            : serverUp
              ? t('health.up')
              : t('health.down')}
        </p>
      </nav>

      <div className="flex min-h-dvh flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-border-subtle bg-surface-raised px-6 py-3">
          <p className="font-semibold text-fg">{t('app.name')}</p>
          <div className="flex items-center gap-3">
            <LanguageSwitcher />
            <span className="text-sm text-fg-muted">{user.displayName}</span>
            <Button
              variant="ghost"
              size="sm"
              loading={signOut.isPending}
              onClick={() => signOut.mutate()}
            >
              {t('session.signOut')}
            </Button>
          </div>
        </header>

        <main className="flex-1 p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
