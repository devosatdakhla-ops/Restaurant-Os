import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Button } from './button.js';

describe('Button', () => {
  it('renders its label as an accessible name', () => {
    render(<Button>احفظ</Button>);

    expect(screen.getByRole('button', { name: 'احفظ' })).toBeTruthy();
  });

  it('submits nothing unless told to: the default type is "button"', () => {
    render(<Button>موافق</Button>);

    expect(screen.getByRole('button').getAttribute('type')).toBe('button');
  });

  it('honours an explicit submit type', () => {
    render(<Button type="submit">إرسال</Button>);

    expect(screen.getByRole('button').getAttribute('type')).toBe('submit');
  });

  it('fires onClick when clicked', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>موافق</Button>);

    fireEvent.click(screen.getByRole('button'));

    expect(onClick).toHaveBeenCalledOnce();
  });

  it('ignores clicks and announces that it is busy while loading', () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        جارٍ الحفظ
      </Button>,
    );
    const button = screen.getByRole('button');

    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');

    fireEvent.click(button);

    expect(onClick).not.toHaveBeenCalled();
  });
});
