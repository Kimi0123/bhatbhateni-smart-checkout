export function Table({
  columns,
  rows = [],
  getRowKey,
  loading = false,
  loadingMessage = 'Loading records...',
  emptyTitle = 'No records found',
  emptyDescription,
  caption,
  stackedOnMobile = false,
  className = ''
}) {
  const containerClasses = stackedOnMobile
    ? `rounded-md border border-border bg-panel md:overflow-x-auto ${className}`
    : `overflow-x-auto rounded-md border border-border bg-panel ${className}`;

  const tableClasses = stackedOnMobile
    ? 'block w-full border-collapse text-left text-sm text-ink md:table'
    : 'w-full border-collapse text-left text-sm text-ink';

  const theadClasses = stackedOnMobile
    ? 'sr-only md:not-sr-only md:table-header-group md:border-b md:border-border md:bg-surface md:text-xs md:font-semibold md:text-ink-muted'
    : 'border-b border-border bg-surface text-xs font-semibold text-ink-muted';

  const tbodyClasses = stackedOnMobile
    ? 'block divide-y divide-border md:table-row-group'
    : 'divide-y divide-border';

  return (
    <div className={containerClasses}>
      <table role="table" className={tableClasses}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead role="rowgroup" className={theadClasses}>
          <tr role="row" className={stackedOnMobile ? 'md:table-row' : undefined}>
            {columns.map((column) => {
              const isRight = column.numeric || column.align === 'right';
              return (
                <th
                  key={column.key}
                  role="columnheader"
                  scope="col"
                  className={`px-4 py-3 ${isRight ? 'text-right' : 'text-left'}`}
                >
                  {column.header}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody role="rowgroup" className={tbodyClasses}>
          {loading ? (
            <tr role="row" className={stackedOnMobile ? 'block md:table-row' : undefined}>
              <td
                role="cell"
                colSpan={columns.length}
                className="block px-4 py-8 text-center text-sm text-ink-muted md:table-cell"
              >
                <span role="status" aria-live="polite">
                  {loadingMessage}
                </span>
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr role="row" className={stackedOnMobile ? 'block md:table-row' : undefined}>
              <td
                role="cell"
                colSpan={columns.length}
                className="block px-4 py-8 text-center md:table-cell"
              >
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
                <tr
                  key={rowKey}
                  role="row"
                  className={
                    stackedOnMobile
                      ? 'block space-y-3 p-4 hover:bg-surface/60 md:table-row md:space-y-0 md:p-0'
                      : 'hover:bg-surface/60'
                  }
                >
                  {columns.map((column) => {
                    const isRight = column.numeric || column.align === 'right';
                    const content = column.render ? column.render(row) : row[column.key];
                    return (
                      <td
                        key={column.key}
                        role="cell"
                        className={
                          stackedOnMobile
                            ? `flex items-center justify-between gap-3 py-1 md:table-cell md:px-4 md:py-3 ${
                                isRight ? 'md:text-right tabular-nums' : 'md:text-left'
                              }`
                            : `px-4 py-3 ${isRight ? 'text-right tabular-nums' : 'text-left'}`
                        }
                      >
                        {stackedOnMobile ? (
                          <span
                            aria-hidden="true"
                            className="shrink-0 text-xs font-semibold text-ink-muted md:hidden"
                          >
                            {column.header}
                          </span>
                        ) : null}
                        <div className={stackedOnMobile ? 'min-w-0 md:contents' : 'contents'}>
                          {content}
                        </div>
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
