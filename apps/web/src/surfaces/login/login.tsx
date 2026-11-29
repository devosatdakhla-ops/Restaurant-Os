import { Button } from '@ros/ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation } from 'react-router';

import { describeAuthError } from '../../features/auth/auth-errors.js';
import {
  useSession,
  useSignInByPassword,
  useSignInByPin,
} from '../../features/auth/session.js';
import { LanguageSwitcher } from '../shared/language-switcher.js';
import { type PasswordCredentials, PasswordForm } from './password-form.js';
import { PinPad } from './pin-pad.js';

type LoginMode = 'pin' | 'password';

/** The path a guarded screen remembered, so sign-in returns there. */
function fromPathOf(state: unknown): string | undefined {
  if (typeof state !== 'object' || state === null || !('from' in state)) {
    return undefined;
  }
  const from = (state as { from: unknown }).from;
  return typeof from === 'string' ? from : undefined;
}

/**
 * The entrance. Floor users sign in with a PIN alone; management switches to
 * e-mail and password. Both feeds write the signed-in user into the session
 * cache, and the screen follows them back to where a guard stopped them.
 */
export function Login() {
  const { t } = useTranslation();
  const location = useLocation();
  const session = useSession();
  const [mode, setMode] = useState<LoginMode>('pin');

  const pinSignIn = useSignInByPin();
  const passwordSignIn = useSignInByPassword();
  const active = mode === 'pin' ? pinSignIn : passwordSignIn;

  // A session on record means the user came here by hand while signed in, or
  // just signed in: either way, back to work.
  if (session.data !== null && session.data !== undefined) {
    return <Navigate to={fromPathOf(location.state) ?? '/'} replace />;
  }

  const switchMode = (next: LoginMode): void => {
    setMode(next);
    (next === 'pin' ? passwordSignIn : pinSignIn).reset();
  };

  const errorView = describeAuthError(active.error);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-6 p-6">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-fg">{t('app.name')}</h1>
        <LanguageSwitcher />
      </header>

      <div
        role="group"
        aria-label={t('login.title')}
        className="grid grid-cols-2 gap-2"
      >
        <Button
          variant={mode === 'pin' ? 'primary' : 'secondary'}
          size="lg"
          aria-pressed={mode === 'pin'}
          onClick={() => switchMode('pin')}
        >
          {t('login.mode.pin')}
        </Button>
        <Button
          variant={mode === 'password' ? 'primary' : 'secondary'}
          size="lg"
          aria-pressed={mode === 'password'}
          onClick={() => switchMode('password')}
        >
          {t('login.mode.password')}
        </Button>
      </div>

      <section className="flex flex-col gap-4 rounded-lg border border-border-subtle bg-surface-raised p-6 shadow-sm">
        {mode === 'pin' ? (
          <PinPad
            onSubmit={(pin) => pinSignIn.mutate(pin)}
            pending={pinSignIn.isPending}
            onEdit={() => pinSignIn.reset()}
          />
        ) : (
          <PasswordForm
            onSubmit={(credentials: PasswordCredentials) =>
              passwordSignIn.mutate(credentials)
            }
            pending={passwordSignIn.isPending}
            onEdit={() => passwordSignIn.reset()}
          />
        )}
        {errorView ? (
          <p role="alert" className="text-sm text-danger">
            {t(errorView.key, errorView.values ?? {})}
          </p>
        ) : null}
      </section>
    </main>
  );
}
