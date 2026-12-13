export function LoadingState({ message = 'Loading...', className = '' }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-3 rounded-md border border-border bg-panel px-5 py-4 text-sm text-ink-muted ${className}`}
    >
      <span
        aria-hidden="true"
        className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-border border-t-pine"
      />
      <span>{message}</span>
    </div>
  );
}

export function EmptyState({ title, description, action, className = '' }) {
  return (
    <section
      className={`rounded-md border border-border bg-panel px-6 py-8 text-left ${className}`}
    >
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      {description ? <p className="mt-1 text-sm text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </section>
  );
}
