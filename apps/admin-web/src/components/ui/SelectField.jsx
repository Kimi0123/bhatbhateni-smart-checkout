import { useId } from 'react';

export function SelectField({
  id,
  label,
  hint,
  error,
  className = '',
  selectClassName = '',
  children,
  ...selectProps
}) {
  const generatedId = useId();
  const selectId = id || generatedId;
  const hintId = hint ? `${selectId}-hint` : undefined;
  const errorId = error ? `${selectId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className={className}>
      {label ? (
        <label htmlFor={selectId} className="block text-sm font-semibold text-ink">
          {label}
        </label>
      ) : null}

      <select
        id={selectId}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        className={`mt-1.5 block w-full rounded-md border bg-panel px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine disabled:cursor-not-allowed disabled:bg-surface ${error ? 'border-error' : 'border-input-border'} ${selectClassName}`}
        {...selectProps}
      >
        {children}
      </select>

      {hint ? (
        <p id={hintId} className="mt-1 text-xs text-ink-muted">
          {hint}
        </p>
      ) : null}

      {error ? (
        <p id={errorId} role="alert" className="mt-1 text-xs font-medium text-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
