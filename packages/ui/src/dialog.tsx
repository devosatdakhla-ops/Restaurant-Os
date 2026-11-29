import { Dialog as RadixDialog } from 'radix-ui';
import { type ReactNode } from 'react';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Announced as the dialog's accessible name. Always required. */
  title: string;
  description?: string;
  children: ReactNode;
  /**
   * Accessible name of the close button, in the user's language. The button is
   * only rendered when this is given; Escape and clicking outside always close.
   */
  closeLabel?: string;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  closeLabel,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 bg-black/60" />
        <RadixDialog.Content
          // Centered with margins, not with a translate: a translate along x points the
          // wrong way in a right-to-left layout.
          className="fixed inset-0 m-auto flex w-[min(32rem,calc(100vw-2rem))] flex-col gap-4 rounded-lg bg-surface-raised p-6 shadow-lg"
          // Without a description, opt out explicitly so the content is not left pointing at nothing.
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <RadixDialog.Title className="text-xl font-semibold text-fg">
            {title}
          </RadixDialog.Title>
          {description ? (
            <RadixDialog.Description className="text-sm text-fg-muted">
              {description}
            </RadixDialog.Description>
          ) : null}
          {children}
          {closeLabel ? (
            <RadixDialog.Close className="absolute end-4 top-4 h-11 w-11 cursor-pointer rounded-md text-xl text-fg-muted hover:bg-surface-sunken">
              {closeLabel}
            </RadixDialog.Close>
          ) : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
