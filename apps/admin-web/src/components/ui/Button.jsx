const VARIANT_CLASSES = {
  primary: 'bg-pine text-white border-pine hover:bg-pine-hover',
  secondary: 'bg-panel text-ink border-border hover:bg-pine-tint',
  danger: 'bg-error text-white border-error hover:opacity-90',
  ghost: 'bg-transparent text-ink border-transparent hover:bg-pine-tint'
};

const SIZE_CLASSES = {
  sm: 'px-3 py-1.5 text-sm',
  md: 'px-4 py-2 text-sm'
};

export function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  className = '',
  disabled = false,
  children,
  ref,
  ...props
}) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 rounded-md border font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pine disabled:cursor-not-allowed disabled:opacity-60 ${VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary} ${SIZE_CLASSES[size] || SIZE_CLASSES.md} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
