import { type InputHTMLAttributes, useId } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Always visible: a field without a label cannot be announced. */
  label: string;
  /** Validation message. When set, the field is marked invalid and the message is linked to it. */
  error?: string;
}

const FIELD_CLASSES =
  'h-11 w-full rounded-md border border-border bg-surface px-3 text-base text-fg ' +
  'placeholder:text-fg-muted aria-invalid:border-danger';

export function Input({ label, error, id, className, ...rest }: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-sm font-medium text-fg">
        {label}
      </label>
      <input
        {...rest}
        id={inputId}
        className={[FIELD_CLASSES, className].filter(Boolean).join(' ')}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
