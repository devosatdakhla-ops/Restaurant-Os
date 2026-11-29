import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Dialog } from './dialog.js';

function renderDialog(open: boolean, onOpenChange = vi.fn()) {
  render(
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="تأكيد الحذف"
      description="لا يمكن التراجع"
    >
      <p>هل تريد المتابعة؟</p>
    </Dialog>,
  );
  return onOpenChange;
}

describe('Dialog', () => {
  it('renders nothing while closed', () => {
    renderDialog(false);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('announces its title as the dialog name and shows its content', () => {
    renderDialog(true);

    expect(screen.getByRole('dialog', { name: 'تأكيد الحذف' })).toBeTruthy();
    expect(screen.getByText('هل تريد المتابعة؟')).toBeTruthy();
    expect(screen.getByText('لا يمكن التراجع')).toBeTruthy();
  });

  it('closes with the Escape key', async () => {
    const onOpenChange = renderDialog(true);

    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });
});
