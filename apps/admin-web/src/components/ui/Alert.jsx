const ALERT_STYLES = {
  error: {
    container: 'border-error bg-error-surface text-ink',
    badge: 'bg-error text-white',
    label: 'Error'
  },
  warning: {
    container: 'border-l-4 border-l-label-yellow border-border bg-panel text-ink',
    badge: 'bg-label-yellow text-ink',
    label: 'Notice'
  },
  info: {
    container: 'border-pine/40 bg-pine-tint text-ink',
    badge: 'bg-pine text-white',
    label: 'Info'
  },
  success: {
    container: 'border-pine bg-pine-tint text-ink',
    badge: 'bg-pine text-white',
    label: 'OK'
  }
};

export function Alert({ variant = 'info', role = 'alert', className = '', children }) {
  const style = ALERT_STYLES[variant] || ALERT_STYLES.info;

  return (
    <div
      role={role}
      className={`flex items-start gap-3 rounded-md border px-4 py-3 text-sm ${style.container} ${className}`}
    >
      <span
        className={`mt-0.5 inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-xs font-bold ${style.badge}`}
      >
        {style.label}
      </span>
      <div className="min-w-0 flex-1 text-ink">{children}</div>
    </div>
  );
}
