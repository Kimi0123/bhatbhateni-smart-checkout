import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from './Button.jsx';
import { TextField } from './TextField.jsx';
import { Alert } from './Alert.jsx';
import { PageHeader } from './PageHeader.jsx';
import { ShelfLabel } from './ShelfLabel.jsx';
import { Table } from './Table.jsx';
import { EmptyState, LoadingState } from './StatePanel.jsx';

describe('Reusable UI design-system components', () => {
  it('renders Button variants with accessible focus-visible styles and handles clicks', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    render(
      <Button variant="primary" onClick={onClick}>
        Save changes
      </Button>
    );

    const button = screen.getByRole('button', { name: 'Save changes' });
    expect(button.className).toContain('bg-pine');
    expect(button.className).toContain('focus-visible:outline');

    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('links TextField label, hint, and validation error via accessible attributes', () => {
    render(
      <TextField
        id="sku-field"
        label="SKU"
        hint="Uppercase letters and digits"
        error="SKU is required"
        defaultValue=""
      />
    );

    const input = screen.getByLabelText('SKU');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'sku-field-hint sku-field-error');
    expect(screen.getByRole('alert')).toHaveTextContent('SKU is required');
  });

  it('uses the high-contrast border token on normal TextField inputs', () => {
    render(<TextField id="normal-field" label="Email" />);
    expect(screen.getByLabelText('Email').className).toContain('border-input-border');
  });

  it('renders Alert variants with explicit non-colour status labels', () => {
    render(
      <div>
        <Alert variant="error">Invalid request</Alert>
        <Alert variant="warning">Low disk space</Alert>
      </div>
    );

    const alerts = screen.getAllByRole('alert');
    expect(alerts[0]).toHaveTextContent('Error');
    expect(alerts[0]).toHaveTextContent('Invalid request');
    expect(alerts[1]).toHaveTextContent('Notice');
    expect(alerts[1]).toHaveTextContent('Low disk space');
  });

  it('renders PageHeader heading directly without eyebrow kickers', () => {
    render(<PageHeader title="Inventory" description="Monitor current stock counts." />);

    expect(screen.getByRole('heading', { level: 1, name: 'Inventory' })).toBeInTheDocument();
    expect(screen.getByText('Monitor current stock counts.')).toBeInTheDocument();
  });

  it('renders ShelfLabel for prices and stock counts with tabular numerals and status text', () => {
    render(
      <div>
        <ShelfLabel label="Shelf price" unit="NPR" value="145.00" />
        <ShelfLabel label="On hand" value="4" unit="units" attention statusText="LOW STOCK" />
      </div>
    );

    const priceValue = screen.getByText('145.00');
    expect(priceValue.className).toContain('tabular-nums');
    expect(screen.getByText('NPR')).toBeInTheDocument();
    expect(screen.getByText('LOW STOCK')).toBeInTheDocument();
    expect(screen.getByText('4').className).toContain('tabular-nums');
  });

  it('renders Table rows with aligned numeric columns as well as loading and empty states', () => {
    const columns = [
      { key: 'name', header: 'Item' },
      { key: 'qty', header: 'Count', numeric: true }
    ];

    const { rerender } = render(
      <Table
        columns={columns}
        rows={[{ id: '1', name: 'Basmati Rice 5kg', qty: 18 }]}
        caption="Stock list"
      />
    );

    expect(screen.getByText('Basmati Rice 5kg')).toBeInTheDocument();
    const countCell = screen.getByText('18').closest('td');
    expect(countCell.className).toContain('tabular-nums');
    expect(countCell.className).toContain('text-right');

    rerender(<Table columns={columns} rows={[]} loading loadingMessage="Loading items..." />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading items...');

    rerender(
      <Table
        columns={columns}
        rows={[]}
        emptyTitle="No rows"
        emptyDescription="Add a record to get started."
      />
    );
    expect(screen.getByText('No rows')).toBeInTheDocument();
    expect(screen.getByText('Add a record to get started.')).toBeInTheDocument();
  });

  it('renders standalone LoadingState and EmptyState panels cleanly', () => {
    render(
      <div>
        <LoadingState message="Fetching status..." />
        <EmptyState title="Nothing here" description="No entries exist yet." />
      </div>
    );

    expect(screen.getByRole('status')).toHaveTextContent('Fetching status...');
    expect(screen.getByRole('heading', { level: 2, name: 'Nothing here' })).toBeInTheDocument();
    expect(screen.getByText('No entries exist yet.')).toBeInTheDocument();
  });

  it('preserves accessible table, row, columnheader, and cell roles when stackedOnMobile is enabled', () => {
    render(
      <Table
        stackedOnMobile
        caption="Mobile product list"
        columns={[
          { key: 'name', header: 'Product' },
          { key: 'status', header: 'Status' }
        ]}
        rows={[{ id: '1', name: 'Organic Tea', status: 'Active' }]}
      />
    );

    const table = screen.getByRole('table', { name: 'Mobile product list' });
    expect(table).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(screen.getAllByRole('cell')).toHaveLength(2);
    expect(screen.getByRole('cell', { name: 'Organic Tea' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Active' })).toBeInTheDocument();
  });
});
