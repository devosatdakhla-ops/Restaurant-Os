import { Button, Input } from '@ros/ui';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

export interface PasswordCredentials {
  email: string;
  password: string;
}

export interface PasswordFormProps {
  /** Called with the trimmed address and the password, when the form submits valid. */
  onSubmit: (credentials: PasswordCredentials) => void;
  /** While the sign-in request is away the form ignores input. */
  pending?: boolean;
  /** Called on every edit, so the parent can drop a stale error message. */
  onEdit?: () => void;
}

// The same limits the server applies, asked on the spot so the button answer
// is a message in the user's language and not a round trip.
const EMAIL_SCHEMA = z.string().email();
const PASSWORD_SCHEMA = z.string().min(8).max(72);

/**
 * The entrance of the back office: e-mail and password for the management
 * roles. Field problems are answered under the field; a rejected sign-in is
 * the parent's business, and arrives through its error message.
 */
export function PasswordForm({
  onSubmit,
  pending = false,
  onEdit,
}: PasswordFormProps) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string>();
  const [passwordError, setPasswordError] = useState<string>();

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    const emailValid = EMAIL_SCHEMA.safeParse(trimmedEmail).success;
    const passwordValid = PASSWORD_SCHEMA.safeParse(password).success;

    setEmailError(emailValid ? undefined : t('login.error.invalidEmail'));
    setPasswordError(
      passwordValid ? undefined : t('login.error.invalidPassword'),
    );

    if (!emailValid || !passwordValid || pending) {
      return;
    }
    onSubmit({ email: trimmedEmail, password });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Input
        label={t('login.emailLabel')}
        type="email"
        name="email"
        autoComplete="email"
        value={email}
        disabled={pending}
        error={emailError}
        onChange={(event) => {
          setEmail(event.currentTarget.value);
          setEmailError(undefined);
          onEdit?.();
        }}
      />
      <Input
        label={t('login.passwordLabel')}
        type="password"
        name="password"
        autoComplete="current-password"
        value={password}
        disabled={pending}
        error={passwordError}
        onChange={(event) => {
          setPassword(event.currentTarget.value);
          setPasswordError(undefined);
          onEdit?.();
        }}
      />
      <Button type="submit" size="lg" loading={pending}>
        {t('login.signIn')}
      </Button>
    </form>
  );
}
