export function Table({
  columns,
  rows = [],
  getRowKey,
  loading = false,
  loadingMessage = 'Loading records...',
  emptyTitle = 'No records found',
  emptyDescription,
  caption,
  className = ''
}) {
  return (
    <div className={`overflow-x-auto rounded-md border border-border bg-panel ${className}`}>
      <table className="w-full border-collapse text-left text-sm text-ink">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead className="border-b border-border bg-surface text-xs font-semibold text-ink-muted">
          <tr>
            {columns.map((column) => {
              const isRight = column.numeric || column.align === 'right';
              return (
                <th
                  key={column.key}
                  scope="col"
                  className={`px-4 py-3 ${isRight ? 'text-right' : 'text-left'}`}
                >
                  {column.header}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {loading ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-8 text-center text-sm text-ink-muted">
                <span role="status" aria-live="polite">
                  {loadingMessage}
                </span>
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-8 text-center">
                <p className="text-sm font-semibold text-ink">{emptyTitle}</p>
                {emptyDescription ? (
                  <p className="mt-1 text-sm text-ink-muted">{emptyDescription}</p>
                ) : null}
              </td>
            </tr>
          ) : (
            rows.map((row, index) => {
              const rowKey = getRowKey ? getRowKey(row, index) : (row.id ?? index);
              return (
                <tr key={rowKey} className="hover:bg-surface/60">
                  {columns.map((column) => {
                    const isRight = column.numeric || column.align === 'right';
                    const content = column.render ? column.render(row) : row[column.key];
                    return (
                      <td
                        key={column.key}
                        className={`px-4 py-3 ${isRight ? 'text-right tabular-nums' : 'text-left'}`}
                      >
                        {content}
                      </td>
                    );
                  })}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
