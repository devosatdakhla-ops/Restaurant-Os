import { Button } from '@ros/ui';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** A PIN is 4 to 8 digits: what a touch pad can enter, and no more (plan §5.3). */
const PIN_MIN_LENGTH = 4;
const PIN_MAX_LENGTH = 8;

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export interface PinPadProps {
  /** Called with the digits only, when the pad submits. */
  onSubmit: (pin: string) => void;
  /** While the sign-in request is away the pad ignores input. */
  pending?: boolean;
  /** Called on every edit, so the parent can drop a stale error message. */
  onEdit?: () => void;
}

/**
 * The entrance of the floor screens. Digits arrive two ways at once: taps on
 * the pad, and typing on a keyboard into the masked field — both feed one
 * state, so a cashier with a scanner-gun keyboard and a waiter with a tablet
 * use the same control. Enter submits, on screen and on the keyboard.
 */
export function PinPad({ onSubmit, pending = false, onEdit }: PinPadProps) {
  const { t } = useTranslation();
  const [pin, setPin] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();

  /** Keeps digits only, and never more than the longest PIN the server knows. */
  const digitsOf = (raw: string): string =>
    raw.replaceAll(/\D/g, '').slice(0, PIN_MAX_LENGTH);

  const keepKeyboardFocus = (): void => {
    inputRef.current?.focus();
  };

  const append = (digit: string): void => {
    setPin(digitsOf(pin + digit));
    onEdit?.();
    keepKeyboardFocus();
  };

  const erase = (): void => {
    setPin(pin.slice(0, -1));
    onEdit?.();
    keepKeyboardFocus();
  };

  const clear = (): void => {
    setPin('');
    onEdit?.();
    keepKeyboardFocus();
  };

  const canSubmit = pin.length >= PIN_MIN_LENGTH && !pending;

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (canSubmit) {
      onSubmit(pin);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className="text-sm font-medium text-fg">
          {t('login.pinLabel')}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={pin}
          disabled={pending}
          onChange={(event) => {
            setPin(digitsOf(event.currentTarget.value));
            onEdit?.();
          }}
          className="h-12 w-full rounded-md border border-border bg-surface px-3 text-center text-2xl tracking-[0.5em] text-fg"
          aria-describedby={`${inputId}-hint`}
        />
        <p id={`${inputId}-hint`} className="text-sm text-fg-muted">
          {t('login.pinHint')}
        </p>
      </div>

      <div
        role="group"
        aria-label={t('login.keypad')}
        className="grid grid-cols-3 gap-2"
      >
        {KEYPAD_DIGITS.map((digit) => (
          <Button
            key={digit}
            variant="secondary"
            size="lg"
            onClick={() => append(digit)}
            disabled={pending}
          >
            {digit}
          </Button>
        ))}
        <Button variant="ghost" size="lg" onClick={clear} disabled={pending}>
          {t('login.clear')}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          onClick={() => append('0')}
          disabled={pending}
        >
          0
        </Button>
        <Button
          variant="ghost"
          size="lg"
          onClick={erase}
          disabled={pending}
          aria-label={t('login.backspace')}
        >
          {t('login.backspaceLabel')}
        </Button>
      </div>

      <Button type="submit" size="lg" loading={pending} disabled={!canSubmit}>
        {t('login.enter')}
      </Button>
    </form>
  );
}
