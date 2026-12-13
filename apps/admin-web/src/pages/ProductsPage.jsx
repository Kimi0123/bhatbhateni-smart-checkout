import { PageHeader } from '../components/ui/PageHeader.jsx';
import { EmptyState } from '../components/ui/StatePanel.jsx';

export function ProductsPage() {
  return (
    <div>
      <PageHeader title="Products" />
      <EmptyState
        title="Products can't be shown here yet"
        description="Product catalogue tools will appear on this page once connected."
      />
    </div>
  );
}
