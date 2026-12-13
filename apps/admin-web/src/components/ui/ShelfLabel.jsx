export function ShelfLabel({ label, value, unit, attention = false, statusText, className = '' }) {
  return (
    <div
      className={`inline-flex flex-col rounded border border-border bg-panel text-ink shadow-2xs ${
        attention ? 'border-l-4 border-l-label-yellow' : 'border-l-4 border-l-pine'
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border/70 bg-surface/60 px-2.5 py-1">
        <span className="text-xs font-semibold text-ink-muted">{label}</span>
        {statusText ? (
          <span
            className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${
              attention ? 'bg-label-yellow text-ink' : 'bg-pine-tint text-pine'
            }`}
          >
            {statusText}
          </span>
        ) : null}
      </div>
      <div className="flex items-baseline gap-1.5 px-2.5 py-1.5">
        {unit ? <span className="text-xs font-semibold text-ink-muted">{unit}</span> : null}
        <span className="tabular-nums text-lg font-bold tracking-tight text-ink">{value}</span>
      </div>
    </div>
  );
}
