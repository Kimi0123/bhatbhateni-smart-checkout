import { PageHeader } from '../components/ui/PageHeader.jsx';
import { EmptyState } from '../components/ui/StatePanel.jsx';

export function StockPage() {
  return (
    <div>
      <PageHeader title="Stock" />
      <EmptyState
        title="Stock can't be shown here yet"
        description="Inventory counts and adjustment controls will appear on this page once connected."
      />
    </div>
  );
}
