import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../app/i18n.js';
import { PasswordForm } from './password-form.js';

function renderForm() {
  const onSubmit = vi.fn();
  render(<PasswordForm onSubmit={onSubmit} />);
  return { onSubmit };
}

function submitForm(): void {
  const form = screen.getByLabelText('كلمة المرور').closest('form');
  if (form === null) {
    throw new Error('the form renders a form element');
  }
  fireEvent.submit(form);
}

describe('PasswordForm', () => {
  beforeAll(async () => {
    await initI18n();
  });

  it('labels both fields', () => {
    renderForm();

    expect(screen.getByLabelText('البريد الإلكتروني')).toBeTruthy();
    expect(screen.getByLabelText('كلمة المرور')).toBeTruthy();
  });

  it('refuses an address that is not an e-mail', () => {
    const { onSubmit } = renderForm();

    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: 'owner@nowhere' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'long-enough-1' },
    });
    submitForm();

    expect(screen.getByText('أدخل بريداً إلكترونياً صحيحاً')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('refuses a password shorter than the server accepts', () => {
    const { onSubmit } = renderForm();

    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: 'owner@restaurant.test' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'short' },
    });
    submitForm();

    expect(screen.getByText('كلمة المرور 8 أحرف فأكثر')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('sends the trimmed address and the password once both are valid', () => {
    const { onSubmit } = renderForm();

    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: ' Owner@Restaurant.test ' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'Passw0rd!' },
    });
    submitForm();

    expect(onSubmit).toHaveBeenCalledWith({
      email: 'Owner@Restaurant.test',
      password: 'Passw0rd!',
    });
  });

  it('drops a field message once the field is edited again', () => {
    renderForm();

    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'short' },
    });
    submitForm();
    expect(screen.getByText('كلمة المرور 8 أحرف فأكثر')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'now-long-enough' },
    });
    expect(screen.queryByText('كلمة المرور 8 أحرف فأكثر')).toBeNull();
  });
});
