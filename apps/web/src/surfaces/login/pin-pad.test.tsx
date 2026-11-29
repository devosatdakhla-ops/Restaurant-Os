import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '../../app/i18n.js';
import { PinPad } from './pin-pad.js';

function renderPad(props: { pending?: boolean } = {}) {
  const onSubmit = vi.fn();
  const onEdit = vi.fn();
  render(<PinPad onSubmit={onSubmit} onEdit={onEdit} {...props} />);
  return { onSubmit, onEdit };
}

function pinInput(): HTMLInputElement {
  return screen.getByLabelText('رمز الدخول') as HTMLInputElement;
}

function submitPad(): void {
  const form = pinInput().closest('form');
  if (form === null) {
    throw new Error('the pad renders inside a form');
  }
  fireEvent.submit(form);
}

describe('PinPad', () => {
  beforeAll(async () => {
    await initI18n();
  });

  it('takes the pin from the keyboard and submits it with Enter', () => {
    const { onSubmit } = renderPad();

    fireEvent.change(pinInput(), { target: { value: '1234' } });
    submitPad();

    expect(onSubmit).toHaveBeenCalledWith('1234');
  });

  it('keeps digits only, and never more than eight', () => {
    renderPad();

    fireEvent.change(pinInput(), { target: { value: 'a1b2c3d4e5f6' } });
    expect(pinInput().value).toBe('123456');

    fireEvent.change(pinInput(), { target: { value: '1234567890' } });
    expect(pinInput().value).toBe('12345678');
  });

  it('appends digits by touch and erases them again', () => {
    const { onEdit } = renderPad();

    for (const digit of ['1', '2', '3', '4']) {
      fireEvent.click(screen.getByRole('button', { name: digit }));
    }
    expect(pinInput().value).toBe('1234');

    fireEvent.click(screen.getByRole('button', { name: 'حذف الرقم الأخير' }));
    expect(pinInput().value).toBe('123');

    fireEvent.click(screen.getByRole('button', { name: 'مسح' }));
    expect(pinInput().value).toBe('');
    expect(onEdit).toHaveBeenCalled();
  });

  it('keeps the enter button out of reach until four digits', () => {
    renderPad();

    expect(
      screen.getByRole('button', { name: 'دخول' }).hasAttribute('disabled'),
    ).toBe(true);

    fireEvent.change(pinInput(), { target: { value: '123' } });
    expect(
      screen.getByRole('button', { name: 'دخول' }).hasAttribute('disabled'),
    ).toBe(true);

    fireEvent.change(pinInput(), { target: { value: '1234' } });
    expect(
      screen.getByRole('button', { name: 'دخول' }).hasAttribute('disabled'),
    ).toBe(false);
  });

  it('ignores a submission while the sign-in is away', () => {
    renderPad({ pending: true });

    fireEvent.change(pinInput(), { target: { value: '1234' } });
    submitPad();

    expect(pinInput().hasAttribute('disabled')).toBe(true);
    expect(
      screen.getByRole('button', { name: 'دخول' }).hasAttribute('disabled'),
    ).toBe(true);
  });
});
