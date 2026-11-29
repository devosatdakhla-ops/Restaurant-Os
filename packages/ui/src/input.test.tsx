import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Input } from './input.js';

describe('Input', () => {
  it('labels the field, so a screen reader announces it', () => {
    render(<Input label="الاسم" />);

    expect(screen.getByLabelText('الاسم')).toBeTruthy();
  });

  it('marks the field invalid and points at the error text when there is one', () => {
    render(<Input label="السعر" error="السعر مطلوب" />);
    const input = screen.getByLabelText('السعر');

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(
      screen.getByText('السعر مطلوب').id,
    );
  });

  it('has no invalid marker without an error', () => {
    render(<Input label="السعر" />);

    expect(
      screen.getByLabelText('السعر').getAttribute('aria-invalid'),
    ).toBeNull();
  });

  it('passes field attributes through', () => {
    render(
      <Input label="الهاتف" type="tel" defaultValue="0612345678" readOnly />,
    );
    const input = screen.getByLabelText('الهاتف');

    expect(input.getAttribute('type')).toBe('tel');
    expect(input.getAttribute('readonly')).toBe('');
  });
});
